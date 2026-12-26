import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';

/* v0.8.0 — the screensaver overlay.
 *
 * Portalled to <body>, not rendered inside #root: CSS fades #root out while the
 * screensaver runs, so an overlay living inside it would fade out too.
 *
 * Deliberately almost empty — the wallpaper is the point. */

type Props = {
  showClock: boolean;
  onWake: () => void;
};

const timeOf = (d: Date) => d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
const dateOf = (d: Date) =>
  d.toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'long' });

export function Screensaver({ showClock, onWake }: Props) {
  const [now, setNow] = useState(() => new Date());

  useEffect(() => {
    if (!showClock) return;
    // Ten seconds is plenty for a minute-resolution clock, and keeps the
    // wallpaper's compositing the only thing doing real work.
    const tick = setInterval(() => setNow(new Date()), 10_000);
    return () => clearInterval(tick);
  }, [showClock]);

  return createPortal(
    <div className="screensaver" role="presentation" onClick={onWake}>
      {showClock && (
        <div className="screensaver__clock">
          <p className="screensaver__time">{timeOf(now)}</p>
          <p className="screensaver__date">{dateOf(now)}</p>
        </div>
      )}
      <p className="screensaver__hint">Move the mouse or press a key</p>
    </div>,
    document.body,
  );
}
