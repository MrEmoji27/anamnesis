// ─────────────────────────────────────────────────────────────────────────────
// v0.8.7 — where the floating recorder is allowed to be.
//
// Pure, and separate from the component, because the clamp is the feature
// rather than a detail of it. A window that can be dragged off the edge, or
// that opens off-screen because it remembers a position from a larger monitor,
// is the failure the modal already had with extra steps.
//
// Everything here takes the viewport as an argument rather than reading
// `window`, so it can be tested without one.
// ─────────────────────────────────────────────────────────────────────────────

export type Size = { w: number; h: number };
export type Pos = { x: number; y: number };
/** The area the window has to stay inside — the app's own bounds. */
export type Bounds = { w: number; h: number };

export const MIN_FRAME_W = 320;
export const MIN_FRAME_H = 180;
export const DEFAULT_FRAME: Size = { w: 896, h: 504 };

/** Chrome around the preview: the window's padding and borders. */
const FRAME_CHROME_W = 46;
/** A window narrower than this has no room for its own controls. */
const MIN_WINDOW_W = 480;
/** Kept clear of the viewport edges so the window never sits flush. */
const EDGE_MARGIN_W = 48;
/** Room the preview leaves for the header, title, controls and explainer. */
const CHROME_H = 220;

const clamp = (n: number, lo: number, hi: number) => Math.round(Math.min(Math.max(n, lo), hi));

/**
 * A preview size that fits the window it is being shown in.
 *
 * The minimum wins over the maximum when they conflict: on a viewport smaller
 * than the preview's floor, overflowing is better than rendering a camera with
 * no pixels in it.
 */
export function clampSize(size: Size, bounds: Bounds): Size {
  const maxW = Math.max(MIN_FRAME_W, bounds.w - EDGE_MARGIN_W - FRAME_CHROME_W);
  const maxH = Math.max(MIN_FRAME_H, bounds.h - CHROME_H);
  return {
    w: clamp(size.w, MIN_FRAME_W, maxW),
    h: clamp(size.h, MIN_FRAME_H, maxH),
  };
}

/**
 * A position that keeps the whole window on screen.
 *
 * When the window is larger than the viewport it is pinned to the top-left
 * rather than given a negative offset, because the header is the drag handle:
 * off the top edge there is no way to bring it back without clearing storage.
 */
export function clampPos(pos: Pos, win: Size, bounds: Bounds): Pos {
  return {
    x: clamp(pos.x, 0, Math.max(0, bounds.w - win.w)),
    y: clamp(pos.y, 0, Math.max(0, bounds.h - win.h)),
  };
}

export function centredPos(win: Size, bounds: Bounds): Pos {
  return {
    x: Math.round(Math.max(0, (bounds.w - win.w) / 2)),
    y: Math.round(Math.max(0, (bounds.h - win.h) / 2)),
  };
}

/** The rendered width of the window for a given preview width. */
export function windowWidthFor(frameW: number, bounds: Bounds): number {
  return clamp(frameW + FRAME_CHROME_W, MIN_WINDOW_W, Math.max(MIN_WINDOW_W, bounds.w - EDGE_MARGIN_W));
}

const num = (v: unknown): number | null =>
  typeof v === 'number' && Number.isFinite(v) ? v : null;

/**
 * Read the remembered size and position, clamped to the window being opened on.
 *
 * A null position means "centre me": the window's height is content-driven and
 * is not known until it has rendered, so centring happens at mount rather than
 * being guessed here.
 *
 * Never throws. A record written before positions existed is a size with no
 * position, which is exactly the shape this returns for it.
 */
export function loadWindowState(raw: string | null, bounds: Bounds): { size: Size; pos: Pos | null } {
  const fallback = { size: clampSize(DEFAULT_FRAME, bounds), pos: null };
  if (!raw) return fallback;
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown> | null;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return fallback;
    const w = num(parsed.w);
    const h = num(parsed.h);
    const size = w !== null && h !== null ? clampSize({ w, h }, bounds) : clampSize(DEFAULT_FRAME, bounds);
    const x = num(parsed.x);
    const y = num(parsed.y);
    return { size, pos: x !== null && y !== null ? { x, y } : null };
  } catch {
    return fallback; // private mode, or a value someone else wrote
  }
}

export function serializeWindowState(size: Size, pos: Pos): string {
  return JSON.stringify({ w: size.w, h: size.h, x: pos.x, y: pos.y });
}
