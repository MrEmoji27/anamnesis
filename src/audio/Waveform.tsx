import { useRef } from 'react';

type WaveformProps = {
  active: boolean;
  freqData: Uint8Array | null;
  barCount?: number;
};

function barColor(pct: number): string {
  if (pct > 78) return '#e8f4a2';  // bright yellow-green peak
  if (pct > 54) return '#6fcb9e';  // teal high
  if (pct > 28) return '#4aab8a';  // mid green
  return '#317a64';                 // dark base
}

export function Waveform({ active, freqData, barCount = 32 }: WaveformProps) {
  const prevRef = useRef<number[]>(Array(barCount).fill(0));

  const bars = Array.from({ length: barCount }, (_, i) => {
    const raw = freqData ? (freqData[i] ?? 0) / 255 : 0;
    const prev = prevRef.current[i] ?? 0;
    const val = active
      ? Math.max(raw, prev * 0.72)   // fast rise, slow fall
      : prev * 0.86;                  // decay when idle
    prevRef.current[i] = val;
    return val;
  });

  return (
    <div className="waveform" aria-hidden="true" role="presentation">
      {bars.map((val, i) => {
        const pct = Math.max(4, val * 94);
        return (
          <div
            key={i}
            className="waveform-bar"
            style={{
              height: `${pct}%`,
              background: barColor(pct),
              opacity: active ? 1 : 0.32,
            }}
          />
        );
      })}
    </div>
  );
}
