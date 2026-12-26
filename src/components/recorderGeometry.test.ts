/**
 * Where the floating recorder is allowed to be.
 *
 * The clamp is the whole feature, not a detail of it: a window you can drag
 * off the edge, or one that opens off-screen because it remembers a position
 * from a larger monitor, is the bug the modal already had with extra steps.
 * These tests are the part that has to hold.
 */
import { describe, it, expect } from 'vitest';
import {
  clampSize, clampPos, centredPos, windowWidthFor, loadWindowState, serializeWindowState,
  MIN_FRAME_W, MIN_FRAME_H, DEFAULT_FRAME,
} from './recorderGeometry';

const desktop = { w: 1920, h: 1080 };
const laptop = { w: 1280, h: 720 };
const tiny = { w: 640, h: 480 };

describe('clampSize', () => {
  it('leaves a size that already fits alone', () => {
    expect(clampSize({ w: 896, h: 504 }, desktop)).toEqual({ w: 896, h: 504 });
  });

  it('never goes below the minimum, however small the window', () => {
    expect(clampSize({ w: 10, h: 10 }, tiny)).toEqual({ w: MIN_FRAME_W, h: MIN_FRAME_H });
  });

  it('shrinks a size remembered from a bigger screen', () => {
    // The case that matters: opened on a smaller window than it was set
    // on. Nothing else in the app re-checks this.
    const remembered = { w: 1600, h: 900 };
    const out = clampSize(remembered, laptop);
    expect(out.w).toBeLessThan(remembered.w);
    expect(out.h).toBeLessThan(remembered.h);
    expect(out.w).toBeLessThanOrEqual(laptop.w);
    expect(out.h).toBeLessThanOrEqual(laptop.h);
  });

  it('keeps the minimum even when the minimum does not fit', () => {
    // A window smaller than the preview's floor. Better to overflow than to
    // render a zero-sized camera.
    expect(clampSize({ w: 800, h: 600 }, { w: 200, h: 150 }))
      .toEqual({ w: MIN_FRAME_W, h: MIN_FRAME_H });
  });

  it('rounds, so no fractional pixel reaches an inline style', () => {
    expect(clampSize({ w: 640.4, h: 360.6 }, desktop)).toEqual({ w: 640, h: 361 });
  });
});

describe('clampPos', () => {
  const win = { w: 800, h: 600 };

  it('leaves a position that is fully on screen alone', () => {
    expect(clampPos({ x: 100, y: 80 }, win, desktop)).toEqual({ x: 100, y: 80 });
  });

  it('pulls a window back from past the right and bottom edges', () => {
    expect(clampPos({ x: 5000, y: 5000 }, win, desktop))
      .toEqual({ x: desktop.w - win.w, y: desktop.h - win.h });
  });

  it('refuses negative coordinates, so the header is never above the top', () => {
    // The header is the drag handle. Off the top and there is no way to get it
    // back without clearing storage.
    expect(clampPos({ x: -400, y: -400 }, win, desktop)).toEqual({ x: 0, y: 0 });
  });

  it('pins to the top-left when the window is bigger than the viewport', () => {
    // max(0, ...) rather than a negative offset: the header stays reachable.
    expect(clampPos({ x: 50, y: 50 }, { w: 900, h: 800 }, tiny)).toEqual({ x: 0, y: 0 });
  });

  it('brings a position remembered from a larger monitor back into view', () => {
    // Set at x=1500 on a 1920 screen, reopened on a 1280 one.
    const out = clampPos({ x: 1500, y: 900 }, win, laptop);
    expect(out.x + win.w).toBeLessThanOrEqual(laptop.w);
    expect(out.y + win.h).toBeLessThanOrEqual(laptop.h);
  });

  it('rounds', () => {
    expect(clampPos({ x: 10.6, y: 20.2 }, win, desktop)).toEqual({ x: 11, y: 20 });
  });
});

describe('centredPos', () => {
  it('centres a window that fits', () => {
    expect(centredPos({ w: 800, h: 600 }, desktop)).toEqual({ x: 560, y: 240 });
  });

  it('never centres to a negative offset', () => {
    expect(centredPos({ w: 900, h: 800 }, tiny)).toEqual({ x: 0, y: 0 });
  });
});

describe('windowWidthFor', () => {
  it('adds the chrome around the preview', () => {
    expect(windowWidthFor(896, desktop)).toBe(942); // the measured width
  });

  it('has a floor, so a tiny preview does not make an unusable window', () => {
    expect(windowWidthFor(100, desktop)).toBe(480);
  });

  it('never exceeds the viewport', () => {
    expect(windowWidthFor(5000, laptop)).toBe(laptop.w - 48);
  });
});

describe('loadWindowState', () => {
  it('is the default frame, centred, when nothing is stored', () => {
    const out = loadWindowState(null, desktop);
    expect(out.size).toEqual(DEFAULT_FRAME);
    expect(out.pos).toBeNull(); // centred at mount, once the height is known
  });

  it('round-trips what it wrote', () => {
    const raw = serializeWindowState({ w: 700, h: 400 }, { x: 120, y: 60 });
    expect(loadWindowState(raw, desktop)).toEqual({
      size: { w: 700, h: 400 }, pos: { x: 120, y: 60 },
    });
  });

  it('reads a pre-0.8.8 record, which had a size and no position', () => {
    const out = loadWindowState(JSON.stringify({ w: 700, h: 400 }), desktop);
    expect(out.size).toEqual({ w: 700, h: 400 });
    expect(out.pos).toBeNull();
  });

  it('clamps a stored size to the window it is being opened on', () => {
    const raw = serializeWindowState({ w: 1600, h: 900 }, { x: 0, y: 0 });
    expect(loadWindowState(raw, laptop).size.w).toBeLessThanOrEqual(laptop.w);
  });

  it('falls back to the default rather than throwing on anything unusable', () => {
    for (const raw of ['{ not json', '{}', 'null', '[]', JSON.stringify({ w: 'wide', h: null })]) {
      expect(loadWindowState(raw, desktop).size).toEqual(DEFAULT_FRAME);
    }
  });

  it('ignores a position that is not a pair of numbers', () => {
    const raw = JSON.stringify({ w: 700, h: 400, x: 'left', y: 10 });
    expect(loadWindowState(raw, desktop).pos).toBeNull();
  });
});
