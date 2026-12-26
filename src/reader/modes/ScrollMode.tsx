/**
 * v0.8.2 - the whole diary, flowing.
 *
 * Entries run one after another with a date rule between them, so you scroll
 * back through weeks the way you would flip through a paper journal.
 *
 * Windowed, because a long diary cannot be in the DOM all at once: every entry
 * carries sanitized HTML and its own media, so rendering a thousand of them
 * would be the heaviest thing this app has ever done.
 */
import { useEffect, useMemo, useState } from 'react';
import type { MediaItem } from '../../types';
import type { ReaderModeProps } from '../modes';
import { EntryProse } from '../EntryProse';
import { entryHtml } from '../../services/entryContent';
import { mediaStorage } from '../../services/mediaStorage';
import { formatLongDate } from '../../utils/date';
import { entryTitle, readingMinutes, wordsIn } from '../entryMeta';

/** How many entries either side of the current one stay mounted. */
const RADIUS = 20;

export function windowOf(index: number, length: number, radius: number): { from: number; to: number } {
  if (length <= 0) return { from: 0, to: 0 };
  const at = Math.min(length - 1, Math.max(0, index));
  return { from: Math.max(0, at - radius), to: Math.min(length, at + radius + 1) };
}

export function ScrollMode({ entries, index }: ReaderModeProps) {
  const { from, to } = useMemo(() => windowOf(index, entries.length, RADIUS), [index, entries.length]);
  const shown = useMemo(() => entries.slice(from, to), [entries, from, to]);
  const [media, setMedia] = useState<Record<string, MediaItem[]>>({});
  const [lightbox, setLightbox] = useState<MediaItem | null>(null);

  useEffect(() => {
    let alive = true;
    void Promise.all(
      shown.map(async e => [e.id, await mediaStorage.getForEntry(e.id).catch(() => [])] as const),
    ).then(pairs => { if (alive) setMedia(Object.fromEntries(pairs)); });
    return () => { alive = false; };
  }, [shown]);

  return (
    <div className="reader-scroll">
      {shown.map(e => (
        <article className="reader-scroll__entry" key={e.id}>
          {/* Sticky, so the date of whatever you are reading stays visible as
              you scroll back through weeks. Without it the only marker is the
              rule you have already scrolled past. */}
          <div className="reader-scroll__rule" role="separator" aria-label={formatLongDate(e.date)}>
            <span>{formatLongDate(e.date)}</span>
            {entryTitle(e) && <strong>{entryTitle(e)}</strong>}
            <small>{wordsIn(e).toLocaleString()} words{readingMinutes(wordsIn(e)) > 0 ? `, ${readingMinutes(wordsIn(e))} min` : ''}</small>
          </div>
          <EntryProse html={entryHtml(e)} media={media[e.id] ?? []} onOpenMedia={setLightbox} />
        </article>
      ))}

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
