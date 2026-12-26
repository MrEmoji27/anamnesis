/* ── Range fill ──────────────────────────────────────────────────────────────
 *
 * A styled slider loses the browser's own filled track: the moment a range
 * input takes `appearance: none`, `accent-color` stops painting the portion to
 * the left of the thumb, and CSS has no way to know where the thumb is. So the
 * position is published as a custom property and the track paints itself with a
 * gradient.
 *
 * One delegated listener plus a light sync loop, rather than wiring every
 * slider by hand:
 *   - `input` bubbles, so dragging is covered by a single listener;
 *   - React setting `.value` on a controlled input fires no event at all, which
 *     is how a preset button moves three sliders at once, so the sync pass
 *     catches those;
 *   - the loop only runs while sliders are actually on screen.
 */

const RANGE = 'input[type="range"]';
const SYNC_MS = 150;

/** Where the thumb sits, 0-100%. */
export function fillPercent(value: number, min: number, max: number): number {
  if (!Number.isFinite(value) || !Number.isFinite(min) || !Number.isFinite(max)) return 0;
  if (max <= min) return 0;
  const clamped = Math.min(max, Math.max(min, value));
  return ((clamped - min) / (max - min)) * 100;
}

function paint(el: HTMLInputElement) {
  const pct = fillPercent(Number(el.value), Number(el.min || 0), Number(el.max || 100));
  const next = `${pct.toFixed(2)}%`;
  // Writing a style is itself a DOM mutation the observer would see, so only
  // write when the value actually moved.
  if (el.dataset.fill === next) return;
  el.dataset.fill = next;
  el.style.setProperty('--range-fill', next);
}

export function initRangeFill(): () => void {
  if (typeof document === 'undefined') return () => {};

  let timer: ReturnType<typeof setInterval> | undefined;

  const sweep = () => {
    const ranges = document.querySelectorAll<HTMLInputElement>(RANGE);
    for (const el of ranges) paint(el);

    // Idle when there is nothing to keep in sync; a settings panel is open for
    // seconds at a time, not for the life of the app.
    if (ranges.length === 0 && timer) {
      clearInterval(timer);
      timer = undefined;
    } else if (ranges.length > 0 && !timer) {
      timer = setInterval(sweep, SYNC_MS);
    }
  };

  const onInput = (e: Event) => {
    const el = e.target;
    if (el instanceof HTMLInputElement && el.type === 'range') paint(el);
  };

  document.addEventListener('input', onInput, { passive: true });
  const mo = new MutationObserver(sweep);
  mo.observe(document.body, { childList: true, subtree: true });
  sweep();

  return () => {
    document.removeEventListener('input', onInput);
    mo.disconnect();
    if (timer) clearInterval(timer);
  };
}
