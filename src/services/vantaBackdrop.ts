/**
 * v0.8.9 — the WebGL backdrops, from Vanta.
 *
 * The only third-party rendering in the app, and the only wallpaper that puts
 * a GPU context on screen. Everything else here is a CSS gradient the
 * compositor moves, an SVG, or characters in a `<pre>`.
 *
 * ## What it costs, measured rather than guessed
 *
 * Statically imported, `three` lands in the main chunk and takes it from
 * 1,114 KB to 1,855 KB — a 66% increase paid on every launch whether or not
 * anyone ever picks one of these. Behind a dynamic import it is 734 KB in a
 * chunk of its own and the main bundle grows by 4.4 KB. That is the entire
 * reason the loaders below are `import()` calls and not top-level imports, and
 * it is worth not undoing.
 *
 * ## Failing quietly is the requirement
 *
 * WebGL can be unavailable — a machine with no GPU acceleration, a driver
 * blocklist, a WebView2 running software rendering. None of that should break
 * a diary. Every path here returns null instead of throwing, and the caller
 * treats null as "no wallpaper", which is what the app already does for a
 * clip it cannot decode.
 */

import { createFrameLoop } from './frameLoop';

/**
 * The one effect worth having in a diary.
 *
 * Four shipped at first -- fog, waves, clouds and halo. Waves and clouds put a
 * horizon across the window, halo renders its own rainbow ramp and ignores the
 * theme entirely, and all three read as a picture rather than as paper. Fog is
 * the only one of the four that behaves like a background: a soft wash with no
 * centre of interest and nothing in it competing with a sentence.
 *
 * Kept as a union of one rather than collapsed away, because the layer that
 * mounts it is written against an id and the shape of that is worth keeping.
 */
export type VantaEffectId = 'fog';

export const VANTA_EFFECTS: VantaEffectId[] = ['fog'];

/**
 * One dynamic import per effect, and they must stay literal.
 *
 * A computed specifier — `import('vanta/dist/vanta.' + id + '.min')` — reads
 * better and defeats the bundler: it cannot see which files are reachable, so
 * it either bundles every effect or none. Spelling them out is what keeps the
 * unused ones out of the build.
 */
const LOADERS: Record<VantaEffectId, () => Promise<unknown>> = {
  fog: () => import('vanta/dist/vanta.fog.min'),
};

/**
 * What Vanta hands back.
 *
 * `destroy` is the part we call. `animationLoop` and `req` are internals, and
 * reached into deliberately by `throttleTo` below -- see the note there for why
 * there is no option for it.
 */
export type VantaHandle = {
  destroy?: () => void;
  setOptions?: (o: unknown) => void;
  /** Vanta's own render step. Replaced by `throttleTo`; see the note there. */
  animationLoop?: () => void;
  /** The rAF id Vanta re-arms after each render, and that `destroy` cancels. */
  req?: number;
};

/**
 * Repaints per second.
 *
 * A drifting haze does not need one per display frame, and uncapped it took
 * 144 of them. 48 is a third of that, divides 144 exactly so the cadence is
 * even, and matches the rate the ASCII loop settled on -- so the two Animated
 * families move together rather than one visibly stepping beside the other.
 */
export const BACKDROP_FPS = 48;

/**
 * Hold the backdrop to a frame rate.
 *
 * Vanta renders on a bare `requestAnimationFrame` with no cap, so on a 144Hz
 * screen it repainted a full-viewport fragment shader 144 times a second,
 * forever, behind a text editor. Nothing showed up as a long task because none
 * of it is main-thread work -- it is pure GPU, which is why it reads as heat
 * and a throttling laptop rather than as jank.
 *
 * There is no option for this, so the instance method is wrapped. Two details
 * make that safe rather than reckless:
 *
 * - Vanta's clock is elapsed-time based (`t += dt / 16.667`), so dropping
 *   renders slows the REPAINT and not the animation. The fog drifts at exactly
 *   the same speed, in fewer steps.
 * - The skip path has to reschedule through `handle.req`, because that is the
 *   id `destroy` cancels. Returning without it stops the effect dead; setting
 *   some other field leaks a live rAF chain past teardown.
 *
 * If Vanta ever stops exposing `animationLoop`, this does nothing and the
 * backdrop simply runs uncapped again.
 */
export function throttleTo(handle: VantaHandle | null, fps: number): void {
  const render = handle?.animationLoop;
  if (!handle || typeof render !== 'function' || !(fps > 0)) return;

  /*
   * Vanta arms a fresh `requestAnimationFrame` at the end of every render and
   * has no rate of its own, so left alone it repaints a full-viewport shader at
   * the display rate -- 144 times a second, forever, behind a text editor.
   * Measured 138.6 renders/sec before this existed.
   *
   * Rather than intercept its loop and skip frames, the loop is taken away
   * from it: `animationLoop` becomes a stub that only cancels, which kills the
   * self-driven chain, and the shared frame loop calls the real one at a rate
   * this app decides. That also means the quiet-while-typing gain applies here
   * for free -- `createFrameLoop` simply does not call back while it is zero.
   *
   * Safe because Vanta's clock is elapsed-time based (`t += dt / 16.667`), so
   * driving it slower slows the REPAINT and not the drift. Its own clamp bounds
   * the hop when it resumes after being held still.
   */
  const dropPendingFrame = () => {
    if (handle.req && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(handle.req);
    }
    handle.req = 0;
  };

  handle.animationLoop = dropPendingFrame;

  const loop = createFrameLoop({
    fps,
    onFrame: () => {
      render.call(handle);
      dropPendingFrame();          // the render just armed another one
    },
  });
  loop.start();

  /*
   * Teardown has to know about the loop. Vanta's own `destroy` cancels
   * `this.req`, which is now always 0 -- so without this the effect is torn
   * down and its timer keeps waking forever holding a dead handle.
   */
  const originalDestroy = handle.destroy;
  handle.destroy = function wrappedDestroy() {
    loop.stop();
    if (typeof originalDestroy === 'function') originalDestroy.call(handle);
  };
}

/**
 * A CSS colour as the integer Vanta wants.
 *
 * Vanta takes `0xRRGGBB`, and the app's colours are theme tokens that resolve
 * to whatever the stylesheet said — a hex literal, or an `rgb()` once the
 * browser has computed it. Both shapes turn up, so both are handled, and
 * anything else returns null rather than a plausible-looking wrong colour.
 */
export function cssColorToInt(value: string | null | undefined): number | null {
  if (!value) return null;
  const text = value.trim();

  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(text);
  if (hex) {
    const digits = hex[1].length === 3
      // #abc is #aabbcc, not #0abc00.
      ? hex[1].split('').map(c => c + c).join('')
      : hex[1];
    return parseInt(digits, 16);
  }

  // The sign is allowed so the clamp below can actually do something. Without
  // it a negative channel fails the match instead, which makes half the clamp
  // unreachable and the two disagree about what a malformed colour means.
  const rgb = /^rgba?\(\s*(-?[\d.]+)[\s,]+(-?[\d.]+)[\s,]+(-?[\d.]+)/i.exec(text);
  if (rgb) {
    const [r, g, b] = [rgb[1], rgb[2], rgb[3]].map(n => Math.max(0, Math.min(255, Math.round(Number(n)))));
    if ([r, g, b].some(n => !Number.isFinite(n))) return null;
    return (r << 16) | (g << 8) | b;
  }

  return null;
}

export type VantaPalette = { highlight: number; midtone: number; base: number };

/**
 * Fog's options, built from the theme.
 *
 * This was a switch over four effects, because Vanta names its colours
 * differently in every one and passing a key it does not know is ignored
 * without a word. With one effect left it is just the object.
 */
export function vantaOptions(id: VantaEffectId, palette: VantaPalette): Record<string, unknown> {
  void id;
  return {
    mouseControls: false,     // a wallpaper is not an input surface
    touchControls: false,
    gyroControls: false,
    minHeight: 200,
    minWidth: 200,
    /*
     * `scale` DIVIDES the pixel ratio -- Vanta does
     * `setPixelRatio(devicePixelRatio / scale)` -- so a larger number renders
     * FEWER pixels, which is the opposite of what the name suggests and worth
     * saying out loud before someone "fixes" it downward.
     *
     * 1.6 is a little under half the pixels of 1.0. On a shader whose entire
     * output is a soft blur there is nothing in the image fine enough to lose,
     * and it is the cheapest win available on a full-viewport effect.
     */
    scale: 1.6,
    scaleMobile: 1.6,
    highlightColor: palette.highlight,
    midtoneColor: palette.midtone,
    lowlightColor: palette.base,
    baseColor: palette.base,
    blurFactor: 0.62,
    speed: 0.9,
    zoom: 0.7,
  };
}

/**
 * Start an effect on an element, or return null if it cannot be started.
 *
 * `three` is passed in rather than imported by Vanta itself: it reads
 * `window.THREE` otherwise, and putting a copy of three on the global object
 * of an app that does not otherwise have one is a poor trade for one import.
 */
/**
 * The effect, out of whatever the bundler wrapped it in.
 *
 * Vanta is an old UMD file. Vite 7 handed it over as `default`, Vite 8 as
 * `default.default`, and with only the first one looked for the backdrop
 * silently never started.
 */
export function factoryFrom(mod: unknown): ((options: unknown) => VantaHandle) | null {
  let found = mod;
  for (let depth = 0; depth < 3; depth++) {
    if (typeof found === 'function') return found as (options: unknown) => VantaHandle;
    if (!found || typeof found !== 'object') return null;
    found = (found as { default?: unknown }).default;
  }
  return null;
}

export async function startVanta(
  id: VantaEffectId,
  el: HTMLElement,
  palette: VantaPalette,
): Promise<VantaHandle | null> {
  try {
    const [three, mod] = await Promise.all([import('three'), LOADERS[id]()]);
    const factory = factoryFrom(mod);
    if (!factory) throw new Error('the effect is not where it should be in its module');
    // Vanta paints the numbers it is given. three would convert them for lit
    // scenes first, and the theme's colours came out several shades too dark.
    three.ColorManagement.enabled = false;
    const handle = factory({
      el,
      THREE: three,
      ...vantaOptions(id, palette),
    });
    throttleTo(handle, BACKDROP_FPS);
    return handle ?? null;
  } catch (err) {
    // No GPU, a driver blocklist, software rendering, a chunk that would not
    // load. A diary must not break because a decoration could not start.
    console.warn('[anamnesis/vanta] could not start the', id, 'backdrop', err);
    return null;
  }
}

/** Tear one down without letting a failing teardown escape. */
export function stopVanta(handle: VantaHandle | null): void {
  try {
    handle?.destroy?.();
  } catch (err) {
    console.warn('[anamnesis/vanta] teardown failed', err);
  }
}
