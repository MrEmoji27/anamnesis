// ─────────────────────────────────────────────────────────────────────────────
// v0.7.0 — production-grade streak flame.
//
// Three stacked SVG paths (outer flame, inner core, rising spark) with
// independent flicker/sway/spark keyframes (styles.css) and slightly
// randomized timing per mount so the loop never reads as a loop. Zero
// dependencies, themable via CSS variables, and prefers-reduced-motion
// freezes it in one line of CSS.
// ─────────────────────────────────────────────────────────────────────────────

import { useMemo } from 'react';

type Props = { size?: number };

export function StreakFlame({ size = 26 }: Props) {
  // Randomize once per mount: durations ±15%, independent phase offsets.
  const timing = useMemo(() => {
    const r = (base: number) => base * (0.85 + Math.random() * 0.3);
    return {
      sway:    { duration: `${r(1.9).toFixed(2)}s`, delay: `-${(Math.random() * 2).toFixed(2)}s` },
      flicker: { duration: `${r(1.15).toFixed(2)}s`, delay: `-${(Math.random() * 1.2).toFixed(2)}s` },
      spark:   { duration: `${r(2.4).toFixed(2)}s`, delay: `-${(Math.random() * 2.4).toFixed(2)}s` },
    };
  }, []);

  return (
    <svg
      className="streak-flame2"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
    >
      {/* outer flame, slow sway from the base */}
      <path
        className="streak-flame2__outer"
        style={{ animationDuration: timing.sway.duration, animationDelay: timing.sway.delay }}
        d="M12 22c4.2 0 7-2.7 7-6.6 0-2.8-1.5-4.9-3-6.6-1.4-1.6-2.6-3-2.8-5.2-.05-.55-.65-.85-1.05-.48C9.9 5.1 9.6 7.4 9.9 9.1c-.9-.5-1.6-1.4-1.9-2.5-.13-.5-.75-.66-1.05-.25C5.8 8 5 10.4 5 12.7 5 18 8 22 12 22Z"
      />
      {/* inner core, faster flicker */}
      <path
        className="streak-flame2__inner"
        style={{ animationDuration: timing.flicker.duration, animationDelay: timing.flicker.delay }}
        d="M12 21c2.2 0 3.7-1.5 3.7-3.7 0-1.6-.9-2.7-1.8-3.8-.7-.9-1.3-1.7-1.5-2.8-.07-.4-.5-.6-.78-.3-1 1.1-1.3 2.4-1.2 3.4-.5-.3-.9-.8-1.1-1.3-.15-.4-.65-.5-.85-.1-.5 1-0.77 2-.77 3 0 3.3 1.7 5.6 4.3 5.6Z"
      />
      {/* spark, rises and fades */}
      <circle
        className="streak-flame2__spark"
        style={{ animationDuration: timing.spark.duration, animationDelay: timing.spark.delay }}
        cx="14.5"
        cy="7"
        r="0.9"
      />
    </svg>
  );
}
