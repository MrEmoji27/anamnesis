/**
 * v0.8.2 - two pages side by side, with a turn.
 *
 * The entry is rendered once into a hidden measuring container at the page
 * width, block heights are read, and paginate turns them into pages. Nothing is
 * typed into it, so this happens once per entry and per resize rather than on
 * every keystroke, which is the whole difference between this and the live
 * pagination 0.7.6 removed.
 */
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import type { MediaItem } from '../../types';
import type { ReaderModeProps } from '../modes';
import { EntryProse, proseHtml } from '../EntryProse';
import { entryHtml } from '../../services/entryContent';
import { mediaStorage } from '../../services/mediaStorage';
import { formatLongDate } from '../../utils/date';
import { entryTitle } from '../entryMeta';
import { extentHeights, paginate } from '../pagination';

export function SpreadMode({ entries, index, onIndexChange, registerStep }: ReaderModeProps) {
  const entry = entries[index];
  const [media, setMedia] = useState<MediaItem[]>([]);
  const [lightbox, setLightbox] = useState<MediaItem | null>(null);
  const [pages, setPages] = useState<number[][]>([]);
  const [spread, setSpread] = useState(0);
  const measureRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    let alive = true;
    setMedia([]);
    setSpread(0);
    // Deliberately not clearing pages here. useEffect runs after
    // useLayoutEffect, so resetting them at this point threw away the
    // measurement that had just been taken and the spread stayed at one page
    // forever. The layout effect recomputes on the next html change anyway.
    if (!entry) return;
    void mediaStorage.getForEntry(entry.id)
      .then(items => { if (alive) setMedia(items); })
      .catch(() => { if (alive) setMedia([]); });
    return () => { alive = false; };
  }, [entry?.id]);

  const totalPagesRef = useRef(1);

  // Arrows turn pages here, and only move to the next entry once the spread has
  // run out of them. Returning false hands the step back to the shell.
  useEffect(() => {
    if (!registerStep) return;
    registerStep((delta: number) => {
      const total = totalPagesRef.current;
      let consumed = false;
      setSpread(current => {
        const next = current + delta;
        if (next < 0 || next * 2 >= total) return current;
        consumed = true;
        return next;
      });
      return consumed;
    });
    return () => registerStep(null);
  }, [registerStep]);

  const html = useMemo(
    () => (entry ? proseHtml(entryHtml(entry), media) : ''),
    [entry, media],
  );

  // Split once per entry rather than per render. Re-parsing the whole document
  // on every page turn would make turning pages the most expensive thing here.
  const blocks = useMemo(() => {
    if (!html) return [] as string[];
    const host = document.createElement('div');
    host.innerHTML = html;
    return Array.from(host.children).map(c => c.outerHTML);
  }, [html]);

  const pageRef = useRef<HTMLElement | null>(null);

  // Measure after paint, so the heights are real.
  //
  // The measuring container has to match the page it is standing in for. It
  // first did not carry .reader-prose, so every block was measured at the
  // default font and line height rather than the reading typography, came out
  // roughly half its real height, and thirty-one paragraphs were reported as
  // fitting on one page. Sizing it from the real page box removes the guess.
  useLayoutEffect(() => {
    const host = measureRef.current;
    const pageEl = pageRef.current;
    if (!host || !entry || !pageEl) return;

    const pageBox = pageEl.getBoundingClientRect();
    const pad = getComputedStyle(pageEl);
    const innerW = pageBox.width - parseFloat(pad.paddingLeft) - parseFloat(pad.paddingRight);
    // The page's intended height, not the height its content has stretched it
    // to. Pages are allowed to grow so an oversized block is never clipped,
    // which means measuring the rendered height feeds the answer back into the
    // question: the page grows to fit everything, so everything is reported as
    // fitting, so it stays one page forever.
    const target = parseFloat(pad.minHeight);
    const innerH = (Number.isFinite(target) && target > 0 ? target : pageBox.height)
      - parseFloat(pad.paddingTop) - parseFloat(pad.paddingBottom);
    if (innerW <= 0 || innerH <= 0) return;
    host.style.width = `${innerW}px`;

    const kids = Array.from(host.children) as HTMLElement[];
    // How far each block pushes the page down, so text wrapping a floated
    // image is not counted on top of the image (v0.9.0).
    const top = host.getBoundingClientRect().top + parseFloat(getComputedStyle(host).paddingTop || '0');
    const heights = extentHeights(kids.map(b => b.getBoundingClientRect()), top);
    // A floated image never ends a page: it moves on with the text it wraps.
    const keepWithNext = kids.map(b => b.matches('.composition-media[data-mode^="float"]'));
    const pageHeight = innerH;
    // Every height zero means layout has not happened (jsdom, or before paint).
    // Leave pages empty so the fallback below shows the whole entry instead of
    // a blank page.
    if (heights.length === 0 || heights.every(h => h === 0) || pageHeight === 0) return;
    setPages(paginate(heights, pageHeight, keepWithNext));
  }, [entry?.id, html]);

  if (!entry) return null;

  const sliceFor = (page: number[] | undefined) =>
    page ? page.map(i => blocks[i] ?? '').join('') : null;
  const left = sliceFor(pages[spread * 2]);
  const right = sliceFor(pages[spread * 2 + 1]);
  const total = Math.max(1, pages.length);
  totalPagesRef.current = total;
  const atFirst = spread === 0;
  const atLast = (spread + 1) * 2 >= total;

  return (
    <div className="reader-spread">
      <p className="reader-spread__date">
        {entryTitle(entry) && <strong>{entryTitle(entry)}</strong>}
        {formatLongDate(entry.date)}
      </p>

      <div className="reader-spread__book">
        <section className="reader-spread__page" ref={pageRef}>
          <EntryProse
            html={left ?? entryHtml(entry)}
            media={media}
            onOpenMedia={setLightbox}
          />
        </section>
        <section className="reader-spread__page">
          {right && <EntryProse html={right} media={media} onOpenMedia={setLightbox} />}
        </section>
      </div>

      <nav className="reader-spread__nav">
        <button
          type="button"
          aria-label="Previous page"
          onClick={() => (atFirst ? onIndexChange(index - 1) : setSpread(spread - 1))}
          disabled={atFirst && index <= 0}
        >
          <ChevronLeft size={16} />
        </button>
        <span>Pages {spread * 2 + 1} of {total}</span>
        <button
          type="button"
          aria-label="Next page"
          onClick={() => (atLast ? onIndexChange(index + 1) : setSpread(spread + 1))}
          disabled={atLast && index >= entries.length - 1}
        >
          <ChevronRight size={16} />
        </button>
      </nav>

      {/* Offscreen, at the page width, purely to be measured. */}
      <div
        className="reader-spread__measure reader-prose tt-content"
        ref={measureRef}
        aria-hidden="true"
        // eslint-disable-next-line react/no-danger
        dangerouslySetInnerHTML={{ __html: html }}
      />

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
