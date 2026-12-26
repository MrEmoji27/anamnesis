import React, { useEffect, useRef } from 'react';
import type { VizColorScheme, VizMode } from '../types';
import { VIZ_COLOR_PRESETS, VIZ_MODE_FNS, type DrawCtx } from './visualizerModes';
import { themeRamp } from './themeColors';

type VisualizerProps = {
  active: boolean;
  freqData: Uint8Array | null;
  /** Optional live ref — when provided, the RAF loop reads from this instead of freqData.
   *  Avoids 60fps React re-renders in voice-focus mode. */
  liveRef?: React.RefObject<Uint8Array | null>;
  mode: VizMode;
  colorScheme: VizColorScheme;
  barCount?: number;
  showPeaks?: boolean;
};

const BAND_COUNT = 32;
const MIN_BANDS  = 2;

function buildFreq(raw: Uint8Array | null, n: number, active: boolean, prev: Float32Array<ArrayBuffer>): Float32Array<ArrayBuffer> {
  const out  = new Float32Array(n);
  const bins = raw ? raw.length : 0;
  // Log-spaced, contiguous band edges over [minBin, bins). A linear mapping put
  // every band above the first few onto high frequencies that carry almost no
  // energy (voice/music sits low), leaving the upper bands dormant. Log spacing
  // gives the low end dedicated bands and averages the sparse high end across
  // wider ranges, so every band reacts.
  const minBin = 1; // skip the DC bin
  let loEdge = minBin;
  for (let i = 0; i < n; i++) {
    let rawVal = 0;
    if (raw && bins > minBin) {
      let hiEdge = Math.round(minBin * Math.pow(bins / minBin, (i + 1) / n));
      if (hiEdge <= loEdge) hiEdge = loEdge + 1;
      if (hiEdge > bins)    hiEdge = bins;
      let sum = 0, count = 0;
      for (let b = loEdge; b < hiEdge; b++) { sum += raw[b] ?? 0; count++; }
      rawVal = count ? (sum / count) / 255 : 0;
      // Gentle gain toward the high end to offset natural spectral roll-off.
      rawVal = Math.min(1, rawVal * (1 + (i / n) * 0.8));
      loEdge = hiEdge;
    }
    const p = prev[i] ?? 0;
    out[i] = active
      ? (rawVal > p ? rawVal * 0.6 + p * 0.4 : rawVal * 0.25 + p * 0.75)
      : p * 0.88;
  }
  return out;
}

export function Visualizer({ active, freqData, liveRef, mode, colorScheme, barCount = BAND_COUNT, showPeaks = true }: VisualizerProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const frameRef  = useRef(0);
  const rafRef    = useRef(0);
  const prevFreq  = useRef<Float32Array<ArrayBuffer>>(new Float32Array(BAND_COUNT));
  const peaks     = useRef<Float32Array<ArrayBuffer>>(new Float32Array(BAND_COUNT));
  const peakAge   = useRef<Float32Array<ArrayBuffer>>(new Float32Array(BAND_COUNT));
  const freqRef   = useRef<Uint8Array | null>(null);
  const activeRef = useRef(active);

  freqRef.current  = freqData;
  activeRef.current = active;

  // Resize typed arrays when barCount changes, preserving existing values
  const safeN = Math.max(MIN_BANDS, barCount);
  if (prevFreq.current.length !== safeN) {
    prevFreq.current = new Float32Array(safeN);
    peaks.current    = new Float32Array(safeN);
    peakAge.current  = new Float32Array(safeN);
  }

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const n = Math.max(MIN_BANDS, barCount);
    // 'theme' follows the app's accent; the named schemes are fixed palettes.
    // Read once per effect rather than per frame: the effect re-runs when the
    // theme changes (see the observer below), so a lookup in the draw loop
    // would be 60 wasted getComputedStyle calls a second.
    let colors = {
      ...(colorScheme === 'theme' ? themeRamp() : VIZ_COLOR_PRESETS[colorScheme] ?? VIZ_COLOR_PRESETS.theme),
      bg: 'transparent',
    };

    // Switching theme rewrites --accent on <html>, which no React state here
    // knows about, so the ramp is rebuilt when that attribute changes.
    let themeWatch: MutationObserver | undefined;
    if (colorScheme === 'theme' && typeof MutationObserver === 'function') {
      themeWatch = new MutationObserver(() => {
        colors = { ...themeRamp(), bg: 'transparent' };
      });
      themeWatch.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'style'] });
    }

    const draw = () => {
      rafRef.current = requestAnimationFrame(draw);
      frameRef.current = (frameRef.current + 1) & 0x7fffffff; // prevent float precision loss

      const dpr = window.devicePixelRatio || 1;
      const w   = canvas.clientWidth;
      const h   = canvas.clientHeight;
      if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
        canvas.width  = Math.round(w * dpr);
        canvas.height = Math.round(h * dpr);
        // setTransform resets accumulated scale — never call ctx.scale inside RAF
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      }

      const freq = buildFreq(liveRef ? liveRef.current : freqRef.current, n, activeRef.current, prevFreq.current);
      prevFreq.current = freq;

      const d: DrawCtx = {
        ctx, w, h,
        freq,
        frame: frameRef.current,
        colors,
        showPeaks,
        peaks:   peaks.current,
        peakAge: peakAge.current,
      };

      // Save/restore so no mode leaks lineCap, lineWidth, etc. into the next
      ctx.save();
      VIZ_MODE_FNS[mode]?.(d);
      ctx.restore();
    };

    rafRef.current = requestAnimationFrame(draw);
    return () => {
      cancelAnimationFrame(rafRef.current);
      themeWatch?.disconnect();
    };
  }, [mode, colorScheme, barCount, showPeaks]);

  return (
    <canvas
      ref={canvasRef}
      className="visualizer-canvas"
      aria-hidden="true"
      style={{ width: '100%', height: '64px', display: 'block' }}
    />
  );
}
