/* ── The visualiser in the app's own colours ──────────────────────────────────
 *
 * The "Theme" colour scheme used to be three fixed greens taken from Parchment,
 * so it looked right on exactly one of the 47 themes and stayed green on the
 * other 46. It reads the live accent now and builds a ramp from it.
 *
 * The ramp is a shade, the accent itself, and a tint, so quiet bands sit darker
 * than the accent and loud ones rise above it. That reads as intensity on both
 * light and dark themes, where a single flat colour does not.
 */

export type Rgb = { r: number; g: number; b: number };

/** Parse whatever getComputedStyle hands back for a colour. Chromium resolves
 *  custom properties to `rgb()` / `rgba()`, and to `color(srgb ...)` when the
 *  value came through color-mix, so both forms are covered. */
export function parseColor(value: string): Rgb | null {
  const v = (value || '').trim();
  if (!v) return null;

  const rgb = v.match(/rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)/i);
  if (rgb) {
    return { r: Number(rgb[1]), g: Number(rgb[2]), b: Number(rgb[3]) };
  }

  // color(srgb 0.19 0.48 0.39 / 1) - components are 0..1.
  const srgb = v.match(/color\(\s*srgb\s+([\d.]+)\s+([\d.]+)\s+([\d.]+)/i);
  if (srgb) {
    return {
      r: Math.round(Number(srgb[1]) * 255),
      g: Math.round(Number(srgb[2]) * 255),
      b: Math.round(Number(srgb[3]) * 255),
    };
  }

  const hex = v.match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/i);
  if (hex) {
    const h = hex[1].length === 3 ? hex[1].split('').map(c => c + c).join('') : hex[1];
    return {
      r: parseInt(h.slice(0, 2), 16),
      g: parseInt(h.slice(2, 4), 16),
      b: parseInt(h.slice(4, 6), 16),
    };
  }
  return null;
}

const clamp255 = (n: number) => Math.max(0, Math.min(255, Math.round(n)));
const css = ({ r, g, b }: Rgb) => `rgb(${clamp255(r)}, ${clamp255(g)}, ${clamp255(b)})`;

/** Mix towards black (amount < 0) or white (amount > 0), by fraction. */
export function shift(color: Rgb, amount: number): Rgb {
  const target = amount >= 0 ? 255 : 0;
  const t = Math.abs(amount);
  return {
    r: color.r + (target - color.r) * t,
    g: color.g + (target - color.g) * t,
    b: color.b + (target - color.b) * t,
  };
}

/** Rough perceived brightness, 0..255. Used to decide which way to build the
 *  ramp so it stays visible against the panel behind it. */
export function luminance({ r, g, b }: Rgb): number {
  return 0.299 * r + 0.587 * g + 0.114 * b;
}

export type Ramp = { low: string; mid: string; high: string };

/**
 * Three steps from one accent colour, for bars drawn on `surface`.
 *
 * The step that matters is `high`: it is the loudest band, and it has to be the
 * one furthest from the surface behind it. Building the ramp purely on the
 * accent's own brightness got this backwards on light themes, where the top
 * step came out pale green on pale paper and the whole visualiser looked
 * switched off. The direction is decided by the surface, not the accent.
 */
export function rampFromAccent(accent: Rgb, surface: Rgb = { r: 232, g: 227, b: 215 }): Ramp {
  const lightSurface = luminance(surface) > 140;
  return lightSurface
    // Dark bars on light paper: quiet is a tint of the accent, loud is a deep
    // version of it.
    ? { low: css(shift(accent, 0.35)), mid: css(accent), high: css(shift(accent, -0.4)) }
    // Light bars on a dark panel, the same idea inverted.
    : { low: css(shift(accent, -0.35)), mid: css(accent), high: css(shift(accent, 0.45)) };
}

/** Fallback: the old fixed greens, so a failure to read the accent still draws
 *  something reasonable rather than nothing. */
export const FALLBACK_RAMP: Ramp = { low: '#317a64', mid: '#6fcb9e', high: '#e8f4a2' };

/** Read the app's current accent and the surface it draws on, and build the
 *  ramp from both. --paper is the opaque base every panel sits over, so it is
 *  the honest answer to "light theme or dark theme". */
export function themeRamp(root: HTMLElement | null = typeof document !== 'undefined' ? document.documentElement : null): Ramp {
  if (!root || typeof getComputedStyle !== 'function') return FALLBACK_RAMP;
  const style = getComputedStyle(root);
  const accent = parseColor(style.getPropertyValue('--accent'));
  if (!accent) return FALLBACK_RAMP;
  const surface = parseColor(style.getPropertyValue('--paper'));
  return surface ? rampFromAccent(accent, surface) : rampFromAccent(accent);
}
