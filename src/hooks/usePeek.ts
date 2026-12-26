/**
 * v0.8.1 - peek.
 *
 * While an appearance control is being dragged, fade the Settings modal so the
 * user can watch the editor and sidebar they are actually changing. Settings
 * covers the app, so without this you drag, close, look, reopen, adjust.
 *
 * The risk lives entirely in the release. A pointerup that never arrives (the
 * pointer left the window, another element captured it, the OS stole focus)
 * would leave the panel at 8% opacity with no way back, which reads as the app
 * breaking rather than as a feature. Five independent triggers clear it, a
 * timeout catches whatever they all miss, and unmount clears it too.
 */
import { useCallback, useEffect, useRef, useState } from 'react';

/** Keys that actually move a range input. Tab must not strobe the whole app. */
const SLIDER_KEYS = new Set([
  'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End', 'PageUp', 'PageDown',
]);

/** Last resort. Long enough for a slow drag, short enough to be a rescue. */
const MAX_PEEK_MS = 8000;

export function usePeek() {
  const [peeking, setPeeking] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const release = useCallback(() => {
    if (timer.current) { clearTimeout(timer.current); timer.current = null; }
    delete document.documentElement.dataset.peek;
    setPeeking(false);
  }, []);

  const hold = useCallback(() => {
    document.documentElement.dataset.peek = 'on';
    setPeeking(true);
    // Restart the clock on every hold, so a slow drag is not dropped under the
    // user's hand at the eight second mark.
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(release, MAX_PEEK_MS);
  }, [release]);

  useEffect(() => {
    window.addEventListener('blur', release);
    return () => {
      window.removeEventListener('blur', release);
      // Unmounting mid-drag must not leave the flag behind: the element that
      // would have released it is gone.
      release();
    };
  }, [release]);

  return {
    peeking,
    hold,
    release,
    bind: {
      onPointerDown: hold,
      onPointerUp: release,
      onPointerCancel: release,
      onLostPointerCapture: release,
      onKeyDown: (e: { key: string }) => { if (SLIDER_KEYS.has(e.key)) hold(); },
      onKeyUp: release,
    },
  };
}
