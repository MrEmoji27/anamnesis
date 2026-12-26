/* ── Scroll fade ─────────────────────────────────────────────────────────────
 *
 * Scrollbar chrome is hidden app-wide (see the Scrollbars note in styles.css),
 * which cost us the one signal that said "there is more below". Two bugs hid
 * behind that gap — a clipped history list and a heatmap that silently became a
 * horizontal scroller — so the affordance has to come back in some form.
 *
 * This puts it back as a soft fade at whichever edge has more content. It is
 * *dynamic*: a permanent gradient would fade the last line of a list you have
 * already scrolled to the end of, which reads as a rendering bug rather than a
 * hint.
 *
 * Applied centrally rather than per component: it finds anything that actually
 * scrolls and marks it, so a new panel gets the behaviour without a call-site
 * edit. The elements only ever receive two custom properties; the fade itself
 * is CSS.
 */

/** Edges within this many pixels of the end count as "at the end" — a fade
 *  flickering over the last pixel of a smooth-scroll is worse than no fade. */
const EDGE_SLOP = 4;
/** Below this, a scroller is not worth marking: the content essentially fits. */
const MIN_OVERFLOW = 8;

/**
 * Surfaces that must never be masked. The writing surface is the obvious one —
 * fading the line you are typing is intolerable — and the reader is the same
 * argument for reading.
 */
const EXCLUDED = [
  '.tt-content',
  '.rich-editor__content',
  '.freeform-text-editor',
  '.paged-reader__body',
  '.entry-canvas-container',
];

/** Only containers can be scrollers; this keeps the sweep off leaf nodes. */
const CANDIDATES = 'div, section, aside, main, nav, ul, ol, form, dialog';

export type FadeFlags = { top: number; bottom: number };

/** Pure: scroll position → which edges should be faded. Exported for tests. */
export function fadeFlags(scrollTop: number, scrollHeight: number, clientHeight: number): FadeFlags {
  if (scrollHeight - clientHeight < MIN_OVERFLOW) return { top: 0, bottom: 0 };
  const atTop = scrollTop <= EDGE_SLOP;
  const atBottom = scrollTop >= scrollHeight - clientHeight - EDGE_SLOP;
  return { top: atTop ? 0 : 1, bottom: atBottom ? 0 : 1 };
}

function isExcluded(el: Element): boolean {
  return EXCLUDED.some(sel => el.matches(sel) || el.closest(sel) !== null);
}

function scrollsVertically(el: Element): boolean {
  const overflowY = getComputedStyle(el).overflowY;
  if (!/auto|scroll/.test(overflowY)) return false;
  return el.scrollHeight - el.clientHeight >= MIN_OVERFLOW;
}

/** Last written state per element. Writing an inline style is itself a DOM
 *  mutation, and the observer below watches `style` — without this guard the
 *  sweep would feed itself forever. */
const painted = new WeakMap<HTMLElement, string>();

function paint(el: HTMLElement) {
  const { top, bottom } = fadeFlags(el.scrollTop, el.scrollHeight, el.clientHeight);
  const next = `${top}${bottom}`;
  if (painted.get(el) === next) return;
  painted.set(el, next);

  if (!top && !bottom) {
    // Drop the attribute entirely rather than leaving a no-op mask in place: a
    // mask-image is a compositing layer even when it hides nothing.
    if (el.dataset.scrollFade !== undefined) delete el.dataset.scrollFade;
    return;
  }
  el.dataset.scrollFade = '';
  el.style.setProperty('--fade-top', String(top));
  el.style.setProperty('--fade-bottom', String(bottom));
}

/**
 * Start marking scrollers. Idempotent, and returns a teardown.
 *
 * A single delegated scroll listener in the capture phase covers every
 * scroller, present and future — scroll does not bubble, but it does capture,
 * so one listener on the document beats one per panel.
 */
export function initScrollFade(): () => void {
  if (typeof document === 'undefined') return () => {};

  const tracked = new Set<HTMLElement>();
  let frame = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const sweep = () => {
    frame = 0;
    // Containers only. `*` would mean a getComputedStyle over every span in a
    // long entry, and this runs on DOM changes.
    for (const el of document.querySelectorAll<HTMLElement>(CANDIDATES)) {
      if (el === document.body || el === document.documentElement) continue;
      if (isExcluded(el)) continue;
      if (!scrollsVertically(el)) {
        if (el.dataset.scrollFade !== undefined) {
          delete el.dataset.scrollFade;
          painted.delete(el);
          tracked.delete(el);
        }
        continue;
      }
      tracked.add(el);
      paint(el);
    }
  };

  // Debounced, not per-frame: the editor rewrites its DOM on every keystroke,
  // and a sweep per keystroke would be a measurable typing cost.
  const schedule = () => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = undefined;
      if (!frame) frame = requestAnimationFrame(sweep);
    }, 180);
  };

  const onScroll = (e: Event) => {
    const el = e.target;
    if (el instanceof HTMLElement && tracked.has(el)) paint(el);
    else if (el instanceof HTMLElement && !isExcluded(el) && scrollsVertically(el)) {
      tracked.add(el);
      paint(el);
    }
  };

  // Capture: scroll events do not bubble, so this is the one place that sees
  // every scroller without registering a listener on each.
  document.addEventListener('scroll', onScroll, { capture: true, passive: true });
  window.addEventListener('resize', schedule, { passive: true });

  // Panels mount, lists grow, a modal opens: re-check on any DOM change, but
  // only once per frame.
  const mo = new MutationObserver(records => {
    // Typing is a storm of mutations inside the editor, and the editor is
    // excluded anyway — do not even schedule for those.
    const relevant = records.some(r => {
      const target = r.target instanceof Element ? r.target : r.target.parentElement;
      return target ? !isExcluded(target) : false;
    });
    if (relevant) schedule();
  });
  mo.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['class', 'style'] });

  schedule();

  return () => {
    document.removeEventListener('scroll', onScroll, { capture: true });
    window.removeEventListener('resize', schedule);
    mo.disconnect();
    if (timer) clearTimeout(timer);
    if (frame) cancelAnimationFrame(frame);
    for (const el of tracked) { delete el.dataset.scrollFade; painted.delete(el); }
    tracked.clear();
  };
}
