// ─────────────────────────────────────────────────────────────────────────────
// v0.8.0 — reading mode for entries the user can't (or doesn't want to) edit.
// Replaces the old paged "book" reader with a calm, scrollable reading surface:
// a comfortable centered measure, the entry's typography settings respected,
// inline media rendered as real figures (click → lightbox), annotation hover
// previews, and a slim scroll-progress bar. No editing chrome at all.
// ─────────────────────────────────────────────────────────────────────────────

import { useEffect, useMemo, useState } from 'react';
import type { KeyboardEvent as ReactKeyboardEvent, MouseEvent as ReactMouseEvent } from 'react';
import { CalendarDays, FileText, Timer } from 'lucide-react';
import type { MediaItem } from '../types';
import { renderReaderComposition } from '../document/renderCompositionMedia';
import { sanitizeHtml } from '../utils/sanitizeHtml';
import { displayLinks, openDayLinkAt, openNameMentionAt } from '../document/dayLinkEvents';
import { useNamesStore } from '../services/names';
import { labelIn } from '../services/nameModel';
import { DayLinkHover } from './DayLinkHover';
import { formatLongDate } from '../utils/date';
import { MediaAnnoPopover, useAnnotationHover } from './MediaAnnoPopover';

type EntryReaderProps = {
  /** Entry date key (YYYY-MM-DD) — shown in the meta line. */
  date: string;
  html: string;
  media: MediaItem[];
  words: number;
  showReadingTime?: boolean;
  onOpenMedia: (item: MediaItem) => void;
};

export function EntryReader({ date, html, media, words, showReadingTime = false, onOpenMedia }: EntryReaderProps) {
  const [scrollEl, setScrollEl] = useState<HTMLDivElement | null>(null);
  const [proseEl, setProseEl] = useState<HTMLDivElement | null>(null);
  const [progress, setProgress] = useState(0);

  const mediaById = useMemo(() => new Map(media.map(m => [m.id, m])), [media]);

  // Stored HTML → sanitized, display-ready HTML: media-embed markers become
  // real <figure> elements; everything else is already render-safe.
  // v0.9.0 - names show what they are called now, not what was saved.
  const nameIndex = useNamesStore(s => s.byId);
  const body = useMemo(
    () => displayLinks(sanitizeHtml(renderReaderComposition(html, media)), id => labelIn(nameIndex, id)),
    [html, media, nameIndex],
  );

  const hasContent = words > 0 || /<(?:p|h[1-6]|ul|ol|blockquote|table|img|figure)[\s>]/i.test(body);
  const minutes = Math.max(1, Math.round(words / 238));

  // Annotation hover previews (delegated against the injected prose DOM).
  const { hover, setHover, keepOpen, close } = useAnnotationHover(proseEl);
  const hoverItem = hover ? mediaById.get(hover.id) ?? null : null;

  // Slim scroll-progress bar driven by the reader's own scroll container.
  useEffect(() => {
    const el = scrollEl;
    if (!el) return;
    const onScroll = () => {
      const max = el.scrollHeight - el.clientHeight;
      setProgress(max > 0 ? Math.min(1, Math.max(0, el.scrollTop / max)) : 1);
    };
    onScroll();
    el.addEventListener('scroll', onScroll, { passive: true });
    return () => el.removeEventListener('scroll', onScroll);
  }, [scrollEl, body]);

  // Delegated clicks: figures (and their captions/images) open the lightbox.
  // Annotation spans are excluded — their hover popover owns that interaction.
  const onProseClick = (e: ReactMouseEvent) => {
    if (openDayLinkAt(e.target) || openNameMentionAt(e.target)) return;
    if ((e.target as HTMLElement).closest('.media-annotation')) return;
    const fig = (e.target as HTMLElement).closest('.reader-media[data-media-id]') as HTMLElement | null;
    if (!fig) return;
    const item = mediaById.get(fig.getAttribute('data-media-id') ?? '');
    if (item) onOpenMedia(item);
  };
  const onProseKeyDown = (e: ReactKeyboardEvent) => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    if (openDayLinkAt(e.target) || openNameMentionAt(e.target)) { e.preventDefault(); return; }
    const target = e.target as HTMLElement;
    if (!target.matches('figure.reader-media[data-media-id]')) return;
    const item = mediaById.get(target.getAttribute('data-media-id') ?? '');
    if (item) { e.preventDefault(); onOpenMedia(item); }
  };

  return (
    <div className="entry-reader" ref={setScrollEl}>
      <div className="entry-reader__progress" aria-hidden="true">
        <span style={{ width: `${Math.round(progress * 100)}%` }} />
      </div>

      <div className="entry-reader__inner">
        {hasContent ? (
          <>
            <div className="entry-reader__meta">
              <span><CalendarDays size={13} /> {formatLongDate(date)}</span>
              <span><FileText size={13} /> {words.toLocaleString()} {words === 1 ? 'word' : 'words'}</span>
              {showReadingTime && words > 0 && (
                <span><Timer size={13} /> {minutes} min read</span>
              )}
            </div>
            {/* eslint-disable-next-line react/no-danger */}
            <div
              ref={setProseEl}
              className="entry-reader__prose tt-content"
              onClick={onProseClick}
              onKeyDown={onProseKeyDown}
              dangerouslySetInnerHTML={{ __html: body }}
            />
            <DayLinkHover container={proseEl} />
          </>
        ) : (
          <p className="entry-reader__empty">This entry is empty.</p>
        )}
      </div>

      {hoverItem && hover && (
        <MediaAnnoPopover
          item={hoverItem}
          left={hover.left}
          top={hover.top}
          onViewFull={() => { close(); onOpenMedia(hoverItem); }}
          onKeepOpen={keepOpen}
          onClose={() => setHover(null)}
        />
      )}
    </div>
  );
}
