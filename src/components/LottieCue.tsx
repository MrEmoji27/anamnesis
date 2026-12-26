// ─────────────────────────────────────────────────────────────────────────────
// v0.7.4 — LottieCue: a tiny wrapper around lottie-react for the app's small
// motion cues (empty states, lock→unlock, autosave check, streak burst).
//
// Design constraints for this offline, privacy-first diary:
//   • Animations are bundled LOCALLY (src/assets/lottie/*.json) and loaded via
//     import.meta.glob — never fetched from a CDN at runtime.
//   • The player (lottie-web, ~300 kB) is lazy-loaded so it stays out of the
//     main bundle; nothing downloads until a cue actually mounts.
//   • prefers-reduced-motion is respected: we render a single representative
//     frame instead of looping.
//   • Looping cues autoplay; one-shot cues (check/burst/unlock) replay when the
//     `trigger` prop changes, optionally playing a sub-segment.
// ─────────────────────────────────────────────────────────────────────────────

import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import type { LottieRefCurrentProps } from 'lottie-react';

// ─── Feature flag ────────────────────────────────────────────────────────────
// Dormant by default: the cues are wired throughout the app but ship disabled.
// Because this is a build-time literal, the `import('lottie-react')` below is
// dead code when false, so the bundler drops lottie-web (~300 kB) from `dist`.
// Flip to true (and drop real LottieFiles JSON into src/assets/lottie) to enable.
export const LOTTIE_ENABLED = false;

const Lottie = LOTTIE_ENABLED ? lazy(() => import('lottie-react')) : null;

// Eagerly-keyed, lazily-loaded local animation JSON (each its own chunk).
const loaders = import.meta.glob('../assets/lottie/*.json', { import: 'default' }) as
  Record<string, () => Promise<object>>;

export type LottieName = 'pulse' | 'upload' | 'search' | 'book' | 'lock' | 'check' | 'burst';

function usePrefersReducedMotion(): boolean {
  const [reduced, setReduced] = useState(
    () => typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches,
  );
  useEffect(() => {
    if (typeof matchMedia === 'undefined') return;
    const mq = matchMedia('(prefers-reduced-motion: reduce)');
    const on = () => setReduced(mq.matches);
    mq.addEventListener?.('change', on);
    return () => mq.removeEventListener?.('change', on);
  }, []);
  return reduced;
}

interface LottieCueProps {
  name: LottieName;
  size?: number;
  /** Loop forever (ambient empty-state cues). One-shots leave this false. */
  loop?: boolean;
  /** Bump to replay a one-shot cue (e.g. on save / unlock / milestone). */
  trigger?: number;
  /** Play only a sub-segment [startFrame, endFrame] (e.g. lock unlock part). */
  segment?: [number, number];
  /** Frame to hold when reduced-motion is on (defaults to last frame). */
  staticFrame?: number;
  className?: string;
  ariaLabel?: string;
}

export function LottieCue({
  name, size = 64, loop = false, trigger, segment, staticFrame, className, ariaLabel,
}: LottieCueProps) {
  if (!LOTTIE_ENABLED) return null; // dormant, see LOTTIE_ENABLED above
  // eslint-disable-next-line react-hooks/rules-of-hooks
  const reduced = usePrefersReducedMotion();
  // eslint-disable-next-line react-hooks/rules-of-hooks
  const ref = useRef<LottieRefCurrentProps | null>(null);
  // eslint-disable-next-line react-hooks/rules-of-hooks
  const [data, setData] = useState<object | null>(null);

  useEffect(() => {
    let alive = true;
    const entry = Object.entries(loaders).find(([k]) => k.endsWith(`/${name}.json`));
    if (!entry) { console.warn('[LottieCue] unknown animation', name); return; }
    entry[1]().then(json => { if (alive) setData(json); }).catch(() => {});
    return () => { alive = false; };
  }, [name]);

  // One-shot replay when `trigger` changes (ignored under reduced motion).
  useEffect(() => {
    if (trigger === undefined || reduced || !ref.current) return;
    if (segment) ref.current.playSegments(segment, true);
    else { ref.current.goToAndStop(0, true); ref.current.play(); }
  }, [trigger, segment, reduced]);

  const onLoaded = () => {
    const inst = ref.current;
    if (!inst) return;
    if (reduced) {
      // Hold a representative frame, no motion.
      const total = inst.getDuration?.(true) ?? 0;
      inst.goToAndStop(staticFrame ?? Math.max(0, total - 1), true);
    } else if (trigger !== undefined && !loop) {
      // One-shot that hasn't been triggered yet: rest on the first frame.
      inst.goToAndStop(0, true);
    }
  };

  const box = { width: size, height: size, flexShrink: 0 } as React.CSSProperties;
  if (!data || !Lottie) return <div className={className} style={box} aria-hidden />;
  const LottiePlayer = Lottie;

  return (
    <div className={className} style={box} role="img" aria-label={ariaLabel}>
      <Suspense fallback={<div style={box} aria-hidden />}>
        <LottiePlayer
          lottieRef={ref}
          animationData={data}
          loop={loop && !reduced}
          autoplay={!reduced && (trigger === undefined)}
          onDOMLoaded={onLoaded}
          style={{ width: '100%', height: '100%' }}
          rendererSettings={{ preserveAspectRatio: 'xMidYMid meet' }}
        />
      </Suspense>
    </div>
  );
}
