import { Bookmark, BookmarkCheck, ChevronDown, ChevronUp, Image as LucideImage, PenLine } from 'lucide-react';
import type { ChangeEvent, KeyboardEvent } from 'react';
import { useEffect, useRef, useState, useMemo } from 'react';
import { motion, useReducedMotion } from 'motion/react';
import { MentionedOn } from './MentionedOn';
import { useChronicleStore } from '../hooks/useChronicleStore';
import type { Entry, MediaItem } from '../types';
import { formatRelativeTime } from '../utils/date';
import { htmlToText, inlineMediaIdsFromHtml } from '../document/htmlContent';
import { entryHtml } from '../services/entryContent';
import { EntryCanvas } from './EntryCanvas';
import { EntryReader } from './EntryReader';
import { MediaLightbox } from './MediaLightbox';
import { mediaStorage } from '../services/mediaStorage';

type EntryEditorProps = {
  date: string;
  entry?: Entry;
  canEdit: boolean;
  showReadingTime: boolean;
  showWordCount: boolean;
  dailyGoal: number;
  globalTags?: string[];
  collapsed?: boolean;
  onToggleCollapse?: () => void;
};

const MAX_MEDIA_BYTES = 100 * 1024 * 1024;
const MAX_MEDIA_DIMENSION = 12_000;

function countWords(text: string): number {
  return text ? text.split(/\s+/).filter(Boolean).length : 0;
}

function readingTime(words: number): string {
  const mins = Math.max(1, Math.round(words / 238));
  return `${mins} min read`;
}

function getImageDimensions(url: string): Promise<{ w: number; h: number }> {
  return new Promise(resolve => {
    const img = new window.Image();
    img.onload = () => resolve({ w: img.naturalWidth, h: img.naturalHeight });
    img.onerror = () => resolve({ w: 0, h: 0 });
    img.src = url;
  });
}

export function EntryEditor({
  date,
  entry,
  canEdit,
  showReadingTime,
  showWordCount,
  dailyGoal,
  globalTags = [],
  collapsed,
  onToggleCollapse,
}: EntryEditorProps) {
  const upsertEntry    = useChronicleStore(s => s.upsertEntry);
  const migrateToHtml  = useChronicleStore(s => s.migrateEntryToHtml);
  const toggleBookmark = useChronicleStore(s => s.toggleBookmark);
  const entries         = useChronicleStore(s => s.entries);

  // Re-render every 30s so the relative "Saved Xm ago" label stays fresh
  const [, setSavedAtTick] = useState(0);
  const [tagInput,       setTagInput]       = useState('');
  const [showSuggestions, setShowSuggestions] = useState(false);
  const tagRef = useRef<HTMLInputElement>(null);

  const [mediaItems, setMediaItems] = useState<MediaItem[]>([]);

  // Reading mode is automatic: an entry the user can't write to (a past entry,
  // unless "edit past entries" is on) opens as a read-only writing surface.
  const viewMode: 'write' | 'read' = canEdit ? 'write' : 'read';
  const [lightboxItem, setLightboxItem] = useState<MediaItem | null>(null);

  // v0.7.6 — page cover (reuses the entry's media). The page emoji icon was
  // removed in v0.7.7; the `icon` column is now vestigial (never read/written).
  const coverInputRef = useRef<HTMLInputElement>(null);

  // Load entry media items from IndexedDB
  useEffect(() => {
    let active = true;
    if (!entry?.id) {
      setMediaItems([]);
      return () => { active = false; };
    }
    mediaStorage.getForEntry(entry.id)
      .then(items => { if (active) setMediaItems(items); })
      .catch(() => { if (active) setMediaItems([]); });
    return () => { active = false; };
  }, [entry?.id]);

  // Video entries (Labs): the recorder stores the clip right after the entry is
  // created, which can race the load above — refresh on the explicit signal.
  useEffect(() => {
    const onMediaChanged = () => {
      if (!entry?.id) return;
      mediaStorage.getForEntry(entry.id).then(setMediaItems).catch(() => {});
    };
    window.addEventListener('anamnesis:media-changed', onMediaChanged);
    return () => window.removeEventListener('anamnesis:media-changed', onMediaChanged);
  }, [entry?.id]);

  // v0.7.7 — revoke the object URLs created for blob-backed media when the entry
  // changes or the editor unmounts (createObjectURL leaks until revoked).
  const objectUrlsRef = useRef<Set<string>>(new Set());
  useEffect(() => {
    for (const m of mediaItems) {
      if (m.dataUrl?.startsWith('blob:')) objectUrlsRef.current.add(m.dataUrl);
    }
  }, [mediaItems]);
  useEffect(() => {
    const urls = objectUrlsRef.current;
    return () => {
      for (const url of urls) URL.revokeObjectURL(url);
      urls.clear();
    };
  }, [entry?.id]);

  // Lazy migration (v0.7.4): the first time a legacy markdown entry is opened,
  // convert it to rich HTML (original markdown backed up by the store).
  useEffect(() => {
    if (entry?.id && entry.documentFormat !== 'html') {
      migrateToHtml(entry.id);
    }
  }, [entry?.id, entry?.documentFormat, migrateToHtml]);

  const handleAddMediaItem = async (item: MediaItem) => {
    await mediaStorage.put(item);
    setMediaItems(prev => {
      if (prev.some(i => i.id === item.id)) {
        return prev.map(i => i.id === item.id ? item : i);
      }
      return [...prev, item];
    });
  };

  const handleDeleteMediaItem = async (itemId: string) => {
    const current = useChronicleStore.getState().entries.find(e => e.date === date);
    if (current?.coverMediaId === itemId || (current && inlineMediaIdsFromHtml(entryHtml(current)).has(itemId))) return;
    await mediaStorage.delete(itemId);
    setMediaItems(prev => prev.filter(i => i.id !== itemId));
  };

  const handleEnsureEntry = (): Entry => {
    let activeEntry = entry;
    if (!activeEntry) {
      upsertEntry(date, { title: '', content: '', tags: [] });
      activeEntry = useChronicleStore.getState().entries.find(e => e.date === date)!;
    }
    return activeEntry;
  };

  // Shared by the file picker, drag-drop onto the canvas, and clipboard paste.
  // Returns the created items so callers can also reference them inline.
  const addFiles = async (files: File[]): Promise<MediaItem[]> => {
    const created: MediaItem[] = [];
    if (!files.length) return created;
    const activeEntry = handleEnsureEntry();
    if (!activeEntry) return created;

    for (const file of files) {
      if (file.size > MAX_MEDIA_BYTES) {
        console.warn(`[anamnesis/media] skipped ${file.name}: file exceeds 100 MB`);
        continue;
      }
      try {
        if (!file.type.startsWith('image/') && !file.type.startsWith('video/')) continue;
        const isVideo = file.type.startsWith('video/');
        const isGif   = file.type === 'image/gif';
        const type: MediaItem['type'] = isVideo ? 'video' : isGif ? 'gif' : 'image';

        // v0.7.7 — store the bytes as a Blob and display via a cheap object URL,
        // instead of holding a multi-MB base64 data: string in memory + the DOM.
        const blob: Blob = file;
        const objectUrl  = URL.createObjectURL(blob);
        const { w, h } = isVideo ? { w: 0, h: 0 } : await getImageDimensions(objectUrl);
        if (!isVideo && (w > MAX_MEDIA_DIMENSION || h > MAX_MEDIA_DIMENSION)) {
          URL.revokeObjectURL(objectUrl);
          console.warn(`[anamnesis/media] skipped ${file.name}: image dimensions exceed ${MAX_MEDIA_DIMENSION}px`);
          continue;
        }

        const item: MediaItem = {
          id:        crypto.randomUUID ? crypto.randomUUID() : Math.random().toString(36).substring(2, 9),
          entryId:   activeEntry.id,
          type,
          blob,
          dataUrl:   objectUrl,
          caption:   file.name.substring(0, file.name.lastIndexOf('.')) || '',
          width:     w || 800,
          height:    h || 600,
          createdAt: new Date().toISOString(),
        };
        await handleAddMediaItem(item);
        created.push(item);
      } catch (err) {
        console.error(err);
      }
    }
    return created;
  };

  const coverItem = mediaItems.find(m => m.id === entry?.coverMediaId) ?? null;
  // The cover banner is shown in the page head, not also as a strip attachment.
  const stripItems = useMemo(() => {
    const inline = inlineMediaIdsFromHtml(entryHtml(entry ?? { content: '', documentFormat: null }));
    return mediaItems.filter(m => m.id !== entry?.coverMediaId && !inline.has(m.id));
  }, [mediaItems, entry]);
  const removeCover = () => upsertEntry(date, { coverMediaId: null });
  const handleCoverChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? []);
    e.target.value = '';
    if (!files.length) return;
    const created = await addFiles([files[0]]);
    if (created[0]) upsertEntry(date, { coverMediaId: created[0].id });
  };

  // savedAt is derived directly from the entry; no setState per keystroke
  // (a state+effect here caused an extra nested render on every keystroke,
  // tripping React's update-depth limit during fast typing)
  const savedAt = entry?.updatedAt ?? null;
  useEffect(() => {
    const timer = setInterval(() => setSavedAtTick(t => t + 1), 30_000);
    return () => clearInterval(timer);
  }, []);

  const updateTitle   = (e: ChangeEvent<HTMLInputElement>)    => { if (!canEdit) return; upsertEntry(date, { title: e.target.value }); };

  const addTag = (tag: string) => {
    const t = tag.trim().replace(/,/g, '');
    if (!t || !canEdit) return;
    const current = entry?.tags ?? [];
    if (!current.includes(t)) upsertEntry(date, { tags: [...current, t] });
    setTagInput('');
    setShowSuggestions(false);
  };

  const removeTag = (tag: string) => {
    if (!canEdit) return;
    upsertEntry(date, { tags: (entry?.tags ?? []).filter(t => t !== tag) });
  };

  const handleTagKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter' || e.key === ',') { e.preventDefault(); addTag(tagInput); }
    else if (e.key === 'Backspace' && !tagInput && (entry?.tags.length ?? 0) > 0) {
      removeTag(entry!.tags[entry!.tags.length - 1]);
    }
  };

  const suggestionsSource = useMemo<string[]>(() => {
    const set = new Set<string>(globalTags);
    entries.forEach(e => e.tags.forEach(t => set.add(t)));
    return Array.from(set).sort();
  }, [globalTags, entries]);

  const suggestions = tagInput
    ? suggestionsSource.filter((t: string) => t.toLowerCase().startsWith(tagInput.toLowerCase()) && !(entry?.tags ?? []).includes(t))
    : suggestionsSource.filter((t: string) => !(entry?.tags ?? []).includes(t));

  // Counts come from the cached plain text (tag-stripped HTML). Fall back to
  // deriving it for legacy entries not yet migrated this session.
  const cleanText  = entry?.contentText ?? htmlToText(entry?.content ?? '');
  const words      = countWords(cleanText);
  const chars      = cleanText.length;
  const hasContent = words > 0;
  const reduceMotion = useReducedMotion();

  if (collapsed) {
    return (
      <motion.article
        className="editor-pane editor-pane--collapsed"
        onClick={onToggleCollapse}
        title="Expand text editor"
        role="button"
        tabIndex={0}
        onKeyDown={e => e.key === 'Enter' && onToggleCollapse?.()}
        initial={reduceMotion ? false : { opacity: 0, y: 8 }}
        animate={{ opacity: 1, y: 0 }}
        whileHover={reduceMotion ? undefined : { y: -2 }}
        whileTap={reduceMotion ? undefined : { scale: 0.97 }}
        transition={{ type: 'spring', duration: 0.35, bounce: 0.15 }}
      >
        <div className="editor-pane__collapsed-pill">
          <span className="editor-pane__collapsed-label">
            <PenLine size={13} />
            Editor
            {entry?.title && (
              <span className="editor-pane__collapsed-title">{entry.title}</span>
            )}
          </span>
          <ChevronUp size={14} />
        </div>
      </motion.article>
    );
  }

  return (
    <article className={`editor-pane${viewMode === 'read' ? ' editor-pane--reading' : ''}`}>
      {/* page-head + title share ONE grid row so the editor canvas stays the
          flexible minmax(380px,1fr) row of .editor-pane (else it collapses). */}
      <div className="editor-head">
      {(entry?.coverMediaId || canEdit) && (
        <div className="page-head">
          {coverItem && (
            <div className="page-head__cover">
              <img src={coverItem.dataUrl} alt={coverItem.caption || 'Cover image'} />
              {canEdit && (
                <div className="page-head__cover-actions">
                  <button type="button" className="page-head__cover-btn" onClick={() => coverInputRef.current?.click()}>Change</button>
                  <button type="button" className="page-head__cover-btn" onClick={removeCover}>Remove</button>
                </div>
              )}
            </div>
          )}
          {canEdit && !coverItem && (
            <div className="page-head__row">
              <div className="page-head__add-row">
                <button type="button" className="page-head__add" onClick={() => coverInputRef.current?.click()}>
                  <LucideImage size={14} /> Add cover
                </button>
              </div>
            </div>
          )}
        </div>
      )}
      <div className="editor-title-row">
        <input
          className="title-input"
          aria-label="Entry title"
          placeholder="Untitled memory"
          value={entry?.title ?? ''}
          onChange={updateTitle}
          readOnly={!canEdit}
        />
        <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
          {entry && (
            <button
              type="button"
              className={`bookmark-btn${entry.bookmarked ? ' bookmarked' : ''}`}
              onClick={() => toggleBookmark(entry.id)}
              title={entry.bookmarked ? 'Remove bookmark' : 'Bookmark this entry'}
              aria-label={entry.bookmarked ? 'Remove bookmark' : 'Bookmark entry'}
            >
              {entry.bookmarked ? <BookmarkCheck size={17} /> : <Bookmark size={17} />}
            </button>
          )}
          {onToggleCollapse && (
            <button
              type="button"
              className="icon-button subtle"
              onClick={onToggleCollapse}
              title="Collapse text editor"
              aria-label="Collapse text editor"
            >
              <ChevronDown size={15} />
            </button>
          )}
        </div>
      </div>

      </div>

      {entry?.kind === 'video' ? (
        // ── Video entry (Labs) — the video IS the entry: player, no editor. ──
        (() => {
          const clip = mediaItems.find(m => m.type === 'video');
          return (
            <div className="video-entry">
              {clip ? (
                <video
                  className="video-entry__player"
                  src={clip.dataUrl}
                  controls
                  playsInline
                  onClick={e => e.stopPropagation()}
                />
              ) : (
                <p className="video-entry__missing">
                  This video entry's clip could not be loaded (it may not have finished saving).
                </p>
              )}
            </div>
          );
        })()
      ) : viewMode === 'read' && entry ? (
        <EntryReader
          date={date}
          html={entryHtml(entry)}
          media={mediaItems}
          words={words}
          showReadingTime={showReadingTime}
          onOpenMedia={setLightboxItem}
        />
      ) : (
        <EntryCanvas
          entry={entry}
          docKey={date}
          mediaItems={stripItems}
          allMedia={mediaItems}
          canEdit={canEdit}
          onAddFiles={addFiles}
          onInsertFiles={addFiles}
          onDeleteMediaItem={handleDeleteMediaItem}
          onOpenMedia={setLightboxItem}
          onTextChange={(newText) => {
            if (!canEdit) return;
            upsertEntry(date, { content: newText });
          }}
        />
      )}

      {lightboxItem && (
        <MediaLightbox
          items={mediaItems}
          current={lightboxItem}
          onChange={setLightboxItem}
          onClose={() => setLightboxItem(null)}
        />
      )}

      <input ref={coverInputRef} type="file" accept="image/*" style={{ display: 'none' }} onChange={handleCoverChange} />

      <div className="writing-stats" data-hidden={!hasContent && !savedAt}>
        {hasContent && (
          <>
            {/* v0.8.5 - showWordCount had a toggle in Settings and no reader:
                the count was printed whatever it was set to. */}
            {showWordCount && (
              <>
                <span>{words.toLocaleString()} {words === 1 ? 'word' : 'words'}</span>
                <span>{chars.toLocaleString()} chars</span>
              </>
            )}
            {showReadingTime && words > 0 && <span>{readingTime(words)}</span>}
            {/* A target is only interesting against progress, and only when
                someone asked for one. Zero is off, and off is the default. */}
            {dailyGoal > 0 && (
              <span className="writing-stats__goal" data-met={words >= dailyGoal}>
                <span
                  className="writing-stats__bar"
                  style={{ width: `${Math.min(100, Math.round((words / dailyGoal) * 100))}%` }}
                  aria-hidden="true"
                />
                {words >= dailyGoal
                  ? `${dailyGoal.toLocaleString()} word goal met`
                  : `${(dailyGoal - words).toLocaleString()} to go`}
              </span>
            )}
          </>
        )}
        {savedAt && <span>Saved {formatRelativeTime(savedAt)}</span>}
      </div>

      {/* ── Tag chips row ── */}
      <div className="tag-row-chips" style={{ marginTop: '16px' }}>
        <div className="tag-chips">
          {(entry?.tags ?? []).map(tag => (
            <span key={tag} className="tag-chip">
              {tag}
              {canEdit && (
                <button
                  type="button"
                  className="tag-chip__remove"
                  onClick={() => removeTag(tag)}
                  aria-label={`Remove tag ${tag}`}
                >
                  ×
                </button>
              )}
            </span>
          ))}
          {canEdit && (
            <div className="tag-input-wrapper">
              <input
                ref={tagRef}
                className="tag-input"
                aria-label="Add tag"
                placeholder={(entry?.tags?.length ?? 0) === 0 ? 'Add tags…' : ''}
                value={tagInput}
                onChange={e => { setTagInput(e.target.value); setShowSuggestions(true); }}
                onKeyDown={handleTagKey}
                onFocus={() => setShowSuggestions(true)}
                onBlur={() => setTimeout(() => setShowSuggestions(false), 160)}
              />
              {showSuggestions && suggestions.length > 0 && (
                <div
                  className="tag-suggestions"
                  onMouseDown={(e) => e.preventDefault()}
                  onTouchStart={(e) => e.preventDefault()}
                >
                  {suggestions.slice(0, 8).map((t: string) => (
                    <button
                      key={t}
                      type="button"
                      className="tag-suggestion-item"
                      onClick={() => addTag(t)}
                    >
                      {t}
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}
          {!canEdit && (entry?.tags?.length ?? 0) === 0 && (
            <span style={{ fontSize: 11, color: 'var(--ink-faint)' }}>No tags</span>
          )}
        </div>
      </div>

      <MentionedOn date={date} entries={entries} />
    </article>
  );
}
