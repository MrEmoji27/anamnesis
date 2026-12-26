// Canvas-based visualizer modes ported from ytmsccli (Python Textual → Canvas 2D)

export type VizColors = { low: string; mid: string; high: string; bg: string };

export type DrawCtx = {
  ctx: CanvasRenderingContext2D;
  w: number;
  h: number;
  freq: Float32Array<ArrayBuffer>;
  frame: number;
  colors: VizColors;
  showPeaks: boolean;
  peaks: Float32Array<ArrayBuffer>;
  peakAge: Float32Array<ArrayBuffer>;
};

const PEAK_HOLD   = 18;
const PEAK_DECAY  = 0.93;

function bandColor(norm: number, colors: VizColors): string {
  if (norm > 0.6) return colors.high;
  if (norm > 0.3) return colors.mid;
  return colors.low;
}

// Safe alpha: only append hex suffix to 6-digit hex colors; otherwise use globalAlpha
function withAlpha(ctx: CanvasRenderingContext2D, color: string, alpha: number, fn: () => void) {
  const prev = ctx.globalAlpha;
  ctx.globalAlpha = prev * Math.max(0, Math.min(1, alpha));
  ctx.fillStyle = color;
  ctx.strokeStyle = color;
  fn();
  ctx.globalAlpha = prev;
}

function updatePeaks(d: DrawCtx): void {
  for (let i = 0; i < d.freq.length; i++) {
    if (d.freq[i] >= d.peaks[i]) {
      d.peaks[i]   = d.freq[i];
      d.peakAge[i] = 0;
    } else {
      d.peakAge[i]++;
      if (d.peakAge[i] > PEAK_HOLD) d.peaks[i] *= PEAK_DECAY;
    }
  }
}

// ── Bars ─────────────────────────────────────────────────────────────────────
export function drawBars(d: DrawCtx) {
  const { ctx, w, h, freq, colors, showPeaks } = d;
  updatePeaks(d);
  ctx.clearRect(0, 0, w, h);
  const n    = freq.length;
  const gap  = Math.max(1, Math.floor(w / n / 6));
  const barW = (w - gap * (n + 1)) / n;

  for (let i = 0; i < n; i++) {
    const val  = freq[i];
    const barH = Math.max(2, val * (h - 4));
    const x    = gap + i * (barW + gap);
    const y    = h - barH;

    ctx.fillStyle = bandColor(val, colors);
    ctx.beginPath();
    ctx.roundRect(x, y, barW, barH, [2, 2, 0, 0]);
    ctx.fill();

    if (showPeaks && d.peaks[i] > 0.05) {
      const py = h - d.peaks[i] * (h - 4) - 2;
      ctx.fillStyle = colors.high;
      ctx.fillRect(x, py, barW, 2);
    }
  }
}

// ── Bricks ────────────────────────────────────────────────────────────────────
export function drawBricks(d: DrawCtx) {
  const { ctx, w, h, freq, colors } = d;
  ctx.clearRect(0, 0, w, h);
  const n       = freq.length;
  const gap     = Math.max(1, Math.floor(w / n / 6));
  const barW    = (w - gap * (n + 1)) / n;
  const brickH  = 4;
  const brickGap = 1;
  const unitH   = brickH + brickGap;
  const maxBricks = Math.floor(h / unitH);

  for (let i = 0; i < n; i++) {
    const val     = freq[i];
    const filled  = Math.round(val * maxBricks);
    const x       = gap + i * (barW + gap);

    for (let b = 0; b < filled; b++) {
      const y    = h - (b + 1) * unitH;
      const norm = b / maxBricks;
      ctx.fillStyle = bandColor(norm, colors);
      ctx.fillRect(x, y, barW, brickH);
    }
  }
}

// ── Columns (smooth interpolated bars) ───────────────────────────────────────
export function drawColumns(d: DrawCtx) {
  const { ctx, w, h, freq, colors } = d;
  ctx.clearRect(0, 0, w, h);
  const n = freq.length;
  if (n < 2) { drawBars(d); return; } // fallback for degenerate band counts

  const pts: [number, number][] = Array.from(freq).map((v, i) => [
    (i / (n - 1)) * w,
    h - Math.max(2, v * (h - 8)),
  ] as [number, number]);

  // Draw filled gradient shape
  ctx.beginPath();
  ctx.moveTo(0, h);
  ctx.lineTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i++) {
    const [px, py] = pts[i - 1];
    const [cx, cy] = pts[i];
    const mx = (px + cx) / 2;
    ctx.bezierCurveTo(mx, py, mx, cy, cx, cy);
  }
  ctx.lineTo(w, h);
  ctx.closePath();

  const grad = ctx.createLinearGradient(0, 0, 0, h);
  grad.addColorStop(0, colors.high);
  grad.addColorStop(0.4, colors.mid);
  grad.addColorStop(1, colors.low);
  ctx.fillStyle = grad;
  ctx.fill();

  // Stroke on top
  ctx.beginPath();
  ctx.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i++) {
    const [px, py] = pts[i - 1];
    const [cx, cy] = pts[i];
    const mx = (px + cx) / 2;
    ctx.bezierCurveTo(mx, py, mx, cy, cx, cy);
  }
  ctx.strokeStyle = colors.high;
  ctx.lineWidth   = 1.5;
  ctx.stroke();
}

// ── Wave ──────────────────────────────────────────────────────────────────────
export function drawWave(d: DrawCtx) {
  const { ctx, w, h, freq, frame, colors } = d;
  ctx.clearRect(0, 0, w, h);

  const midY = h / 2;
  const n    = freq.length;

  ctx.beginPath();
  for (let i = 0; i <= w; i++) {
    let amp = 0;
    for (let b = 0; b < n; b++) {
      const hz   = (b + 1) * 220;
      const t    = (i / w + frame * 0.012) * Math.PI * 2;
      amp += freq[b] * Math.sin(t * (hz / 440) + b * 0.4);
    }
    amp /= n;
    const y = midY + amp * (h * 0.38);
    if (i === 0) ctx.moveTo(i, y);
    else ctx.lineTo(i, y);
  }
  ctx.strokeStyle = colors.mid;
  ctx.lineWidth   = 2;
  ctx.stroke();

  // Second harmonic, inverted
  ctx.beginPath();
  for (let i = 0; i <= w; i++) {
    let amp = 0;
    for (let b = 0; b < n; b++) {
      const t = (i / w + frame * 0.008) * Math.PI * 2;
      amp += freq[b] * Math.sin(t * 2 + b * 0.7);
    }
    amp /= n;
    const y = midY - amp * (h * 0.2);
    if (i === 0) ctx.moveTo(i, y);
    else ctx.lineTo(i, y);
  }
  ctx.strokeStyle = colors.low + '88';
  ctx.lineWidth   = 1;
  ctx.stroke();
}

// ── Scatter ───────────────────────────────────────────────────────────────────
export function drawScatter(d: DrawCtx) {
  const { ctx, w, h, freq, frame, colors } = d;
  ctx.clearRect(0, 0, w, h);

  const n = freq.length;
  for (let i = 0; i < n; i++) {
    const energy = freq[i];
    if (energy < 0.02) continue;
    const dots = Math.floor(energy * 60);
    for (let j = 0; j < dots; j++) {
      // Deterministic pseudo-random from band, frame, dot index
      const seed = ((i * 1000 + j * 37 + frame * 7) * 2654435761) >>> 0;
      const rx = ((seed & 0xffff) / 0xffff) * w;
      const ry = (((seed >> 16) & 0xffff) / 0xffff) * h;
      const r  = 0.8 + energy * 2.5;

      withAlpha(d.ctx, bandColor(energy, colors), energy * 0.85 + 0.15, () => {
        ctx.beginPath();
        ctx.arc(rx, ry, r, 0, Math.PI * 2);
        ctx.fill();
      });
    }
  }
}

// ── Flame ─────────────────────────────────────────────────────────────────────
export function drawFlame(d: DrawCtx) {
  const { ctx, w, h, freq, frame, colors } = d;
  ctx.clearRect(0, 0, w, h);

  const n = freq.length;
  for (let i = 0; i < n; i++) {
    const energy = freq[i];
    if (energy < 0.01) continue;
    const cx      = ((i + 0.5) / n) * w;
    const flameH  = energy * h * 0.9;
    const wobble  = Math.sin(frame * 0.3 + i * 2.1) * (w / n) * 0.3;
    const flameW  = (w / n) * (0.5 + energy * 0.8);

    const grad = ctx.createLinearGradient(cx, h, cx + wobble, h - flameH);
    grad.addColorStop(0, colors.high);
    grad.addColorStop(0.4, colors.mid);
    grad.addColorStop(0.85, colors.low + '80');
    grad.addColorStop(1, colors.low + '00');

    ctx.beginPath();
    ctx.ellipse(cx + wobble * 0.5, h - flameH * 0.5, flameW * 0.5, flameH * 0.5, Math.sin(frame * 0.2 + i) * 0.3, 0, Math.PI * 2);
    ctx.fillStyle = grad;
    ctx.fill();
  }
}

// ── Pulse ─────────────────────────────────────────────────────────────────────
export function drawPulse(d: DrawCtx) {
  const { ctx, w, h, freq, frame, colors } = d;
  ctx.clearRect(0, 0, w, h);

  const cx   = w / 2;
  const cy   = h / 2;
  const maxR = Math.min(w, h) * 0.45;
  const n    = freq.length;

  // Radial petal bars
  for (let i = 0; i < n; i++) {
    const angle  = ((i / n) * Math.PI * 2) + frame * 0.02;
    const energy = freq[i];
    const r1     = maxR * 0.25;
    const r2     = r1 + energy * maxR * 0.75;
    const x1     = cx + Math.cos(angle) * r1;
    const y1     = cy + Math.sin(angle) * r1;
    const x2     = cx + Math.cos(angle) * r2;
    const y2     = cy + Math.sin(angle) * r2;

    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.strokeStyle = bandColor(energy, colors);
    ctx.lineWidth   = Math.max(1.5, (w / n) * 0.6);
    ctx.lineCap     = 'round';
    ctx.stroke();
  }

  // Shock ring
  const avgEnergy = freq.reduce((s, v) => s + v, 0) / n;
  const ringR = (frame * 1.2 % maxR);
  if (ringR < maxR) {
    const alpha = Math.max(0, (1 - ringR / maxR) * avgEnergy);
    withAlpha(d.ctx, colors.high, alpha, () => {
      ctx.beginPath();
      ctx.arc(cx, cy, ringR, 0, Math.PI * 2);
      ctx.lineWidth = 1.5;
      ctx.stroke();
    });
  }
}

// ── None ──────────────────────────────────────────────────────────────────────
export function drawNone(d: DrawCtx) {
  d.ctx.clearRect(0, 0, d.w, d.h);
}

export const VIZ_MODE_FNS = {
  bars: drawBars,
  bricks: drawBricks,
  columns: drawColumns,
  wave: drawWave,
  scatter: drawScatter,
  flame: drawFlame,
  pulse: drawPulse,
  none: drawNone,
} as const;

// Color scheme presets
export const VIZ_COLOR_PRESETS: Record<string, Omit<VizColors, 'bg'>> = {
  theme:  { low: '#317a64', mid: '#6fcb9e', high: '#e8f4a2' },
  green:  { low: '#00ff41', mid: '#90ee90', high: '#ffffff' },
  amber:  { low: '#b45309', mid: '#f59e0b', high: '#fef08a' },
  cyber:  { low: '#0891b2', mid: '#06b6d4', high: '#67e8f9' },
  cotton: { low: '#be185d', mid: '#ec4899', high: '#fbcfe8' },
  mono:   { low: '#444444', mid: '#888888', high: '#dddddd' },
};
