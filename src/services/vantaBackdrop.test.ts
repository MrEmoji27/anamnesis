/**
 * v0.8.9 — the WebGL backdrops.
 *
 * The rendering belongs to Vanta and is not ours to test. What is ours is the
 * seam either side of it, and both halves of that seam fail *silently* when
 * they are wrong: a colour that does not parse becomes a plausible-looking
 * wrong colour, and an option key Vanta does not recognise is ignored without
 * a word.
 */
import { describe, expect, it, vi } from 'vitest';
import { resetTypingWatch } from './frameLoop';
import {
  BACKDROP_FPS,
  VANTA_EFFECTS,
  cssColorToInt,
  factoryFrom,
  throttleTo,
  vantaOptions,
  type VantaHandle,
  type VantaPalette,
} from './vantaBackdrop';

describe('factoryFrom', () => {
  const effect = () => ({}) as VantaHandle;

  it('finds the effect however the bundler wrapped it', () => {
    expect(factoryFrom(effect)).toBe(effect);
    expect(factoryFrom({ default: effect }), 'Vite 7').toBe(effect);
    expect(factoryFrom({ default: { default: effect } }), 'Vite 8').toBe(effect);
  });

  it('says so when there is none', () => {
    expect(factoryFrom({})).toBeNull();
    expect(factoryFrom({ default: { FOG: effect } })).toBeNull();
    expect(factoryFrom(undefined)).toBeNull();
  });
});

describe('cssColorToInt', () => {
  it('reads the hex a stylesheet is written in', () => {
    expect(cssColorToInt('#3e7d6a')).toBe(0x3e7d6a);
    expect(cssColorToInt('#FFFFFF')).toBe(0xffffff);
    expect(cssColorToInt('#000000')).toBe(0x000000);
  });

  it('reads the rgb() a browser computes', () => {
    // Both shapes turn up: a literal from the stylesheet, and an rgb() once
    // getComputedStyle has resolved a var.
    expect(cssColorToInt('rgb(62, 125, 106)')).toBe(0x3e7d6a);
    expect(cssColorToInt('rgba(62, 125, 106, 0.85)')).toBe(0x3e7d6a);
    expect(cssColorToInt('rgb(62 125 106)')).toBe(0x3e7d6a);
  });

  it('expands three-digit hex the way CSS does', () => {
    // #abc is #aabbcc. Padding with zeroes instead gives a colour that is
    // wrong but entirely believable, which is the worst kind.
    expect(cssColorToInt('#abc')).toBe(0xaabbcc);
    expect(cssColorToInt('#fff')).toBe(0xffffff);
  });

  it('tolerates the whitespace a computed value carries', () => {
    // getComputedStyle().getPropertyValue() returns a leading space for
    // custom properties more often than not.
    expect(cssColorToInt('  #3e7d6a ')).toBe(0x3e7d6a);
  });

  it('returns null rather than guessing', () => {
    for (const bad of ['', '   ', null, undefined, 'transparent', 'var(--accent)',
                       'color-mix(in srgb, red 50%, blue)', '#12345', 'nonsense']) {
      expect(cssColorToInt(bad), JSON.stringify(bad)).toBeNull();
    }
  });

  it('clamps a channel that is out of range instead of overflowing it', () => {
    // An out-of-range channel would carry into the next one and change the hue
    // rather than just the brightness.
    expect(cssColorToInt('rgb(300, 0, 0)')).toBe(0xff0000);
    expect(cssColorToInt('rgb(-20, 0, 0)')).toBe(0x000000);
  });
});

describe('vantaOptions', () => {
  /*
   * A REAL palette -- the default light theme's own tokens.
   *
   * The first version of this used three near-identical greys, which meant the
   * contrast rescue fired on every case and the assertions below were testing
   * the rescue rather than the mapping. A palette that already reads leaves
   * `ensureContrast` as the identity, so these tests say what they mean.
   */
  const palette: VantaPalette = { highlight: 0x3e7d6a, midtone: 0xb9d0bf, base: 0xe8e3d7 };

  it('covers every effect that ships', () => {
    for (const id of VANTA_EFFECTS) {
      expect(Object.keys(vantaOptions(id, palette)).length, id).toBeGreaterThan(4);
    }
  });

  it('turns off every input, because a wallpaper is not an input surface', () => {
    // Vanta enables mouse tracking by default. A background that follows the
    // cursor while somebody is writing is a distraction, and on a diary it is
    // also a background reacting to where they are reading.
    for (const id of VANTA_EFFECTS) {
      const o = vantaOptions(id, palette);
      expect(o.mouseControls, id).toBe(false);
      expect(o.touchControls, id).toBe(false);
      expect(o.gyroControls, id).toBe(false);
    }
  });

  it('uses the theme palette rather than Vanta defaults', () => {
    // Every effect has to consume at least one of the three, or it renders in
    // the library's own colours and ignores the theme entirely.
    for (const id of VANTA_EFFECTS) {
      const values = Object.values(vantaOptions(id, palette));
      const used = [palette.highlight, palette.midtone, palette.base]
        .filter(c => values.includes(c));
      expect(used.length, `${id} uses none of the theme colours`).toBeGreaterThan(0);
    }
  });

  it('names the colour keys the effect actually reads', () => {
    /*
     * Vanta ignores a key it does not know, without a word, so getting a name
     * wrong is a backdrop rendering in the library's own palette while looking
     * for all the world like it was configured. Fog wants
     * highlight/midtone/lowlight; there is no generic `color`.
     */
    expect(vantaOptions('fog', palette)).toMatchObject({
      highlightColor: palette.highlight,
      midtoneColor: palette.midtone,
      lowlightColor: palette.base,
    });
  });
});

describe('throttleTo', () => {
  /*
   * The rate, the pacing, the wake-ups and the quiet-while-typing gate all
   * belong to `createFrameLoop` now and are tested in frameLoop.test.ts. What
   * is left here is the part specific to Vanta: taking its self-driven render
   * loop away from it without leaking one, and putting it back on teardown.
   */
  function harness() {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
    let rendered = 0;
    let destroyed = 0;
    const cancelled: number[] = [];

    const original = function (this: VantaHandle) { rendered++; handle.req = 7; };
    const handle: VantaHandle = {
      req: 0,
      animationLoop: original,
      destroy() { destroyed++; },
    };

    const g = globalThis as Record<string, unknown>;
    const saved = { raf: g.requestAnimationFrame, cancel: g.cancelAnimationFrame, doc: g.document };
    // No rAF at all, which is a real environment (a document that has not
    // painted yet) and makes the loop fall back to running on its timer.
    delete g.requestAnimationFrame;
    g.cancelAnimationFrame = (id: number) => { cancelled.push(id); };

    throttleTo(handle, 48);

    return {
      handle, original,
      renders: () => rendered,
      destroys: () => destroyed,
      cancelled: () => cancelled,
      run(ms: number) { vi.advanceTimersByTime(ms); },
      restore() {
        vi.useRealTimers();
        for (const [k, v] of Object.entries({ requestAnimationFrame: saved.raf, cancelAnimationFrame: saved.cancel, document: saved.doc })) {
          if (v === undefined) delete g[k]; else g[k] = v;
        }
        resetTypingWatch();
      },
    };
  }

  it('takes the render loop away from Vanta', () => {
    /*
     * Vanta re-arms its own rAF after every render and has no rate, so left
     * driving itself it repaints a full-viewport shader at the display rate --
     * measured 138.6/sec. Replacing `animationLoop` with a stub that only
     * cancels kills the self-driven chain; the shared loop calls the real
     * render instead.
     */
    const h = harness();
    expect(h.handle.animationLoop, 'Vanta still owns its own loop').not.toBe(h.original);

    // Whatever rAF was already in flight now lands on the stub, which must not
    // render and must not re-arm.
    const before = h.renders();
    h.handle.animationLoop!();
    expect(h.renders(), 'the stub rendered').toBe(before);
    expect(h.handle.req).toBe(0);
    h.restore();
  });

  it('drives the real render on its own clock', () => {
    const h = harness();
    h.run(1000);
    expect(h.renders()).toBeGreaterThan(20);
    expect(h.renders()).toBeLessThan(80);
    h.restore();
  });

  it('cancels the frame callback each render arms', () => {
    // The real render sets `req` on its way out. Left alone that reinstates
    // exactly the wake-up rate this exists to remove.
    const h = harness();
    h.run(200);
    expect(h.renders()).toBeGreaterThan(0);
    expect(h.cancelled(), 'the rAF the render armed was left running').toContain(7);
    expect(h.handle.req).toBe(0);
    h.restore();
  });

  it('stops rendering once destroyed, and calls through', () => {
    /*
     * The leak this design invites. Vanta's own `destroy` cancels `this.req`,
     * which is now always 0, so nothing in its teardown knows about the timer.
     * Without wrapping `destroy` the effect is torn down and its loop keeps
     * waking forever holding a dead handle.
     */
    const h = harness();
    h.run(200);
    const before = h.renders();
    expect(before).toBeGreaterThan(0);
    h.handle.destroy!();
    h.run(3000);
    expect(h.renders(), 'kept rendering after destroy').toBe(before);
    expect(h.destroys(), 'the real destroy was not called through').toBe(1);
    h.restore();
  });

  it('leaves a handle it does not recognise alone', () => {
    // If Vanta stops exposing animationLoop this has to do nothing, not throw:
    // an uncapped backdrop is a bad backdrop, a crashed one is a broken app.
    expect(() => throttleTo(null, 48)).not.toThrow();
    expect(() => throttleTo({}, 48)).not.toThrow();
    expect(() => throttleTo({ animationLoop: undefined }, 48)).not.toThrow();
    const kept = () => {};
    const handle: VantaHandle = { animationLoop: kept };
    throttleTo(handle, 0);
    expect(handle.animationLoop, 'a nonsense fps must not touch the loop').toBe(kept);
  });

  it('ships a rate a wallpaper can justify', () => {
    // The point of the cap is that it is BELOW the refresh rate of the screens
    // this runs on. If it ever creeps past 120 the throttle means nothing.
    expect(BACKDROP_FPS).toBeGreaterThan(0);
    expect(BACKDROP_FPS).toBeLessThanOrEqual(60);
  });
});
