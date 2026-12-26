// ─────────────────────────────────────────────────────────────────────────────
// Entry canvas: the writing surface (rich text) plus a simple media strip below
// it. v0.7.7 — media can live INLINE in the text again (see RichEditor /
// MediaEmbed) AND in the strip below; both read the same entry media store.
// Files dropped on the editor go inline; the strip's own add stays non-inline.
// ─────────────────────────────────────────────────────────────────────────────

import { ImagePlus } from 'lucide-react';
import { useMemo, useState } from 'react';
import type { Entry, MediaItem } from '../types';
import { RichEditor } from './RichEditor';
import { useChronicleStore } from '../hooks/useChronicleStore';
import { getWrittenEntries } from '../hooks/useWrittenEntries';
import { DayLinkHover } from './DayLinkHover';
import { useNamesStore } from '../services/names';
import { nameUsage } from '../document/linkIndex';
import type { MentionNames } from './MentionMenu';
import { DocumentOutline } from './DocumentOutline';
import type { Editor } from '@tiptap/react';
import { MediaStrip } from './MediaStrip';
import { settingsService } from '../services/settingsService';
import { entryHtml } from '../services/entryContent';

interface EntryCanvasProps {
  entry?: Entry;
  /** Stable document identity (the entry DATE). */
  docKey: string;
  mediaItems: MediaItem[];
  /** v0.7.7 — all entry media (resolves inline <media-embed> references). */
  allMedia?: MediaItem[];
  canEdit: boolean;
  /** Add files to the entry's media (non-inline strip). */
  onAddFiles: (files: File[]) => void;
  /** v0.7.7 — create + store files and return them for inline insertion. */
  onInsertFiles?: (files: File[]) => Promise<MediaItem[]>;
  onDeleteMediaItem: (itemId: string) => void;
  onOpenMedia: (item: MediaItem) => void;
  onTextChange: (text: string) => void;
}

export function EntryCanvas({
  entry,
  docKey,
  mediaItems,
  allMedia,
  canEdit,
  onAddFiles,
  onInsertFiles,
  onDeleteMediaItem,
  onOpenMedia,
  onTextChange,
}: EntryCanvasProps) {
  const [isDragOver, setIsDragOver] = useState(false);
  const [editor, setEditor] = useState<Editor | null>(null);

  const htmlContent = useMemo(() => entryHtml(entry ?? { content: '', documentFormat: null }), [entry]);

  const settings = settingsService.load();
  const fontSizePx = settings.fontSize === 'sm' ? '13px' : settings.fontSize === 'lg' ? '18px' : '15px';
  const fontFamilyString = settings.fontFamily === 'serif' ? '"Georgia", "Cambria", serif' :
                           settings.fontFamily === 'sans' ? '"Aptos", "Segoe UI", system-ui, sans-serif' :
                           settings.fontFamily === 'mono' ? '"Cascadia Code", "Consolas", "Courier New", monospace' :
                           `"${settings.fontFamily}", "Georgia", "Cambria", serif`;
  const lineHeight = settings.lineHeight === 'compact' ? parseFloat(fontSizePx) * 1.5 :
                     settings.lineHeight === 'relaxed' ? parseFloat(fontSizePx) * 2.1 :
                     parseFloat(fontSizePx) * 1.78;

  // v0.9.0 - names for the "@" menu. Usage is only worked out while the menu is open.
  const names = useNamesStore(s => s.names);
  const nameIndex = useNamesStore(s => s.byId);
  const canCreateName = useNamesStore(s => !s.locked && s.diaryId !== null);
  const mentionNames = useMemo<MentionNames>(() => ({
    names,
    canCreate: canCreateName,
    usage: () => nameUsage(useChronicleStore.getState().entries, nameIndex),
    create: label => useNamesStore.getState().create(label),
  }), [names, nameIndex, canCreateName]);

  return (
    <div
      style={{ position: 'relative', display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0 }}
      onDragOver={e => { if (e.dataTransfer.types.includes('Files')) { e.preventDefault(); setIsDragOver(true); } }}
      onDragLeave={e => { if (e.currentTarget === e.target) setIsDragOver(false); }}
      onDropCapture={() => setIsDragOver(false)}
      onDragEnd={() => setIsDragOver(false)}
      onDrop={e => {
        setIsDragOver(false);
        const files = Array.from(e.dataTransfer.files ?? []);
        if (files.length && canEdit && !e.defaultPrevented && !(e.target as HTMLElement).closest('.ProseMirror')) {
          e.preventDefault();
          onAddFiles(files);
        }
      }}
    >
      {isDragOver && canEdit && (
        <div style={{ position: 'absolute', inset: 0, zIndex: 50, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 8, background: 'color-mix(in srgb, var(--accent) 7%, var(--paper-bright) 85%)', border: '2px dashed var(--accent)', borderRadius: 10, pointerEvents: 'none', color: 'var(--accent-ink)' }}>
          <ImagePlus size={32} />
          <span style={{ fontWeight: 600, fontSize: 14 }}>Drop into writing to place media, or here to attach</span>
        </div>
      )}

      <div style={{ flex: 1, overflowY: 'auto', minHeight: 0, display: 'flex', flexDirection: 'column' }}>
        {/* v0.8.5 - the outline sits beside the prose, and takes no room at all
            when the entry has no headings or the setting is off. */}
        <div className="editor-with-outline" data-outline={settings.editorOutline}>
        <RichEditor
          key={docKey}
          docId={docKey}
          value={htmlContent}
          onChange={onTextChange}
          readOnly={!canEdit}
          spellCheck={settings.spellCheck}
          typewriter={settings.typewriter}
          fontFamily={fontFamilyString}
          fontSize={fontSizePx}
          lineHeight={lineHeight}
          placeholder="Type here..."
          onAddFiles={canEdit ? onAddFiles : undefined}
          media={allMedia ?? mediaItems}
          onInsertFiles={canEdit ? onInsertFiles : undefined}
          onOpenMedia={onOpenMedia}
          onEditorReady={setEditor}
          docDate={docKey}
          hasEntryOn={date => getWrittenEntries().some(e => e.date === date && !e.locked)}
          mentionNames={mentionNames}
        />
        <DayLinkHover container={editor?.view.dom ?? null} />
        {settings.editorOutline && <DocumentOutline editor={editor} />}
        </div>

        <MediaStrip
          items={mediaItems}
          canEdit={canEdit}
          onAddFiles={onAddFiles}
          onOpen={onOpenMedia}
          onRemove={onDeleteMediaItem}
        />
      </div>
    </div>
  );
}
