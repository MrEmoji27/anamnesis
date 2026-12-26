/**
 * v0.8.2 - the entry body, shared by every reading mode.
 *
 * Lifted from EntryReader, which keeps using its own copy for the in-pane
 * read-only view. Stored HTML becomes display HTML: media markers turn into
 * real figures that open the lightbox, and the whole thing is sanitized before
 * it goes anywhere near dangerouslySetInnerHTML.
 */
import { footnotesOf } from '../components/extensions/Footnote';
import { useMemo, useState } from 'react';
import type { KeyboardEvent as ReactKeyboardEvent, MouseEvent as ReactMouseEvent } from 'react';
import type { MediaItem } from '../types';
import { renderReaderComposition } from '../document/renderCompositionMedia';
import { sanitizeHtml } from '../utils/sanitizeHtml';
import { highlightCodeBlocks } from '../document/highlightHtml';
import { MediaAnnoPopover, useAnnotationHover } from '../components/MediaAnnoPopover';
import { displayLinks, openDayLinkAt, openNameMentionAt } from '../document/dayLinkEvents';
import { useNamesStore } from '../services/names';
import { labelIn } from '../services/nameModel';
import { DayLinkHover } from '../components/DayLinkHover';

export function proseHtml(html: string, media: MediaItem[]): string {
  return highlightCodeBlocks(sanitizeHtml(renderReaderComposition(html, media)));
}

type Props = {
  html: string;
  media: MediaItem[];
  onOpenMedia: (item: MediaItem) => void;
};

export function EntryProse({ html, media, onOpenMedia }: Props) {
  const [proseEl, setProseEl] = useState<HTMLDivElement | null>(null);
  const byId = useMemo(() => new Map(media.map(m => [m.id, m])), [media]);
  // v0.9.0 - names show what they are called now, not what was saved.
  const nameIndex = useNamesStore(s => s.byId);
  const body = useMemo(() => displayLinks(proseHtml(html, media), id => labelIn(nameIndex, id)), [html, media, nameIndex]);

  const { hover, setHover, keepOpen, close } = useAnnotationHover(proseEl);
  const hoverItem = hover ? byId.get(hover.id) ?? null : null;

  // Delegated: figures open the lightbox, annotations keep their own popover.
  const onClick = (e: ReactMouseEvent) => {
    if (openDayLinkAt(e.target) || openNameMentionAt(e.target)) return;
    if ((e.target as HTMLElement).closest('.media-annotation')) return;
    const fig = (e.target as HTMLElement).closest('.reader-media[data-media-id]') as HTMLElement | null;
    if (!fig) return;
    const item = byId.get(fig.getAttribute('data-media-id') ?? '');
    if (item) onOpenMedia(item);
  };
  const onKeyDown = (e: ReactKeyboardEvent) => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    if (openDayLinkAt(e.target) || openNameMentionAt(e.target)) { e.preventDefault(); return; }
    const target = e.target as HTMLElement;
    if (!target.matches('figure.reader-media[data-media-id]')) return;
    const item = byId.get(target.getAttribute('data-media-id') ?? '');
    if (item) { e.preventDefault(); onOpenMedia(item); }
  };

  // v0.8.5 - the notes themselves. In the editor a footnote is a marker you
  // click; in the reader there is nothing to click, so they are listed at the
  // end. The numbering is the same CSS counter, so the list and the markers
  // agree without either knowing about the other.
  const notes = footnotesOf(body);

  return (
    <>
      {/* eslint-disable-next-line react/no-danger */}
      <div
        ref={setProseEl}
        className="reader-prose tt-content"
        onClick={onClick}
        onKeyDown={onKeyDown}
        dangerouslySetInnerHTML={{ __html: body }}
      />
      <DayLinkHover container={proseEl} />
      {notes.length > 0 && (
        <aside className="footnote-notes" aria-label="Footnotes">
          <ol>
            {notes.map((note, i) => <li key={`${i}-${note.slice(0, 24)}`}>{note}</li>)}
          </ol>
        </aside>
      )}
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
    </>
  );
}
