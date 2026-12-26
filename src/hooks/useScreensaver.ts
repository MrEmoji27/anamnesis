import { useCallback, useEffect, useRef, useState } from 'react';
import type { Settings } from '../services/settingsService';

/* v0.8.0 — screensaver.
 *
 * After N idle minutes (or on demand) the entire UI fades out and only the
 * wallpaper is left. Nothing unmounts: `#root` is faded and made
 * pointer-transparent by CSS keyed off `data-screensaver` on <html>, so open
 * modals, unsaved edits and scroll positions all survive — waking up is a fade,
 * not a re-render.
 *
 * The state flag lives here; the overlay (clock, hint) is Screensaver.tsx.
 */

export const MIN_SCREENSAVER_MINUTES = 1;
export const MAX_SCREENSAVER_MINUTES = 120;

/** How long the overlay ignores input after appearing. Without it, the
 *  pointerup from clicking "Start now" would dismiss it instantly. */
const ARM_MS = 600;
/** Coarse sweep, same trick as the auto-lock timer: a timestamp plus an
 *  occasional check, so pointermove stays cheap. */
const SWEEP_MS = 15_000;
/** Some systems emit pointermove with no actual movement (a redraw, a tablet
 *  digitiser). Require a real nudge before waking. */
const WAKE_MOVE_PX = 4;

const WAKE_EVENTS = ['pointermove', 'pointerdown', 'keydown', 'wheel', 'touchstart'] as const;

type ScreensaverSettings = Pick<Settings, 'screensaverEnabled' | 'screensaverMinutes'>;

/** Idle delay in ms, or null when the screensaver is off. Pure, for tests. */
export function screensaverIdleMs(settings: ScreensaverSettings): number | null {
  if (!settings.screensaverEnabled) return null;
  const minutes = settings.screensaverMinutes;
  if (!Number.isFinite(minutes) || minutes <= 0) return null;
  const clamped = Math.min(MAX_SCREENSAVER_MINUTES, Math.max(MIN_SCREENSAVER_MINUTES, Math.round(minutes)));
  return clamped * 60_000;
}

type Options = {
  settings: ScreensaverSettings;
  /** Never start (and stop if running): the diary is locked, or a recording is
   *  in flight and hiding its timer would be alarming. */
  suspended?: boolean;
};

export function useScreensaver({ settings, suspended = false }: Options) {
  const [active, setActive] = useState(false);
  const lastActivity = useRef(Date.now());

  const start = useCallback(() => setActive(true), []);
  const stop = useCallback(() => {
    lastActivity.current = Date.now();
    setActive(false);
  }, []);

  // ── Idle watch (only while asleep) ───────────────────────────────────────
  useEffect(() => {
    const idleMs = screensaverIdleMs(settings);
    if (idleMs === null || suspended || active) return;

    const mark = () => { lastActivity.current = Date.now(); };
    mark();
    for (const ev of WAKE_EVENTS) window.addEventListener(ev, mark, { passive: true });
    const sweep = setInterval(() => {
      if (Date.now() - lastActivity.current >= idleMs) setActive(true);
    }, SWEEP_MS);

    return () => {
      for (const ev of WAKE_EVENTS) window.removeEventListener(ev, mark);
      clearInterval(sweep);
    };
  }, [settings.screensaverEnabled, settings.screensaverMinutes, suspended, active]); // eslint-disable-line react-hooks/exhaustive-deps

  // ── Wake watch (only while running) ──────────────────────────────────────
  useEffect(() => {
    if (!active) return;

    const root = document.documentElement;
    root.dataset.screensaver = 'on';

    let armed = false;
    const arm = setTimeout(() => { armed = true; }, ARM_MS);
    let anchor: { x: number; y: number } | null = null;

    const wake = (e: Event) => {
      if (!armed) return;
      if (e.type === 'pointermove') {
        const { clientX: x, clientY: y } = e as PointerEvent;
        if (!anchor) { anchor = { x, y }; return; }
        if (Math.abs(x - anchor.x) < WAKE_MOVE_PX && Math.abs(y - anchor.y) < WAKE_MOVE_PX) return;
      }
      stop();
    };

    for (const ev of WAKE_EVENTS) window.addEventListener(ev, wake, { passive: true });
    return () => {
      clearTimeout(arm);
      for (const ev of WAKE_EVENTS) window.removeEventListener(ev, wake);
      delete root.dataset.screensaver;
    };
  }, [active, stop]);

  // Something took over (lock, recording) — get out of the way.
  useEffect(() => {
    if (suspended && active) stop();
  }, [suspended, active, stop]);

  return { active, start, stop };
}
