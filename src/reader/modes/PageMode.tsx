/**
 * v0.8.2 - one entry as a page on the wallpaper.
 *
 * The cheapest of the three modes and the one that proves the shell: if this
 * works, the registry, the keyboard map, the setting and the entry point are
 * all right, and the harder modes only have to render differently.
 */
import { useEffect, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import type { MediaItem } from '../../types';
import type { ReaderModeProps } from '../modes';
import { EntryProse } from '../EntryProse';
import { entryHtml } from '../../services/entryContent';
import { mediaStorage } from '../../services/mediaStorage';
import { formatLongDate } from '../../utils/date';
import { entryTitle, readingMinutes, wordsIn } from '../entryMeta';

export function PageMode({ entries, index, onIndexChange }: ReaderModeProps) {
  const entry = entries[index];
  const [media, setMedia] = useState<MediaItem[]>([]);
  const [lightbox, setLightbox] = useState<MediaItem | null>(null);

  useEffect(() => {
    let alive = true;
    setMedia([]);
    if (!entry) return;
    void mediaStorage.getForEntry(entry.id)
      .then(items => { if (alive) setMedia(items); })
      .catch(() => { if (alive) setMedia([]); });
    return () => { alive = false; };
  }, [entry?.id]);

  if (!entry) return null;

  const words = wordsIn(entry);
  const minutes = readingMinutes(words);

  return (
    <div className="reader-page">
      <article className="reader-page__sheet">
        {/* The title when the entry has one, with the date demoted to meta.
            An untitled entry keeps the date as its heading, so nothing is ever
            headed by a blank line. */}
        {entryTitle(entry)
          ? <h1 className="reader-page__title">{entryTitle(entry)}</h1>
          : <h1 className="reader-page__title">{formatLongDate(entry.date)}</h1>}
        <p className="reader-meta">
          {entryTitle(entry) && <span>{formatLongDate(entry.date)}</span>}
          <span>{words.toLocaleString()} {words === 1 ? 'word' : 'words'}</span>
          {minutes > 0 && <span>{minutes} min read</span>}
        </p>
        <EntryProse html={entryHtml(entry)} media={media} onOpenMedia={setLightbox} />
      </article>

      <nav className="reader-page__nav">
        <button
          type="button"
          onClick={() => onIndexChange(index - 1)}
          disabled={index <= 0}
          aria-label="Newer entry"
        >
          <ChevronLeft size={16} /> Newer
        </button>
        <span className="reader-page__count">{index + 1} of {entries.length}</span>
        <button
          type="button"
          onClick={() => onIndexChange(index + 1)}
          disabled={index >= entries.length - 1}
          aria-label="Older entry"
        >
          Older <ChevronRight size={16} />
        </button>
      </nav>

      {lightbox && (
        <div className="reader-lightbox" role="presentation" onClick={() => setLightbox(null)}>
          {lightbox.type === 'video'
            ? <video src={lightbox.dataUrl} controls autoPlay playsInline />
            : <img src={lightbox.dataUrl} alt={lightbox.caption ?? ''} />}
        </div>
      )}
    </div>
  );
}
