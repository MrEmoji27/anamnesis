import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

/* ── Boot splash ─────────────────────────────────────────────────────────────
 *
 * The app opens a database, migrates it, loads fonts and resolves a wallpaper
 * before it can paint anything meaningful. That gap used to be a bare loading
 * screen; this fills it with the diary opening.
 *
 * Portalled to <body> rather than rendered inside the shell, for the same
 * reason the wallpaper is: App returns early while loading, and again for the
 * lock screen, so anything living in the normal tree would not be up during
 * exactly the moment this exists for.
 *
 * Two rules it has to obey:
 *   - never *delay* a ready app by more than the animation already running;
 *   - never flash. A splash that appears for 80ms is worse than none, so it
 *     holds for a minimum beat even if boot was instant.
 */

const MIN_VISIBLE_MS = 1100;
/** First launch earns a longer beat — there is nothing else to look at yet. */
const MIN_VISIBLE_FIRST_RUN_MS = 2000;
/** Must match the .boot-splash--leaving transition in styles.css. */
const EXIT_MS = 520;

type Props = {
  /** The app is still booting. */
  loading: boolean;
  /** Nothing has ever been opened here before. */
  firstRun: boolean;
  /** Called once the exit animation has finished and the splash can unmount. */
  onDone: () => void;
  /** The diary being opened, shown under the wordmark. */
  diaryName?: string;
};

export function BootSplash({ loading, firstRun, onDone, diaryName }: Props) {
  const [leaving, setLeaving] = useState(false);
  const startedAt = useRef(Date.now());
  const doneRef = useRef(onDone);
  doneRef.current = onDone;

  useEffect(() => {
    if (loading) return;
    const minimum = firstRun ? MIN_VISIBLE_FIRST_RUN_MS : MIN_VISIBLE_MS;
    const remaining = Math.max(0, minimum - (Date.now() - startedAt.current));

    const hold = setTimeout(() => setLeaving(true), remaining);
    const finish = setTimeout(() => doneRef.current(), remaining + EXIT_MS);

    // Skippable once the app is actually ready — nobody should have to watch an
    // animation twice. Before that, input is ignored: dismissing early would
    // just reveal a half-loaded shell.
    const skip = () => {
      clearTimeout(hold);
      setLeaving(true);
      setTimeout(() => doneRef.current(), EXIT_MS);
    };
    window.addEventListener('pointerdown', skip, { once: true });
    window.addEventListener('keydown', skip, { once: true });

    return () => {
      clearTimeout(hold);
      clearTimeout(finish);
      window.removeEventListener('pointerdown', skip);
      window.removeEventListener('keydown', skip);
    };
  }, [loading, firstRun]);

  return createPortal(
    <div
      className={`boot-splash ${leaving ? 'boot-splash--leaving' : ''}`}
      role="status"
      aria-live="polite"
      aria-label="Opening your diary"
      data-first-run={firstRun}
    >
      <div className="boot-splash__book" aria-hidden="true">
        <span className="boot-splash__page boot-splash__page--left" />
        <span className="boot-splash__page boot-splash__page--right" />
        <span className="boot-splash__spine" />
      </div>

      <p className="boot-splash__word">Anamnesis</p>
      <span className="boot-splash__rule" aria-hidden="true" />
      <p className="boot-splash__sub">
        {firstRun ? 'Your diary. On your device. Yours alone.' : diaryName || 'Opening your diary'}
      </p>
    </div>,
    document.body,
  );
}
