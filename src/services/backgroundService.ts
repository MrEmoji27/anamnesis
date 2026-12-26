import type { ShapeId } from './asciiArt';
import type { VantaEffectId } from './vantaBackdrop';
import type { BackgroundRecord } from './mediaStorage';
import type { Settings } from './settingsService';

/* ══ v0.8.0 — background layer (model + upload) ══════════════════════
 *
 * This module is the *what*: presets, the tagged id in `settings.background`,
 * settings → CSS vars, and turning a picked file into a `BackgroundRecord`.
 * The *how* — object URLs, the <video> element, the slideshow crossfade — is
 * backgroundLayers.ts.
 *
 * A still wallpaper is painted by CSS alone (`body::before` for the image,
 * `body::after` for the dim scrim). Vars instead of a React component means the
 * wallpaper is also up behind the lock screen, the loading state and the crash
 * boundary — none of which render the normal shell.
 *
 * Layer order (see the SURFACE TRANSPARENCY note in styles.css):
 *   --paper (opaque base, what exports read)
 *     └── body::before / .app-bg-video / .app-bg-slide   (z-index: -2)
 *          └── body::after            dim scrim          (z-index: -1)
 *               └── .shell            panels at --alpha-* (in flow)
 */

export type BgFit = 'cover' | 'contain' | 'tile';
export type BgPosition =
  | 'center' | 'top' | 'bottom' | 'left' | 'right'
  | 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right';

/**
 * v0.8.8 - how fast a flowing pattern travels, in CSS pixels per second.
 *
 * Shipped at a flat 20s per tile, which is not a speed at all: a 26px tile
 * crossed at 1.3 px/s and a 64px tile at 3.2 px/s, so three presets meant to
 * look alike moved at three different rates and the smallest was slower than
 * the 1.8 px/s bug the retune existed to fix.
 *
 * Duration is derived from the tile now, so every flowing preset moves at this
 * speed whatever its tile size, and adding one cannot get it wrong.
 */
export const FLOW_PX_PER_SECOND = 20;

/**
 * v0.8.8 - the top of the "longest clip" slider, in seconds.
 *
 * Two hours, because a real film is the thing people actually reach for and a
 * 600s ceiling could express "ten minutes" or "no limit" and nothing between.
 * It is the top of a control, not a rule: 0 still means no limit at all.
 */
export const MAX_BG_CLIP_SECONDS_SETTING = 7200;

/** Seconds as something worth reading. A cap of 7200 is two hours, not 7200. */
export function formatClipLimit(seconds: number): string {
  if (seconds <= 0) return 'any length';
  if (seconds < 60) return `${seconds} seconds`;
  const mins = Math.round(seconds / 60);
  if (mins < 60) return `${mins} minute${mins === 1 ? '' : 's'}`;
  const hours = Math.floor(mins / 60);
  const rest = mins % 60;
  const h = `${hours} hour${hours === 1 ? '' : 's'}`;
  return rest ? `${h} ${rest} min` : h;
}

export const MAX_BG_BLUR = 40;
/** Longest edge a *copied* still is downscaled to. A 4K photo is ~8 MB in
 *  IndexedDB and costs a full-window repaint; 2560 covers every realistic
 *  window at a fraction of both. Linked files are never touched. */
export const MAX_BG_EDGE = 2560;
/** Reject before decoding — a 60 MB RAW would blow the heap on `createImageBitmap`. */
export const MAX_BG_UPLOAD_BYTES = 25 * 1024 * 1024;
/** A *copied* clip is held in IndexedDB, so it needs a ceiling. A linked clip
 *  streams off disk and has none. */
export const MAX_BG_VIDEO_BYTES = 40 * 1024 * 1024;
/**
 * What the length ceiling was, before 0.8.8 made it opt-in.
 *
 * Nothing enforces it now — DEFAULT_BG_CAPS.clipSeconds ships at 0 — but it is
 * still the sensible number to suggest if a length limit ever wants a
 * non-zero default again, and the tests use it as "a clip that used to be
 * too long".
 */
export const MAX_BG_VIDEO_SECONDS = 120;

/**
 * v0.8.8 - the copy limits, as values rather than constants.
 *
 * A limit exists because a wallpaper is held in IndexedDB and decoded for as
 * long as the app is open, not because anything breaks — so it is a default,
 * and the user can move it. `0` means no limit; it is never a limit of zero.
 *
 * A linked file is never copied anywhere, so its size is not policed at all;
 * that is expressed by passing `bytes: 0`, not by a cap.
 */
export type BgCaps = {
  /** Megabytes for a copied still. 0 = no limit. */
  imageMB: number;
  /** Megabytes for a copied clip. 0 = no limit. */
  clipMB: number;
  /** Seconds for any clip, copied or linked. 0 = no limit. */
  clipSeconds: number;
};

const MB = 1024 * 1024;

/**
 * The shipped limits, expressed as caps.
 *
 * The two size caps are derived from the constants above, so they cannot drift
 * away from the numbers the app used to enforce.
 *
 * v0.8.8 - clipSeconds ships at 0, meaning no limit. A wallpaper clip has
 * always played to its end and then looped; the cap only ever decided which
 * clips you could add, and refusing a film someone deliberately chose is not
 * the app's call to make. A length limit is now something you opt into.
 */
export const DEFAULT_BG_CAPS: BgCaps = {
  imageMB: MAX_BG_UPLOAD_BYTES / MB,
  clipMB: MAX_BG_VIDEO_BYTES / MB,
  clipSeconds: 0,
};

/** Settings -> caps. A value that is not a finite number falls back to the
 *  shipped cap rather than to 0, because 0 silently means "no limit". */
export function capsFrom(
  s: Pick<Settings, 'bgMaxImageMB' | 'bgMaxClipMB' | 'bgMaxClipSeconds'>,
): BgCaps {
  const pick = (v: number, fallback: number) =>
    typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : fallback;
  return {
    imageMB: pick(s.bgMaxImageMB, DEFAULT_BG_CAPS.imageMB),
    clipMB: pick(s.bgMaxClipMB, DEFAULT_BG_CAPS.clipMB),
    clipSeconds: pick(s.bgMaxClipSeconds, DEFAULT_BG_CAPS.clipSeconds),
  };
}

/**
 * v0.8.8 - mkv joins the list. Support genuinely differs by platform, so an
 * extension here means "offer it and find out", not "this will play" —
 * probeVideo is what actually decides, and says so honestly.
 *
 * v0.8.9 - ogv and ogg leave it again, on measurement. Asked directly, the
 * shipped WebView2 (Edge 152) answers:
 *
 *     video/ogg; codecs="theora"   ""          (no)
 *     video/ogg; codecs="vp8"      "probably"
 *     video/x-matroska; codecs="avc1.42E01E"   "probably"
 *
 * Theora is what a .ogv almost always holds, and VP8-in-Ogg is rare enough to
 * be a curiosity. So offering Ogg was a promise the engine could not keep for
 * nearly every real file — the picker would accept it and playback would fail
 * with a message, which is worse than not offering it. mkv earns its place by
 * the same test: a real H.264 Matroska was authored and decoded in the app's
 * own WebView2 at 320x240, readyState 4, no error.
 *
 * "Offer it and find out" is still the rule. It just should not extend to a
 * container we have already found out about.
 */
export const VIDEO_EXTENSIONS = ['mp4', 'webm', 'mov', 'm4v', 'mkv'];
/** v0.8.8 - apng was always understood by hasAnimationMarker; only this list
 *  had forgotten it, which meant the link dialog refused it outright. */
export const IMAGE_EXTENSIONS = ['jpg', 'jpeg', 'png', 'apng', 'webp', 'gif', 'avif', 'bmp'];

/**
 * What the file picker offers when *copying*.
 *
 * v0.8.8 - this used to read 'image/*,video/webm,video/mp4', which offered
 * strictly less than the link dialog beside it: a .mov could be linked but not
 * copied, and the OS chooser expressed that by greying the file out with no
 * explanation. Both doors take the same files now, and a container this build
 * cannot decode fails with a message rather than a silent refusal.
 */
export const BG_ACCEPT = 'image/*,video/*';

export type BackgroundPreset = {
  id: string;
  label: string;
  /** A CSS <image> value. Built from theme vars where possible so a preset
   *  re-tints itself when the theme changes instead of fighting it. */
  image: string;
  /** Presets that are patterns (not photos) carry their own tiling and ignore
   *  the user's fit/position, which are meaningless for them. */
  size?: string;
  repeat?: string;
  /**
   * A still stand-in for the picker, for presets whose `image` is 'none'.
   *
   * Everything in the first three groups previews itself: the swatch paints
   * `image` and that IS the wallpaper. The animated ones have no image -- they
   * are a render loop or a GPU context -- so their swatches came out as empty
   * paper and the whole group looked broken or unimplemented.
   *
   * The shapes do not need this: the picker renders a real frame of the actual
   * shape at swatch size, which is both free and honest. This is for the WebGL
   * backdrop, which cannot have thirty-three GPU contexts in a grid.
   */
  preview?: string;
  /**
   * Animated presets. The named motion drives a transform animation on the
   * wallpaper layer, which the compositor handles on its own; animating the
   * gradient itself would repaint the whole window every frame.
   * Off whenever motion is off, exactly like a clip or a GIF.
   *
   * v0.8.9 added three that are not translation, because the first five that
   * were all read as one idea with five textures:
   *
   * - `spin`   rotation. A conic gradient genuinely turns; nothing in the app
   *            rotated before.
   * - `tunnel` scale outward from the centre, so the picture comes at you.
   *            Only loops for a self-similar image -- see `tunnelRatio`.
   * - `vortex` rotation and scale together, a slow churn.
   */
  motion?: 'drift' | 'breathe' | 'sway' | 'flow' | 'spin' | 'tunnel' | 'vortex';
  /** How far one tile is, for a 'flow' preset. Must match `size`, or the loop
   *  visibly jumps.
   *
   *  v0.8.8 - patterns could never drift: translating a periodic pattern by a
   *  whole period is a no-op. They have to travel exactly one tile, which
   *  loops seamlessly and is still a pure transform. */
  flow?: { x: string; y: string };
  /**
   * The scale factor a `tunnel` preset loops at.
   *
   * A ring field only survives being scaled if it is SELF-SIMILAR at that
   * factor. Rings at evenly spaced radii are not: scaling by k sends r to k*r,
   * and no single k maps every evenly spaced ring onto the next one. Rings at
   * `r0 * k^n` do exactly that -- ring n lands where ring n+1 was -- so the
   * animation can end at `scale(k)` and start again with nothing moving.
   *
   * This is why every naive CSS tunnel built by scaling a
   * `repeating-radial-gradient` visibly jumps once a cycle. `geometricRings`
   * below builds the stops, and the ratio has to be the same number in both
   * places, which is what the tests check.
   */
  tunnelRatio?: number;
  /**
   * A preset that needs real elements rather than a CSS image.
   *
   * `stars` is the night sky: each constellation has to fade on its own, and
   * CSS cannot animate the opacity of a single `background-image` layer, so
   * `backgroundLayers` mounts an SVG for it. Everything else in this file is a
   * gradient moved by a transform, which is why this is the only one.
   */
  layer?: 'stars';
  /**
   * A rendered preset, and which solid it draws.
   *
   * These are the one kind that costs something while it runs: a loop
   * producing a new frame twenty-four times a second, rather than a transform
   * the compositor owns. That is why they live in their own picker group --
   * choosing one should be a visibly different decision from choosing a
   * pattern that slides.
   */
  shape?: ShapeId;
  /**
   * A WebGL backdrop, and which Vanta effect it runs.
   *
   * The heaviest thing the app can put on screen: a GPU context, and 734 KB of
   * three.js loaded on demand. Kept behind a dynamic import so a diary that
   * never picks one pays 4.4 KB for the option.
   */
  backdrop?: VantaEffectId;
  /** Which section of the picker this preset belongs to. */
  group: 'pattern' | 'wash' | 'motion' | 'animated';
};

/**
 * v0.8.1 - role tokens.
 *
 * Presets used to name var(--accent) and var(--ink) directly, which welded the
 * wallpaper to the diary accent: there was no way to have a green diary and a
 * rust-coloured wallpaper. They name roles now.
 *
 * Every default below is exactly the value the presets used before, so with
 * bgAccent null the rendered wallpaper is unchanged. The upgrade is identical
 * by construction rather than by inspection, which matters because Ruled is the
 * default background and a mistake here would change the wallpaper for every
 * existing user at once.
 */
const ROLE_DEFAULTS: Record<string, string> = {
  '--bg-tint': 'var(--accent)',
  '--bg-tint-soft': 'var(--accent-soft)',
  '--bg-line': 'var(--ink)',
  '--bg-shade': 'var(--ink)',
};

/**
 * Hex, rgb()/rgba(), or a bare colour keyword, and nothing else.
 *
 * This value is written into a style property, so a stray paren or semicolon
 * could close that declaration and open another one. Refusing anything
 * unrecognised is cheaper than trying to sanitise it, and the only thing that
 * ever writes here is a colour input.
 */
const SAFE_COLOR = /^(#[0-9a-f]{3,8}|rgba?\([\d\s.,%/]+\)|[a-z]{3,20})$/i;

/** CSS functions a keyword-shaped value must never be mistaken for. */
const COLOR_KEYWORD_DENY = new Set(['url', 'var', 'attr', 'calc', 'image', 'element']);

export function backgroundRoles(bgAccent: string | null | undefined): Record<string, string> {
  const c = (bgAccent || '').trim();
  if (!c || !SAFE_COLOR.test(c) || COLOR_KEYWORD_DENY.has(c.toLowerCase())) {
    return { ...ROLE_DEFAULTS };
  }
  return {
    '--bg-tint': c,
    // Mixing toward the theme's own paper gets the direction right in both
    // light and dark without branching, since a dark theme has dark paper.
    '--bg-tint-soft': `color-mix(in srgb, ${c} 35%, var(--paper-bright))`,
    '--bg-line': c,
    // Shade stays ink on purpose: it plays a depth role, and tinting a
    // vignette's shadow makes it glow rather than shade.
    '--bg-shade': ROLE_DEFAULTS['--bg-shade'],
  };
}

/**
 * v0.8.9 - concentric rings whose radii form a geometric series.
 *
 * `radius(n) = first * ratio^n`, and the ring's thickness is a fraction of its
 * own radius rather than a fixed width. Both of those are required for the
 * field to be self-similar under `scale(ratio)`: the radii have to land on each
 * other AND the strokes have to grow at the same rate, or the loop restarts
 * with everything the wrong weight.
 *
 * Exported because the tunnel presets and the test that checks their seam both
 * need the same numbers from the same place. A ring list written by hand and a
 * ratio written separately is exactly the sort of pair that drifts apart.
 */
export function geometricRings(opts: {
  first: number;
  ratio: number;
  count: number;
  /** Ring thickness as a fraction of its radius. */
  thickness: number;
  /** A CSS colour, usually a `color-mix` on a role token. */
  colour: string;
}): string {
  const stops: string[] = [];
  let edge = 0;
  for (let n = 0; n < opts.count; n++) {
    const r = opts.first * Math.pow(opts.ratio, n);
    const w = r * opts.thickness;
    stops.push(`transparent ${round(edge)}px ${round(r)}px`);
    stops.push(`${opts.colour} ${round(r)}px ${round(r + w)}px`);
    edge = r + w;
  }
  stops.push(`transparent ${round(edge)}px`);
  return `radial-gradient(circle at 50% 50%, ${stops.join(', ')})`;
}

const round = (n: number) => Math.round(n * 100) / 100;

/**
 * v0.8.9 - a conic gradient of evenly spaced rays.
 *
 * Built rather than written out because twenty-four hand-typed degree stops is
 * a transcription error waiting to happen, and because the ray count has to
 * divide 360 exactly or the pattern has a seam where the last ray meets the
 * first -- which a generator can guarantee and a human cannot.
 */
export function conicRays(opts: {
  count: number;
  /** Ray width as a fraction of one sector. */
  duty: number;
  colour: string;
  from?: string;
}): string {
  const sector = 360 / opts.count;
  const width = sector * opts.duty;
  const stops: string[] = [];
  for (let n = 0; n < opts.count; n++) {
    const a = n * sector;
    stops.push(`transparent ${round(a)}deg ${round(a + (sector - width) / 2)}deg`);
    stops.push(`${opts.colour} ${round(a + (sector - width) / 2)}deg ${round(a + (sector + width) / 2)}deg`);
    stops.push(`transparent ${round(a + (sector + width) / 2)}deg ${round(a + sector)}deg`);
  }
  return `conic-gradient(from ${opts.from ?? '0deg'} at 50% 50%, ${stops.join(', ')})`;
}

export const BG_PRESETS: BackgroundPreset[] = [
  {
    id: 'aurora',
    label: 'Aurora',
    group: 'wash',
    image:
      'radial-gradient(120% 80% at 15% 0%, color-mix(in srgb, var(--bg-tint) 45%, transparent) 0%, transparent 60%), ' +
      'radial-gradient(100% 70% at 90% 15%, color-mix(in srgb, var(--bg-tint-soft) 70%, transparent) 0%, transparent 65%), ' +
      'radial-gradient(120% 90% at 50% 110%, color-mix(in srgb, var(--bg-shade) 30%, transparent) 0%, transparent 70%)',
  },
  {
    id: 'mesh',
    label: 'Mesh',
    group: 'wash',
    image:
      'radial-gradient(60% 60% at 20% 25%, color-mix(in srgb, var(--bg-tint) 35%, transparent) 0%, transparent 70%), ' +
      'radial-gradient(55% 55% at 80% 30%, color-mix(in srgb, var(--bg-shade) 22%, transparent) 0%, transparent 70%), ' +
      'radial-gradient(70% 70% at 60% 85%, color-mix(in srgb, var(--bg-tint-soft) 80%, transparent) 0%, transparent 70%)',
  },
  {
    id: 'dusk',
    label: 'Dusk',
    group: 'wash',
    image:
      'linear-gradient(180deg, color-mix(in srgb, var(--bg-shade) 26%, transparent) 0%, transparent 45%, ' +
      'color-mix(in srgb, var(--bg-tint) 24%, transparent) 100%)',
  },
  {
    id: 'vignette',
    label: 'Vignette',
    group: 'wash',
    image:
      'radial-gradient(120% 120% at 50% 45%, transparent 40%, color-mix(in srgb, var(--bg-shade) 34%, transparent) 100%)',
  },
  {
    // The app's original paper ruling, verbatim (28px, 7% vertical / 5%
    // horizontal). It used to be painted unconditionally on <body>; it is a
    // choice now, and it is the default so an upgrade looks unchanged.
    id: 'ruled',
    label: 'Ruled',
    group: 'pattern',
    image:
      'linear-gradient(90deg, color-mix(in srgb, var(--bg-line) 7%, transparent) 1px, transparent 1px), ' +
      'linear-gradient(180deg, color-mix(in srgb, var(--bg-line) 5%, transparent) 1px, transparent 1px)',
    size: '28px 28px',
    repeat: 'repeat',
  },
  {
    id: 'grid',
    label: 'Grid',
    group: 'pattern',
    image:
      'linear-gradient(90deg, color-mix(in srgb, var(--bg-line) 12%, transparent) 1px, transparent 1px), ' +
      'linear-gradient(180deg, color-mix(in srgb, var(--bg-line) 12%, transparent) 1px, transparent 1px)',
    size: '56px 56px',
    repeat: 'repeat',
  },
  {
    id: 'dots',
    label: 'Dots',
    group: 'pattern',
    image:
      'radial-gradient(color-mix(in srgb, var(--bg-line) 20%, transparent) 1.4px, transparent 1.4px)',
    size: '24px 24px',
    repeat: 'repeat',
  },
  {
    id: 'weave',
    label: 'Weave',
    group: 'pattern',
    image:
      'repeating-linear-gradient(45deg, color-mix(in srgb, var(--bg-line) 9%, transparent) 0 2px, transparent 2px 12px)',
    size: 'auto',
    repeat: 'repeat',
  },
  {
    id: 'nebula',
    label: 'Nebula',
    group: 'motion',
    motion: 'drift',
    image:
      'radial-gradient(70% 60% at 25% 30%, color-mix(in srgb, var(--bg-tint) 42%, transparent) 0%, transparent 70%), ' +
      'radial-gradient(60% 70% at 75% 25%, color-mix(in srgb, var(--bg-tint-soft) 85%, transparent) 0%, transparent 70%), ' +
      'radial-gradient(80% 60% at 55% 90%, color-mix(in srgb, var(--bg-shade) 26%, transparent) 0%, transparent 70%)',
  },
  {
    id: 'tide',
    label: 'Tide',
    group: 'motion',
    motion: 'sway',
    image:
      'linear-gradient(115deg, color-mix(in srgb, var(--bg-tint) 30%, transparent) 0%, transparent 38%), ' +
      'linear-gradient(285deg, color-mix(in srgb, var(--bg-shade) 24%, transparent) 0%, transparent 42%), ' +
      'radial-gradient(90% 70% at 50% 100%, color-mix(in srgb, var(--bg-tint-soft) 70%, transparent) 0%, transparent 75%)',
  },
  {
    id: 'ember',
    label: 'Ember',
    group: 'motion',
    motion: 'breathe',
    image:
      'radial-gradient(50% 50% at 50% 60%, color-mix(in srgb, var(--bg-tint) 46%, transparent) 0%, transparent 100%), ' +
      'radial-gradient(80% 80% at 50% 55%, color-mix(in srgb, var(--bg-shade) 20%, transparent) 0%, transparent 80%)',
  },
  {
    id: 'halo',
    label: 'Halo',
    group: 'wash',
    image:
      'radial-gradient(45% 45% at 50% 40%, color-mix(in srgb, var(--bg-tint) 40%, transparent) 0%, transparent 100%)',
  },
  {
    id: 'graph',
    label: 'Graph',
    group: 'pattern',
    image:
      'linear-gradient(90deg, color-mix(in srgb, var(--bg-line) 14%, transparent) 1px, transparent 1px), ' +
      'linear-gradient(180deg, color-mix(in srgb, var(--bg-line) 14%, transparent) 1px, transparent 1px), ' +
      'linear-gradient(90deg, color-mix(in srgb, var(--bg-line) 7%, transparent) 1px, transparent 1px), ' +
      'linear-gradient(180deg, color-mix(in srgb, var(--bg-line) 7%, transparent) 1px, transparent 1px)',
    size: '70px 70px, 70px 70px, 14px 14px, 14px 14px',
    repeat: 'repeat',
  },
  {
    id: 'contour',
    label: 'Contour',
    group: 'pattern',
    image:
      'repeating-radial-gradient(60% 60% at 30% 40%, transparent 0 22px, color-mix(in srgb, var(--bg-line) 11%, transparent) 22px 23px)',
    size: 'auto',
    repeat: 'repeat',
  },
  {
    id: 'pinstripe',
    label: 'Pinstripe',
    group: 'pattern',
    image:
      'repeating-linear-gradient(90deg, color-mix(in srgb, var(--bg-line) 10%, transparent) 0 1px, transparent 1px 8px)',
    size: 'auto',
    repeat: 'repeat',
  },
  {
    id: 'crosshatch',
    label: 'Crosshatch',
    group: 'pattern',
    image:
      'repeating-linear-gradient(45deg, color-mix(in srgb, var(--bg-line) 8%, transparent) 0 1px, transparent 1px 10px), ' +
      'repeating-linear-gradient(-45deg, color-mix(in srgb, var(--bg-line) 8%, transparent) 0 1px, transparent 1px 10px)',
    size: 'auto',
    repeat: 'repeat',
  },
  {
    id: 'dawn',
    label: 'Dawn',
    group: 'wash',
    image:
      'linear-gradient(180deg, color-mix(in srgb, var(--bg-tint) 34%, transparent) 0%, transparent 55%), ' +
      'linear-gradient(0deg, color-mix(in srgb, var(--bg-shade) 28%, transparent) 0%, transparent 45%)',
  },
  {
    id: 'fog',
    label: 'Fog',
    group: 'wash',
    image:
      'radial-gradient(90% 60% at 20% 30%, color-mix(in srgb, var(--bg-tint-soft) 55%, transparent) 0%, transparent 75%), ' +
      'radial-gradient(80% 55% at 80% 40%, color-mix(in srgb, var(--bg-tint-soft) 45%, transparent) 0%, transparent 75%), ' +
      'radial-gradient(100% 60% at 50% 90%, color-mix(in srgb, var(--bg-tint-soft) 40%, transparent) 0%, transparent 80%)',
  },
  {
    id: 'depths',
    label: 'Depths',
    group: 'wash',
    image:
      'linear-gradient(0deg, color-mix(in srgb, var(--bg-shade) 46%, transparent) 0%, transparent 60%), ' +
      'radial-gradient(70% 40% at 50% 100%, color-mix(in srgb, var(--bg-tint) 30%, transparent) 0%, transparent 70%)',
  },
  {
    id: 'current',
    label: 'Current',
    group: 'motion',
    motion: 'drift',
    image:
      'repeating-linear-gradient(115deg, color-mix(in srgb, var(--bg-tint) 18%, transparent) 0 60px, transparent 60px 160px), ' +
      'radial-gradient(90% 70% at 50% 50%, color-mix(in srgb, var(--bg-tint-soft) 45%, transparent) 0%, transparent 80%)',
  },
  {
    // v0.8.8 - the patterns could never move: drift translates, and
    // translating a periodic pattern by a period changes nothing. These are
    // new entries rather than motion added to ruled/grid/dots, because ruled
    // is the shipped default and nobody asked for their wallpaper to start
    // moving.
    id: 'rainfall',
    label: 'Rainfall',
    group: 'motion',
    motion: 'flow',
    flow: { x: '0px', y: '26px' },
    image:
      'radial-gradient(color-mix(in srgb, var(--bg-line) 20%, transparent) 1.4px, transparent 1.4px)',
    size: '26px 26px',
    repeat: 'repeat',
  },
  {
    id: 'gridrun',
    label: 'Grid Drift',
    group: 'motion',
    motion: 'flow',
    flow: { x: '64px', y: '64px' },
    image:
      'linear-gradient(90deg, color-mix(in srgb, var(--bg-line) 12%, transparent) 1px, transparent 1px), ' +
      'linear-gradient(180deg, color-mix(in srgb, var(--bg-line) 12%, transparent) 1px, transparent 1px)',
    size: '64px 64px',
    repeat: 'repeat',
  },
  {
    id: 'ruling',
    label: 'Ruled Drift',
    group: 'motion',
    motion: 'flow',
    flow: { x: '0px', y: '32px' },
    image:
      'linear-gradient(180deg, color-mix(in srgb, var(--bg-line) 6%, transparent) 1px, transparent 1px)',
    size: '32px 32px',
    repeat: 'repeat',
  },

  /* ── v0.8.9 ────────────────────────────────────────────────────────────────
   * The first cut of this block was five presets and one idea: a tiled
   * gradient sliding. Different textures, same motion, and together they read
   * as one wallpaper with five skins. So it went back.
   *
   * What replaced it is three motions the app has never had. Every one is
   * still a pure transform on the wallpaper layer -- the compositor's job, not
   * a repaint -- but none of them is a translation:
   *
   *   spin     the picture turns. Needs an image with angular structure, so
   *            these are the first conic gradients in the app.
   *   tunnel   the picture scales outward, coming at you. Only loops because
   *            `geometricRings` makes a field that is self-similar at the
   *            scale factor; see `tunnelRatio`.
   *   vortex   turn and scale together, a slow churn with no straight lines
   *            in it anywhere.
   *
   * Constellation is the one slide that survived, because a starfield drifting
   * is what a starfield does.
   *
   * Every alpha here is between 7% and 16%. The prototypes were built at
   * 30-55% and were unusable: a wallpaper sits behind an hour of reading, and
   * rays that converge on the middle of the screen put their busiest point
   * exactly where the words are.
   */
  {
    id: 'constellation',
    label: 'Constellation',
    group: 'motion',
    /*
     * v0.8.9, fourth pass, and the only wallpaper that is nothing but its
     * animation.
     *
     * The history is worth keeping because each version failed differently.
     * Three stacked dot grids read as graph paper -- three grids is still a
     * grid. An irregular drifting star field was a real sky but a sliding one.
     * Then it grew its own night: a deep ground so it would look like space on
     * the light themes, which made it a dark slab sitting under a light app,
     * and the figures were joined with strokes, which made them wireframe
     * polygons.
     *
     * What survived all of that is the one part that was ever any good: real
     * constellations lighting up, holding, and fading while the next comes up.
     * So that is all this is now. No ground, no ambient star field, no clouds
     * -- the diary's own paper is the sky, and the figures appear on it in the
     * theme's own colours.
     *
     * `image: 'none'` is deliberate and is why there is no `size` or `repeat`:
     * there is genuinely nothing to paint on the wallpaper layer. Everything
     * this preset does happens in the SVG `backgroundLayers` mounts for it.
     */
    layer: 'stars',
    image: 'none',
    /*
     * The only wallpaper that is nothing but its animation, so it had a blank
     * swatch for the same reason the animated group did -- there is no image to
     * paint. Seven dots in the shape of the Plough, which is the first figure
     * the layer actually draws.
     */
    preview:
      'radial-gradient(1.8px 1.8px at 16% 62%, color-mix(in srgb, var(--bg-line, var(--ink)) 78%, transparent) 0%, transparent 100%)' +
      'radial-gradient(1.8px 1.8px at 27% 40%, color-mix(in srgb, var(--bg-line, var(--ink)) 78%, transparent) 0%, transparent 100%)' +
      'radial-gradient(1.8px 1.8px at 40% 46%, color-mix(in srgb, var(--bg-line, var(--ink)) 78%, transparent) 0%, transparent 100%)' +
      'radial-gradient(1.8px 1.8px at 46% 68%, color-mix(in srgb, var(--bg-line, var(--ink)) 78%, transparent) 0%, transparent 100%)' +
      'radial-gradient(1.8px 1.8px at 62% 76%, color-mix(in srgb, var(--bg-line, var(--ink)) 78%, transparent) 0%, transparent 100%)' +
      'radial-gradient(1.8px 1.8px at 78% 64%, color-mix(in srgb, var(--bg-line, var(--ink)) 78%, transparent) 0%, transparent 100%)' +
      'radial-gradient(1.8px 1.8px at 92% 74%, color-mix(in srgb, var(--bg-line, var(--ink)) 78%, transparent) 0%, transparent 100%)',
  },
  {
    id: 'sonar',
    label: 'Sonar',
    group: 'motion',
    motion: 'tunnel',
    // The ratio the rings were built at, and the scale the animation ends on.
    // These two numbers being the same is the whole seam.
    tunnelRatio: 1.5,
    image: geometricRings({
      first: 7, ratio: 1.5, count: 15, thickness: 0.1,
      colour: 'color-mix(in srgb, var(--bg-tint) 16%, transparent)',
    }),
    repeat: 'no-repeat',
  },
  {
    id: 'vinyl',
    label: 'Vinyl',
    group: 'motion',
    motion: 'spin',
    /*
     * Grooves plus a sheen, and only the sheen shows the rotation.
     *
     * That is not a compromise, it is how a record looks: concentric rings are
     * rotationally symmetric, so spinning them changes nothing on screen. The
     * conic highlight is the part that turns, and the rings are what make it
     * read as a surface catching light rather than a glow drifting in fog.
     *
     * Evenly spaced grooves, from `repeating-radial-gradient` rather than
     * `geometricRings`. The first cut used geometric spacing out of habit from
     * Sonar and it was wrong twice: spin needs no self-similarity at all --
     * only `tunnel` does, because only `tunnel` scales -- and geometric rings
     * crowd at the centre and spread at the rim, which is the opposite of a
     * record. Even grooves are both simpler and more like the thing.
     */
    image:
      'conic-gradient(from 0deg at 50% 50%, ' +
      'transparent 0deg, color-mix(in srgb, var(--bg-tint-soft) 52%, transparent) 22deg, ' +
      'transparent 66deg, transparent 168deg, ' +
      'color-mix(in srgb, var(--bg-tint) 20%, transparent) 196deg, ' +
      'transparent 240deg, transparent 360deg), ' +
      'repeating-radial-gradient(circle at 50% 50%, ' +
      'transparent 0 5px, color-mix(in srgb, var(--bg-line) 15%, transparent) 5px 6px, ' +
      'transparent 6px 11px)',
    repeat: 'no-repeat',
  },
  {
    id: 'aurora-veil',
    // Likewise: the wash group already has a still 'Aurora'.
    label: 'Aurora Veil',
    group: 'motion',
    motion: 'sway',
    /*
     * Replaced Kaleidoscope, which was eighteen conic rays turning: a sunburst,
     * and a fairground one. It was the loudest thing in the app and the least
     * like a diary -- rays converge, so its busiest point was the middle of the
     * screen, which is exactly where the writing is.
     *
     * Curtains instead. Tall narrow ellipses at different widths and offsets,
     * which is what gives the vertical falloff an aurora needs: a
     * `linear-gradient` can only vary along one axis, so banded curtains built
     * that way are uniform top to bottom and read as wallpaper stripes.
     *
     * `sway` is the right motion and was already here -- it translates and
     * rotates a few degrees, which on vertical forms reads as the whole
     * curtain leaning, and on Tide's broad wash reads as a tide. Same
     * animation, completely different subject.
     */
    image:
      'radial-gradient(22% 62% at 18% 34%, color-mix(in srgb, var(--bg-tint) 34%, transparent) 0%, transparent 72%), ' +
      'radial-gradient(14% 54% at 33% 26%, color-mix(in srgb, var(--bg-tint-soft) 52%, transparent) 0%, transparent 70%), ' +
      'radial-gradient(26% 70% at 52% 40%, color-mix(in srgb, var(--bg-tint) 26%, transparent) 0%, transparent 74%), ' +
      'radial-gradient(12% 48% at 68% 22%, color-mix(in srgb, var(--bg-tint-soft) 46%, transparent) 0%, transparent 68%), ' +
      'radial-gradient(20% 66% at 83% 38%, color-mix(in srgb, var(--bg-tint) 30%, transparent) 0%, transparent 72%), ' +
      'radial-gradient(120% 60% at 50% 0%, color-mix(in srgb, var(--bg-shade) 10%, transparent) 0%, transparent 80%)',
  },
  {
    id: 'maelstrom',
    label: 'Maelstrom',
    group: 'motion',
    motion: 'vortex',
    /*
     * Three soft off-centre blobs, orbited rather than swirled.
     *
     * The prototype used an offset conic gradient and it had a visible crease:
     * a conic's start angle is a brightness peak, and a peak along a straight
     * line from the centre of the screen reads as a fold in the picture no
     * matter how carefully the end stops are matched.
     *
     * Blobs on radial gradients have no start angle at all, so rotating them
     * about the centre is seamless by construction, and off-centre placement
     * is what turns a rotation into a churn instead of a spin.
     */
    image:
      'radial-gradient(38% 34% at 30% 36%, color-mix(in srgb, var(--bg-tint) 42%, transparent) 0%, transparent 68%), ' +
      'radial-gradient(32% 38% at 72% 62%, color-mix(in srgb, var(--bg-tint-soft) 62%, transparent) 0%, transparent 66%), ' +
      'radial-gradient(46% 30% at 56% 18%, color-mix(in srgb, var(--bg-shade) 18%, transparent) 0%, transparent 70%), ' +
      'radial-gradient(28% 30% at 20% 74%, color-mix(in srgb, var(--bg-tint) 24%, transparent) 0%, transparent 72%)',
    repeat: 'no-repeat',
  },

  /* ── v0.8.9 - the Animated group ───────────────────────────────────────────
   * A different bargain from everything above. These run a real render loop
   * and draw a rotating solid in text; they cannot be a CSS gradient and they
   * are not free while they run.
   *
   * The maths is in `asciiArt.ts` and none of it needs a library -- the torus
   * is Andy Sloane's donut, the globe and cube are a few lines of trigonometry
   * each. A three.js dependency for this would be twenty-three megabytes
   * unpacked to draw shapes that fit in one small pure module.
   */
  {
    id: 'donut',
    label: 'Donut',
    group: 'animated',
    shape: 'torus',
    // No CSS image at all: the <pre> the loop writes into is the whole
    // wallpaper, exactly as with the constellations.
    image: 'none',
  },
  {
    id: 'globe',
    label: 'Globe',
    group: 'animated',
    shape: 'globe',
    image: 'none',
  },
  {
    id: 'cube',
    label: 'Cube',
    group: 'animated',
    shape: 'cube',
    image: 'none',
  },
  {
    id: 'heartbeat',
    label: 'Heartbeat',
    group: 'animated',
    shape: 'heartbeat',
    image: 'none',
  },

  /* ── v0.8.9 - the WebGL backdrops ──────────────────────────────────────────
   * Vanta, and the only third-party rendering in the app. These are in the
   * Animated group with the ASCII shapes because the group means "genuinely
   * being drawn" rather than "made of text", and both are.
   *
   * They are the one wallpaper kind that can fail to start: no GPU, a driver
   * blocklist, software rendering. `startVanta` returns null on any of that and
   * the layer comes straight back down, which reads as "no wallpaper" rather
   * than as a broken app.
   */
  {
    id: 'vanta-fog',
    // Not "Fog": the wash group has had a static preset by that name since
    // 0.8.1, and two identical labels in one picker is a coin toss.
    label: 'Mist',
    group: 'animated',
    backdrop: 'fog',
    image: 'none',
    /*
     * Three offset blooms in the theme's own colours -- near enough to a still
     * frame of the shader to tell you what you are choosing, and it costs a
     * gradient rather than a WebGL context per swatch.
     */
    preview:
      'radial-gradient(60% 70% at 25% 30%, color-mix(in srgb, var(--accent) 34%, transparent) 0%, transparent 70%), ' +
      'radial-gradient(70% 60% at 75% 65%, color-mix(in srgb, var(--accent-soft) 55%, transparent) 0%, transparent 72%), ' +
      'radial-gradient(90% 90% at 50% 50%, color-mix(in srgb, var(--paper-lift) 80%, transparent) 0%, transparent 100%)',
  },
];

const POSITIONS: Record<BgPosition, string> = {
  'center':       'center center',
  'top':          'center top',
  'bottom':       'center bottom',
  'left':         'left center',
  'right':        'right center',
  'top-left':     'left top',
  'top-right':    'right top',
  'bottom-left':  'left bottom',
  'bottom-right': 'right bottom',
};

/** The vars every code path writes when there is no wallpaper. Kept as one
 *  object so "off" is a single source of truth: a half-cleared layer (image
 *  gone, dim still at 60%) would tint the whole app for no visible reason. */
const OFF: Record<string, string> = {
  '--bg-image': 'none',
  '--bg-size': 'auto',
  '--bg-position': 'center center',
  '--bg-repeat': 'no-repeat',
  '--bg-object-fit': 'cover',
  '--bg-blur': '0px',
  '--bg-dim': '0',
  '--bg-on': '0',
};

const clamp = (n: number, lo: number, hi: number) =>
  Math.min(hi, Math.max(lo, Number.isFinite(n) ? n : lo));

export function findPreset(id: string): BackgroundPreset | null {
  return BG_PRESETS.find(p => p.id === id) ?? null;
}

export type BackgroundTarget =
  | { kind: 'none' }
  | { kind: 'slideshow' }
  | { kind: 'preset' | 'custom'; id: string };

/** `background` is a tagged id: 'none' | 'slideshow' | 'preset:<id>' |
 *  'custom:<record id>'. */
export function parseBackgroundId(value: string | undefined): BackgroundTarget {
  if (!value || value === 'none') return { kind: 'none' };
  if (value === 'slideshow') return { kind: 'slideshow' };
  const sep = value.indexOf(':');
  if (sep < 0) return { kind: 'none' };
  const kind = value.slice(0, sep);
  const id = value.slice(sep + 1);
  if (!id) return { kind: 'none' };
  if (kind === 'preset' || kind === 'custom') return { kind, id };
  return { kind: 'none' };
}

/**
 * The motion an animated preset asks for, or '' for a still one.
 *
 * Driven by an attribute rather than a custom property because an animation
 * name cannot come from a var. Motion being off (or the system asking for
 * less) always wins, exactly as it does for a clip or a GIF.
 */
export function presetMotion(settings: Pick<Settings, 'background' | 'bgMotion'>): string {
  if (!shouldAnimate(settings)) return '';
  const target = parseBackgroundId(settings.background);
  if (target.kind !== 'preset') return '';
  return findPreset(target.id)?.motion ?? '';
}

/** What backgroundLayers resolved the setting to. `slideshow` carries no URL:
 *  its own layers paint it, the same way the <video> element does. */
export type ResolvedLayer =
  | { kind: 'image'; url: string }
  | { kind: 'video'; url: string }
  | { kind: 'slideshow' };

/** Pixels in a CSS length like '26px'. 0 for anything else. */
const pxOf = (v: string) => {
  const m = /^(-?[\d.]+)px$/.exec(v.trim());
  return m ? Math.abs(parseFloat(m[1])) : 0;
};

/**
 * How long one tile takes at FLOW_PX_PER_SECOND, to two decimals.
 *
 * The tile is the longer of the two axes: a pattern scrolling diagonally
 * covers that distance, and timing it off the shorter axis would run it fast.
 */
export function flowSeconds(flow: { x: string; y: string }): number {
  const distance = Math.max(pxOf(flow.x), pxOf(flow.y));
  if (!distance) return 1;
  return Math.round((distance / FLOW_PX_PER_SECOND) * 100) / 100;
}

/**
 * Pure: settings (+ whatever was resolved) → CSS vars.
 * `resolved` is null while a blob is still loading, or if the record was
 * deleted out from under the setting — both render as "no wallpaper" rather
 * than a broken url().
 */
export function backgroundVars(
  settings: Pick<Settings, 'background' | 'bgFit' | 'bgPosition' | 'bgDim' | 'bgBlur' | 'bgAccent'>,
  resolved: ResolvedLayer | null,
): Record<string, string> {
  // Roles ride on every path, including OFF. If they only appeared once a
  // wallpaper resolved, switching from None to a preset would paint one frame
  // with the tokens still unset.
  const roles = backgroundRoles(settings.bgAccent);
  const target = parseBackgroundId(settings.background);
  if (target.kind === 'none') return { ...OFF, ...roles };

  const fit: BgFit = settings.bgFit || 'cover';
  const common = {
    ...roles,
    '--bg-position': POSITIONS[settings.bgPosition as BgPosition] ?? POSITIONS.center,
    // A clip cannot tile, so tile falls back to cover for object-fit.
    '--bg-object-fit': fit === 'contain' ? 'contain' : 'cover',
    '--bg-blur': `${clamp(settings.bgBlur, 0, MAX_BG_BLUR)}px`,
    '--bg-dim': (clamp(settings.bgDim, 0, 100) / 100).toFixed(3),
    '--bg-on': '1',
  };
  const sizing = {
    '--bg-size': fit === 'tile' ? 'auto' : fit,
    '--bg-repeat': fit === 'tile' ? 'repeat' : 'no-repeat',
  };

  if (target.kind === 'slideshow' || target.kind === 'custom') {
    // Both are painted by their own element, so body::before must stay quiet —
    // two layers painting the same wallpaper doubles the compositing cost and
    // flashes the still behind a clip that has not started yet.
    if (!resolved) return { ...OFF };
    if (resolved.kind === 'video') {
      return { ...common, ...sizing, '--bg-image': 'none' };
    }
    if (resolved.kind === 'slideshow') {
      return { ...common, ...sizing, '--bg-image': 'none' };
    }
    return { ...common, ...sizing, '--bg-image': `url("${resolved.url}")` };
  }

  const preset = findPreset(target.id);
  if (!preset) return { ...OFF };
  return {
    ...common,
    '--bg-image': preset.image,
    '--bg-size': preset.size ?? sizing['--bg-size'],
    '--bg-repeat': preset.repeat ?? sizing['--bg-repeat'],
    // Always published, including as 0px for a preset that does not flow.
    // applyBackground only ever *sets* the vars it is given and never removes
    // one, so publishing this conditionally is what would leave the previous
    // preset's tile distance sitting on the root element.
    '--bg-flow-x': preset.flow?.x ?? '0px',
    '--bg-flow-y': preset.flow?.y ?? '0px',
    ...(preset.flow ? { '--bg-anim-dur': `${flowSeconds(preset.flow)}s` } : {}),
    // Always published, for the same reason the flow tile is: applyBackground
    // only sets vars, so a preset that does not tunnel has to say 1 or it
    // inherits the last one's ratio and scales when it should not.
    '--bg-tunnel-to': String(preset.tunnelRatio ?? 1),
  };
}

// ── Motion ──────────────────────────────────────────────────────────────────

const REDUCED_MOTION = '(prefers-reduced-motion: reduce)';

export function prefersReducedMotion(): boolean {
  return typeof matchMedia === 'function' && matchMedia(REDUCED_MOTION).matches;
}

export function reducedMotionQuery(): MediaQueryList | null {
  return typeof matchMedia === 'function' ? matchMedia(REDUCED_MOTION) : null;
}

/**
 * Whether an animated wallpaper should actually animate — a clip looping, a
 * GIF running, the slideshow advancing. The OS setting wins over the app
 * toggle: someone who asked the system for less motion should not have to find
 * a second switch in here.
 */
export function shouldAnimate(settings: Pick<Settings, 'bgMotion'>): boolean {
  return settings.bgMotion !== false && !prefersReducedMotion();
}

// ── Upload / linking ────────────────────────────────────────────────────────

export const isTauriEnv = () =>
  typeof window !== 'undefined' && (window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__ !== undefined;

/** Longest-edge cap, preserving aspect ratio. Returns the input unchanged when
 *  it already fits — no pointless re-encode of a correctly sized image. */
export function scaleToFit(width: number, height: number, maxEdge = MAX_BG_EDGE) {
  const longest = Math.max(width, height);
  if (longest <= maxEdge) return { width, height, scaled: false };
  const ratio = maxEdge / longest;
  return {
    width: Math.max(1, Math.round(width * ratio)),
    height: Math.max(1, Math.round(height * ratio)),
    scaled: true,
  };
}

/**
 * Reject an unusable clip. Pure, so the limits are testable without a decoder.
 *
 * `bytes: 0` means "linked" — the file is not copied anywhere, so its size is
 * not our problem. A duration of 0 or Infinity is *accepted*: WebM written by
 * MediaRecorder routinely omits the duration header, and the app records its
 * own video entries that way.
 */
export function validateClip(bytes: number, seconds: number, caps: BgCaps = DEFAULT_BG_CAPS): string | null {
  if (caps.clipMB > 0 && bytes > caps.clipMB * MB) {
    return `Clip is too large to copy (max ${caps.clipMB} MB). Link to it instead, or raise the limit in Settings.`;
  }
  // The length cap is a default, not a rule. It exists because a long clip
  // loops forever behind everything you do, not because anything breaks, so
  // someone who wants a longer one can have it.
  if (caps.clipSeconds > 0 && Number.isFinite(seconds) && seconds > caps.clipSeconds) {
    return `Clip is too long (${Math.round(seconds)}s). Keep it under ${caps.clipSeconds}s, or raise the limit in Settings.`;
  }
  return null;
}

/** The same, for a copied still. `bytes: 0` means linked, and is never capped. */
export function validateStill(bytes: number, caps: BgCaps = DEFAULT_BG_CAPS): string | null {
  if (caps.imageMB > 0 && bytes > caps.imageMB * MB) {
    return `Image is too large to copy (max ${caps.imageMB} MB). Link to it instead, or raise the limit in Settings.`;
  }
  return null;
}

export function extensionOf(pathOrName: string): string {
  const match = /\.([a-z0-9]+)$/i.exec(pathOrName.trim());
  return match ? match[1].toLowerCase() : '';
}

/** Guess image vs clip from a path, for the linked case where there is no MIME
 *  type to read. */
export function kindFromPath(path: string): 'image' | 'video' | null {
  const ext = extensionOf(path);
  if (VIDEO_EXTENSIONS.includes(ext)) return 'video';
  if (IMAGE_EXTENSIONS.includes(ext)) return 'image';
  return null;
}

/**
 * v0.8.8 - why a clip will not play, said honestly.
 *
 * Container support really does differ by platform: WebView2 plays some
 * Matroska, WKWebView plays H.264 mp4, and WebKitGTK on Linux frequently plays
 * neither. So an mkv wallpaper can work on Windows and paint nothing on Linux,
 * and the old wording ("This build cannot play that clip. Try WebM.") gave a
 * Linux user no way to tell a bad file from a missing decoder.
 *
 * Takes the platform as an argument rather than reading navigator, so it is
 * testable without faking a user agent.
 */
export function undecodableClipMessage(name: string, isLinux: boolean): string {
  const ext = extensionOf(name).toUpperCase();
  const what = ext ? `${ext} clips` : 'that clip';
  return isLinux
    ? `This build cannot play ${what} on Linux. Converting to WebM is the reliable fix — it plays on every platform the app ships to.`
    : `This build cannot play ${what}. Converting to WebM or MP4 will work.`;
}

/** Read at call time: a wallpaper can be picked long after startup. */
const onLinux = () =>
  typeof navigator !== 'undefined' && /Linux|X11/i.test(navigator.userAgent || '');

const ascii = (bytes: Uint8Array, from: number, to: number) =>
  String.fromCharCode(...bytes.subarray(from, to));

/**
 * Is this image file animated? Pure, so it is testable without a DOM.
 *
 * Matters because the still-image path re-encodes through a canvas, which
 * flattens an animation to its first frame without any error — the file would
 * simply stop moving with no explanation.
 *
 *  - GIF: only GIF89a can animate, but treat any GIF as animated; the cost of
 *    being wrong is skipping a re-encode, not a broken wallpaper.
 *  - WebP: an extended (VP8X) file with an `ANIM` chunk.
 *  - PNG: an APNG carries an `acTL` chunk *before* the first `IDAT`.
 */
export function hasAnimationMarker(bytes: Uint8Array, mime: string): boolean {
  const type = (mime || '').toLowerCase();
  if (type === 'image/gif') return bytes.length >= 6 && ascii(bytes, 0, 3) === 'GIF';
  if (type === 'image/apng') return true;
  const head = ascii(bytes, 0, Math.min(bytes.length, 4096));
  if (type === 'image/webp') return head.startsWith('RIFF') && head.includes('ANIM');
  if (type === 'image/png') {
    const actl = head.indexOf('acTL');
    const idat = head.indexOf('IDAT');
    return actl >= 0 && (idat < 0 || actl < idat);
  }
  return false;
}

async function sniffAnimated(file: File): Promise<boolean> {
  try {
    const head = new Uint8Array(await file.slice(0, 4096).arrayBuffer());
    return hasAnimationMarker(head, file.type);
  } catch {
    return false;
  }
}

const newId = () => `bg-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
const baseName = (nameOrPath: string) =>
  (nameOrPath.split(/[\\/]/).pop() ?? nameOrPath).replace(/\.[^.]+$/, '').slice(0, 60) || 'Wallpaper';

/** Downscale + re-encode one frame. WebP first (roughly half the bytes of JPEG
 *  at the same quality, and every target WebView encodes it); JPEG is the
 *  fallback, since `toBlob` silently hands back PNG for a type it cannot
 *  encode. */
async function encodeFrame(source: CanvasImageSource, width: number, height: number): Promise<Blob> {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Could not process the image.');
  ctx.drawImage(source, 0, 0, width, height);
  const webp = await new Promise<Blob | null>(resolve => {
    canvas.toBlob(b => resolve(b), 'image/webp', 0.86);
  });
  const usable = webp && webp.type === 'image/webp'
    ? webp
    : await new Promise<Blob | null>(resolve => {
        canvas.toBlob(b => resolve(b), 'image/jpeg', 0.86);
      });
  if (!usable) throw new Error('Could not process the image.');
  return usable;
}

type VideoMeta = { width: number; height: number; duration: number };

/** Read a clip's dimensions and duration without decoding the whole thing. */
function probeVideo(url: string, name = ''): Promise<VideoMeta> {
  return new Promise((resolve, reject) => {
    const probe = document.createElement('video');
    probe.preload = 'metadata';
    probe.muted = true;
    probe.crossOrigin = 'anonymous';
    const done = (fn: () => void) => { probe.removeAttribute('src'); probe.load(); fn(); };
    const timer = setTimeout(
      () => done(() => reject(new Error('That clip took too long to read.'))),
      10_000,
    );
    probe.onloadedmetadata = () => {
      clearTimeout(timer);
      const meta = {
        width: probe.videoWidth,
        height: probe.videoHeight,
        duration: Number.isFinite(probe.duration) ? probe.duration : 0,
      };
      done(() => resolve(meta));
    };
    probe.onerror = () => {
      clearTimeout(timer);
      done(() => reject(new Error(undecodableClipMessage(name || url, onLinux()))));
    };
    probe.src = url;
  });
}

/**
 * Grab one frame of a clip as a still. Best-effort and never throws: with a
 * poster, "still" mode paints a plain image and no decoder is created at all;
 * without one it falls back to a paused <video>, which still works.
 *
 * A linked file is served over the asset protocol, i.e. a different origin, so
 * the canvas may come back tainted — that is one of the failures being
 * swallowed here.
 */
export function captureVideoPoster(url: string, meta: VideoMeta): Promise<Blob | null> {
  return new Promise(resolve => {
    const el = document.createElement('video');
    el.preload = 'auto';
    el.muted = true;
    el.crossOrigin = 'anonymous';
    let settled = false;
    const finish = (blob: Blob | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      el.removeAttribute('src');
      el.load();
      resolve(blob);
    };
    const timer = setTimeout(() => finish(null), 10_000);
    el.onseeked = async () => {
      try {
        const { width, height } = scaleToFit(meta.width || el.videoWidth, meta.height || el.videoHeight);
        finish(await encodeFrame(el, width, height));
      } catch {
        finish(null); // tainted canvas, or no encoder
      }
    };
    el.onerror = () => finish(null);
    el.onloadeddata = () => {
      // A frame or so in: frame zero of a fade-in is often just black.
      el.currentTime = Math.min(1, (meta.duration || 1) / 2);
    };
    el.src = url;
  });
}

function imageMeta(url: string): Promise<{ width: number; height: number }> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    const timer = setTimeout(() => reject(new Error('That image took too long to read.')), 10_000);
    img.onload = () => { clearTimeout(timer); resolve({ width: img.naturalWidth, height: img.naturalHeight }); };
    img.onerror = () => { clearTimeout(timer); reject(new Error('That file could not be read as an image.')); };
    img.src = url;
  });
}

/** Widen the asset-protocol scope to one file and return a URL the webview can
 *  load. The scope ships empty and is not persisted, so this runs again on
 *  every launch for every linked wallpaper still in use. */
export async function linkedFileUrl(path: string): Promise<string> {
  const { invoke, convertFileSrc } = await import('@tauri-apps/api/core');
  await invoke('allow_background_path', { path });
  return convertFileSrc(path);
}

/**
 * Point at a file the user already has, without copying it. Desktop only —
 * a browser cannot hand out a path, and the dev build has no asset protocol.
 */
export async function pickLinkedBackground(caps: BgCaps = DEFAULT_BG_CAPS): Promise<BackgroundRecord | null> {
  if (!isTauriEnv()) throw new Error('Linking to a file needs the desktop app.');
  const { open } = await import('@tauri-apps/plugin-dialog');
  const picked = await open({
    multiple: false,
    directory: false,
    title: 'Choose a background',
    filters: [{ name: 'Images and clips', extensions: [...IMAGE_EXTENSIONS, ...VIDEO_EXTENSIONS] }],
  });
  if (typeof picked !== 'string' || !picked) return null;

  const kind = kindFromPath(picked);
  if (!kind) throw new Error('That file type is not supported.');
  const url = await linkedFileUrl(picked);

  if (kind === 'video') {
    const meta = await probeVideo(url, picked);
    const tooLong = validateClip(0, meta.duration, caps);
    if (tooLong) throw new Error(tooLong);
    const poster = await captureVideoPoster(url, meta);
    return {
      id: newId(),
      name: baseName(picked),
      addedAt: new Date().toISOString(),
      kind: 'video',
      source: 'linked',
      path: picked,
      width: meta.width,
      height: meta.height,
      animated: true,
      duration: meta.duration,
      ...(poster ? { poster } : {}),
    };
  }

  const { width, height } = await imageMeta(url);
  return {
    id: newId(),
    name: baseName(picked),
    addedAt: new Date().toISOString(),
    kind: 'image',
    source: 'linked',
    path: picked,
    width,
    height,
    // A linked GIF keeps animating on its own; there is nothing to re-encode,
    // so the flag only drives the "Play animation" control.
    animated: extensionOf(picked) === 'gif',
  };
}

/** A copied clip is stored byte-for-byte — there is no practical in-browser
 *  transcode, so the caps are the whole defence. */
async function prepareVideo(file: File, caps: BgCaps): Promise<BackgroundRecord> {
  const early = validateClip(file.size, 0, caps);
  if (early) throw new Error(early);
  const url = URL.createObjectURL(file);
  try {
    const meta = await probeVideo(url, file.name);
    const tooLong = validateClip(file.size, meta.duration, caps);
    if (tooLong) throw new Error(tooLong);
    // Same-origin blob, so this poster almost always succeeds — and with it,
    // "still" mode costs no video decoder at all.
    const poster = await captureVideoPoster(url, meta);
    return {
      id: newId(),
      name: baseName(file.name),
      addedAt: new Date().toISOString(),
      kind: 'video',
      source: 'stored',
      blob: file,
      width: meta.width,
      height: meta.height,
      mime: file.type,
      animated: true,
      duration: meta.duration,
      ...(poster ? { poster } : {}),
    };
  } finally {
    URL.revokeObjectURL(url);
  }
}

/**
 * Copy a picked file into IndexedDB as a `BackgroundRecord`. Three paths: clips
 * are stored as-is, animated images are stored as-is plus a still poster (so
 * motion can be turned off), and ordinary images are downscaled and re-encoded.
 */
export async function prepareBackground(file: File, caps: BgCaps = DEFAULT_BG_CAPS): Promise<BackgroundRecord> {
  if (file.type.startsWith('video/')) return prepareVideo(file, caps);
  if (!file.type.startsWith('image/')) throw new Error('That file is not an image or clip.');
  const tooBig = validateStill(file.size, caps);
  if (tooBig) throw new Error(tooBig);

  const animated = await sniffAnimated(file);
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    // v0.8.8 - reached by the formats the accept string now lets through
    // (HEIC off a phone, a TIFF scan). The file is fine; this build just has
    // no decoder for it, and saying "not an image" would be a lie.
    //
    // Admitting a still by whether it decoded, rather than by whether someone
    // listed its extension, is also what lets HEIC, TIFF and JXL start working
    // on their own as WebViews gain them, with no code change here.
    const ext = extensionOf(file.name).toUpperCase();
    throw new Error(
      `This build cannot read ${ext ? `${ext} images` : 'that image'}. Converting to PNG, JPEG or WebP will work.`,
    );
  }
  try {
    const { width, height, scaled } = scaleToFit(bitmap.width, bitmap.height);

    if (animated) {
      // Keep the original bytes — a canvas round trip would flatten it to the
      // first frame. That frame becomes the poster instead.
      const poster = await encodeFrame(bitmap, width, height);
      return {
        id: newId(),
        name: baseName(file.name),
        addedAt: new Date().toISOString(),
        kind: 'image',
        source: 'stored',
        blob: file,
        width: bitmap.width,
        height: bitmap.height,
        mime: file.type,
        animated: true,
        poster,
      };
    }

    // Re-encode when it is oversized, and also when it is merely heavy: a
    // 1.5 MB+ PNG screenshot is common and re-encodes to a fraction of the size.
    const blob = scaled || file.size > 1_500_000
      ? await encodeFrame(bitmap, width, height)
      : file;

    return {
      id: newId(),
      name: baseName(file.name),
      addedAt: new Date().toISOString(),
      kind: 'image',
      source: 'stored',
      blob,
      width,
      height,
      mime: blob.type || file.type,
      animated: false,
    };
  } finally {
    bitmap.close?.();
  }
}
