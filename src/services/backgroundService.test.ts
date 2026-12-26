/**
 * v0.8.0 — the pure half of the background layer: settings → CSS vars.
 *
 * Node-env on purpose (the storage module is mocked, and nothing here touches
 * the DOM), so it runs without jsdom.
 *
 * What matters here is the *off* path: a wallpaper that fails to resolve must
 * clear every var, not just the image. A stale `--bg-dim` with no image behind
 * it would tint the entire window for no visible reason.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';

vi.mock('./mediaStorage', () => ({
  backgroundStorage: {
    get: vi.fn(async () => null),
    list: vi.fn(async () => []),
    put: vi.fn(async () => undefined),
    delete: vi.fn(async () => undefined),
  },
}));

import {
  BG_ACCEPT,
  BG_PRESETS,
  DEFAULT_BG_CAPS,
  FLOW_PX_PER_SECOND,
  formatClipLimit,
  MAX_BG_CLIP_SECONDS_SETTING,
  flowSeconds,
  IMAGE_EXTENSIONS,
  MAX_BG_EDGE,
  VIDEO_EXTENSIONS,
  backgroundVars,
  findPreset,
  hasAnimationMarker,
  MAX_BG_UPLOAD_BYTES,
  MAX_BG_VIDEO_BYTES,
  MAX_BG_VIDEO_SECONDS,
  parseBackgroundId,
  validateClip,
  validateStill,
  scaleToFit,
  kindFromPath,
  undecodableClipMessage,
  type ResolvedLayer,
  conicRays,
  geometricRings,
} from './backgroundService';
import type { Settings } from './settingsService';

type BgSettings = Pick<Settings, 'background' | 'bgFit' | 'bgPosition' | 'bgDim' | 'bgBlur' | 'bgAccent'>;

const base: BgSettings = {
  background: 'none',
  bgFit: 'cover',
  bgPosition: 'center',
  bgDim: 0,
  bgBlur: 0,
  bgAccent: null,
};

const image = (url: string): ResolvedLayer => ({ url, kind: 'image' });
const clip = (url: string): ResolvedLayer => ({ url, kind: 'video' });

const vars = (patch: Partial<BgSettings>, resolved: ResolvedLayer | null = null) =>
  backgroundVars({ ...base, ...patch }, resolved);

describe('parseBackgroundId', () => {
  it('reads the tagged forms', () => {
    expect(parseBackgroundId('preset:aurora')).toEqual({ kind: 'preset', id: 'aurora' });
    expect(parseBackgroundId('custom:bg-123')).toEqual({ kind: 'custom', id: 'bg-123' });
  });

  it('treats anything unrecognised as no background', () => {
    for (const value of ['none', '', undefined, 'aurora', 'preset:', 'other:x']) {
      expect(parseBackgroundId(value as string | undefined)).toEqual({ kind: 'none' });
    }
  });

  it('keeps colons inside an id', () => {
    expect(parseBackgroundId('custom:a:b')).toEqual({ kind: 'custom', id: 'a:b' });
  });
});

describe('backgroundVars — off paths', () => {
  const isOff = (v: Record<string, string>) => {
    expect(v['--bg-image']).toBe('none');
    expect(v['--bg-on']).toBe('0');
    expect(v['--bg-dim']).toBe('0');
    expect(v['--bg-blur']).toBe('0px');
  };

  it('clears everything when no background is set', () => {
    isOff(vars({ background: 'none', bgDim: 80, bgBlur: 20 }));
  });

  it('clears everything for an unknown preset', () => {
    isOff(vars({ background: 'preset:does-not-exist', bgDim: 80 }));
  });

  it('clears everything when a custom image has not resolved', () => {
    // Blob still loading, or the record was deleted out from under the setting.
    isOff(vars({ background: 'custom:bg-1', bgDim: 80 }, null));
  });
});

describe('backgroundVars — presets', () => {
  it('paints a preset with its own image', () => {
    const v = vars({ background: 'preset:aurora' });
    expect(v['--bg-on']).toBe('1');
    expect(v['--bg-image']).toBe(findPreset('aurora')!.image);
  });

  it('lets a pattern preset keep its own tiling instead of the user fit', () => {
    const dots = findPreset('dots')!;
    expect(dots.size).toBeDefined();
    const v = vars({ background: 'preset:dots', bgFit: 'cover' });
    expect(v['--bg-size']).toBe(dots.size);
    expect(v['--bg-repeat']).toBe(dots.repeat);
  });

  it('ships presets with unique ids and no bundled assets', () => {
    const ids = BG_PRESETS.map(p => p.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const preset of BG_PRESETS) {
      expect(preset.image).not.toContain('url(');
    }
  });
});

describe('the paper ruling is a preset, not a fixture', () => {
  // Regression: <body> used to paint the 28px ruling unconditionally. That made
  // "None" not actually blank, and every other wallpaper had the ruling showing
  // through underneath it as a second grid.
  const css = readFileSync(fileURLToPath(new URL('../styles.css', import.meta.url)), 'utf8');
  // styles.css declares `body` more than once (a reset near the top, the paint
  // rule further down), so check every block rather than the first match.
  const bodyRules = [...css.matchAll(/^body \{[^}]*\}/gm)].map(m => m[0]);

  it('leaves body painting only the opaque base', () => {
    expect(bodyRules.length).toBeGreaterThan(0);
    expect(bodyRules.some(rule => rule.includes('background: var(--paper);'))).toBe(true);
    for (const rule of bodyRules) expect(rule).not.toContain('linear-gradient');
  });

  it('keeps the original ruling available as a preset', () => {
    const ruled = findPreset('ruled')!;
    expect(ruled).toBeTruthy();
    expect(ruled.size).toBe('28px 28px');
    // The exact values body used to paint, so an upgrade is invisible.
    // v0.8.1 named the role rather than the theme variable. --bg-line still
    // defaults to var(--ink), so the rendered ruling is unchanged; the
    // 'defaults every role to the theme value it replaced' test below is what
    // holds that guarantee now.
    expect(ruled.image).toContain('var(--bg-line) 7%');
    expect(ruled.image).toContain('var(--bg-line) 5%');
  });

  it('does not ship two presets with the same explicit tile size', () => {
    // 'auto' means "use the gradient's intrinsic repeat" and multiple
    // repeating gradients can share it because the actual interval lives
    // in the gradient definition itself.
    const sizes = BG_PRESETS.map(p => p.size).filter(s => s && s !== 'auto');
    expect(new Set(sizes).size).toBe(sizes.length);
  });
});

describe('backgroundVars — custom images', () => {
  it('quotes the object URL inside url()', () => {
    const v = vars({ background: 'custom:bg-1' }, image('blob:http://localhost/abc'));
    expect(v['--bg-image']).toBe('url("blob:http://localhost/abc")');
    expect(v['--bg-on']).toBe('1');
  });

  it('maps fit to size + repeat', () => {
    const url = image('blob:x');
    expect(vars({ background: 'custom:b', bgFit: 'cover' }, url)['--bg-size']).toBe('cover');
    expect(vars({ background: 'custom:b', bgFit: 'contain' }, url)['--bg-repeat']).toBe('no-repeat');

    const tiled = vars({ background: 'custom:b', bgFit: 'tile' }, url);
    expect(tiled['--bg-size']).toBe('auto');
    expect(tiled['--bg-repeat']).toBe('repeat');
  });

  it('maps position to a CSS pair and falls back to center', () => {
    const url = image('blob:x');
    expect(vars({ background: 'custom:b', bgPosition: 'top-left' }, url)['--bg-position']).toBe('left top');
    expect(
      vars({ background: 'custom:b', bgPosition: 'nonsense' as never }, url)['--bg-position'],
    ).toBe('center center');
  });

  it('clamps dim and blur', () => {
    const url = image('blob:x');
    expect(vars({ background: 'custom:b', bgDim: 150 }, url)['--bg-dim']).toBe('1.000');
    expect(vars({ background: 'custom:b', bgDim: -20 }, url)['--bg-dim']).toBe('0.000');
    expect(vars({ background: 'custom:b', bgDim: 50 }, url)['--bg-dim']).toBe('0.500');
    expect(vars({ background: 'custom:b', bgBlur: 999 }, url)['--bg-blur']).toBe('40px');
    expect(vars({ background: 'custom:b', bgBlur: NaN as never }, url)['--bg-blur']).toBe('0px');
  });
});

describe('animated wallpapers', () => {
  it('hands a clip to the <video> layer instead of painting it in CSS', () => {
    const v = vars({ background: 'custom:bg-1', bgFit: 'contain', bgDim: 40 }, clip('blob:x'));
    // Both layers painting the same wallpaper would double the GPU cost and
    // show the image behind a video that has not started yet.
    expect(v['--bg-image']).toBe('none');
    expect(v['--bg-on']).toBe('1');
    expect(v['--bg-object-fit']).toBe('contain');
    expect(v['--bg-dim']).toBe('0.400');
  });

  it('falls back to cover for a clip, since a video cannot tile', () => {
    expect(vars({ background: 'custom:b', bgFit: 'tile' }, clip('blob:x'))['--bg-object-fit'])
      .toBe('cover');
  });
});

describe('validateClip', () => {
  const ok = 1024;
  // v0.8.8 - the shipped caps carry no length limit any more, so a test about
  // the length cap has to say what the cap is. This is what it used to be.
  const withLength = { ...DEFAULT_BG_CAPS, clipSeconds: MAX_BG_VIDEO_SECONDS };

  it('accepts a short, small clip', () => {
    expect(validateClip(ok, 8)).toBeNull();
    expect(validateClip(ok, MAX_BG_VIDEO_SECONDS)).toBeNull();
  });

  it('rejects an oversized copy but points at linking instead', () => {
    expect(validateClip(MAX_BG_VIDEO_BYTES + 1, 5)).toMatch(/too large to copy/);
  });

  it('has no size limit for a linked file', () => {
    // bytes: 0 means "linked" — nothing is copied, so the size is not ours to
    // police. A duration cap, where one is set, still applies.
    expect(validateClip(0, 10)).toBeNull();
    expect(validateClip(0, MAX_BG_VIDEO_SECONDS + 1, withLength)).toMatch(/too long/);
  });

  it('rejects a long clip once a length cap is set', () => {
    expect(validateClip(ok, MAX_BG_VIDEO_SECONDS + 1, withLength)).toMatch(/too long/);
  });

  it('lets a film through when no length cap is set, which is the default', () => {
    // The clip plays to its end and then loops; the cap only ever decided
    // which clips could be added at all.
    expect(validateClip(ok, 3 * 60 * 60)).toBeNull();
  });

  it('accepts a clip with no usable duration', () => {
    // WebM from MediaRecorder routinely omits the duration header, and the
    // app records its own video entries that way — refusing those would block
    // using your own recording as a wallpaper. The byte cap still holds.
    expect(validateClip(ok, 0)).toBeNull();
    expect(validateClip(ok, Infinity)).toBeNull();
    expect(validateClip(ok, NaN)).toBeNull();
  });

  it('defaults to the shipped caps when none are given', () => {
    // The size caps are exactly the constants the app always enforced, so an
    // install that never touches the settings is policed as it always was.
    expect(DEFAULT_BG_CAPS.clipMB * 1024 * 1024).toBe(MAX_BG_VIDEO_BYTES);
    expect(DEFAULT_BG_CAPS.imageMB * 1024 * 1024).toBe(MAX_BG_UPLOAD_BYTES);
    // Length is the exception: it ships off.
    expect(DEFAULT_BG_CAPS.clipSeconds).toBe(0);
  });

  it('treats a cap of zero as no limit at all', () => {
    // 0 is the escape hatch bgVideoLengthLimit:false used to be. It is not a
    // limit of zero, which would reject everything.
    const noDuration = { ...DEFAULT_BG_CAPS, clipSeconds: 0 };
    expect(validateClip(ok, 99_999, withLength)).toMatch(/too long/);
    expect(validateClip(ok, 99_999, noDuration)).toBeNull();

    const noSize = { ...DEFAULT_BG_CAPS, clipMB: 0 };
    expect(validateClip(MAX_BG_VIDEO_BYTES * 10, 5, noSize)).toBeNull();
  });

  it('names the number the user chose, not the shipped one', () => {
    // The message has to match the slider, otherwise raising the limit and
    // still being told "max 40 MB" reads as the setting being ignored.
    const raised = { ...DEFAULT_BG_CAPS, clipMB: 200, clipSeconds: 600 };
    expect(validateClip(201 * 1024 * 1024, 5, raised)).toMatch(/200 MB/);
    expect(validateClip(1024, 601, raised)).toMatch(/601s/);
    expect(validateClip(1024, 601, raised)).toMatch(/600s/);
  });
});

describe('formatClipLimit', () => {
  // The slider reaches two hours now, and "7200 seconds" is not a thing anyone
  // should have to read off a settings panel.
  it('says no limit for zero, which is what zero means everywhere else here', () => {
    expect(formatClipLimit(0)).toBe('any length');
    expect(formatClipLimit(-5)).toBe('any length');
  });

  it('keeps seconds for short caps', () => {
    expect(formatClipLimit(30)).toBe('30 seconds');
  });

  it('turns a minute-scale cap into minutes', () => {
    expect(formatClipLimit(120)).toBe('2 minutes');
    expect(formatClipLimit(60)).toBe('1 minute');
    expect(formatClipLimit(600)).toBe('10 minutes');
  });

  it('turns an hour-scale cap into hours', () => {
    expect(formatClipLimit(3600)).toBe('1 hour');
    expect(formatClipLimit(MAX_BG_CLIP_SECONDS_SETTING)).toBe('2 hours');
    expect(formatClipLimit(5400)).toBe('1 hour 30 min');
  });

  it('reaches a real film at the top of the slider', () => {
    expect(MAX_BG_CLIP_SECONDS_SETTING).toBeGreaterThanOrEqual(7200);
  });
});

describe('validateStill', () => {
  it('accepts an ordinary photo', () => {
    expect(validateStill(2 * 1024 * 1024)).toBeNull();
  });

  it('rejects one past the cap and points at linking', () => {
    expect(validateStill(MAX_BG_UPLOAD_BYTES + 1)).toMatch(/too large to copy/);
  });

  it('treats zero as no limit', () => {
    expect(validateStill(MAX_BG_UPLOAD_BYTES * 20, { ...DEFAULT_BG_CAPS, imageMB: 0 })).toBeNull();
  });

  it('has no size limit for a linked file', () => {
    expect(validateStill(0)).toBeNull();
  });
});

describe('hasAnimationMarker', () => {
  // Why it matters: the still-image path re-encodes through a canvas, which
  // flattens an animation to its first frame with no error at all.
  const bytes = (s: string) => new Uint8Array([...s].map(c => c.charCodeAt(0)));

  it('accepts a GIF by signature', () => {
    expect(hasAnimationMarker(bytes('GIF89a...'), 'image/gif')).toBe(true);
    expect(hasAnimationMarker(bytes('GIF87a...'), 'image/gif')).toBe(true);
    expect(hasAnimationMarker(bytes('XX'), 'image/gif')).toBe(false);
  });

  it('detects an animated WebP by its ANIM chunk', () => {
    expect(hasAnimationMarker(bytes('RIFF____WEBPVP8X____ANIM'), 'image/webp')).toBe(true);
    expect(hasAnimationMarker(bytes('RIFF____WEBPVP8 ____'), 'image/webp')).toBe(false);
  });

  it('detects an APNG only when acTL precedes the first IDAT', () => {
    expect(hasAnimationMarker(bytes('PNG____IHDR____acTL____IDAT'), 'image/png')).toBe(true);
    // A plain PNG whose pixel data happens to contain those four bytes must not
    // be mistaken for an animation.
    expect(hasAnimationMarker(bytes('PNG____IHDR____IDAT____acTL'), 'image/png')).toBe(false);
  });

  it('says no for ordinary stills', () => {
    expect(hasAnimationMarker(bytes('ÿØÿ'), 'image/jpeg')).toBe(false);
    expect(hasAnimationMarker(bytes(''), '')).toBe(false);
  });
});

describe('slideshow', () => {
  it('is its own target kind', () => {
    expect(parseBackgroundId('slideshow')).toEqual({ kind: 'slideshow' });
  });

  it('leaves body::before empty — its own layers paint it', () => {
    const v = vars({ background: 'slideshow', bgDim: 30 }, { kind: 'slideshow' });
    expect(v['--bg-image']).toBe('none');
    expect(v['--bg-on']).toBe('1');
    expect(v['--bg-dim']).toBe('0.300');
  });

  it('is off until something resolves', () => {
    // No slides selected yet: nothing painted, and no leftover dim tinting the
    // window.
    const v = vars({ background: 'slideshow', bgDim: 30 }, null);
    expect(v['--bg-on']).toBe('0');
    expect(v['--bg-dim']).toBe('0');
  });
});

describe('kindFromPath', () => {
  // Linked files have no MIME type to read — only the path.
  it('reads the extension', () => {
    expect(kindFromPath('C:/Users/me/Pictures/wall.JPG')).toBe('image');
    expect(kindFromPath('/home/me/loop.webm')).toBe('video');
    expect(kindFromPath('D:\clips\a.mp4')).toBe('video');
  });

  it('refuses anything it cannot place', () => {
    expect(kindFromPath('notes.txt')).toBeNull();
    expect(kindFromPath('no-extension')).toBeNull();
  });
});

describe('what can be a wallpaper', () => {
  it('reads an APNG as an image', () => {
    // Regression: hasAnimationMarker has handled APNG since 0.8.0, but the
    // extension list forgot it, so the link dialog rejected the exact file
    // the sniffer downstream was written to understand.
    expect(kindFromPath('/home/a/loop.apng')).toBe('image');
  });

  it('reads the containers the WebViews actually play', () => {
    for (const ext of ['mp4', 'webm', 'mov', 'm4v', 'mkv']) {
      expect(kindFromPath(`/clips/x.${ext}`)).toBe('video');
    }
  });

  it('does not offer Ogg, which the engine cannot decode in practice', () => {
    // Measured against the shipped WebView2 (Edge 152):
    //   video/ogg; codecs="theora"  ->  ""  (no)
    // Theora is what a .ogv almost always holds, so offering it was a promise
    // the engine could not keep. mkv stays because the same test passed for it
    // and a real H.264 Matroska decoded in the app.
    expect(kindFromPath('/clips/x.ogv')).toBeNull();
    expect(kindFromPath('/clips/x.ogg')).toBeNull();
    expect(kindFromPath('/clips/x.mkv')).toBe('video');
  });

  it('still refuses something that is neither', () => {
    expect(kindFromPath('/docs/notes.pdf')).toBeNull();
    expect(kindFromPath('/docs/notes')).toBeNull();
  });

  it('offers copy and link the same file types', () => {
    // The bug this pins: BG_ACCEPT was 'image/*,video/webm,video/mp4' while
    // the link dialog offered mov and m4v, so a file the app would happily
    // link could not be copied in — with no explanation, because the OS file
    // chooser simply greyed it out.
    expect(BG_ACCEPT).toContain('video/*');
    expect(BG_ACCEPT).toContain('image/*');
  });

  it('lists no extension in both kinds', () => {
    // 'ogg' is legal for audio, video and everything else Xiph ships. It is
    // claimed for video here, and kindFromPath checks video first — this
    // pins that it is not also claimed as an image.
    const overlap = VIDEO_EXTENSIONS.filter(e => IMAGE_EXTENSIONS.includes(e));
    expect(overlap).toEqual([]);
  });
});

describe('scaleToFit', () => {
  it('leaves an image that already fits alone', () => {
    expect(scaleToFit(1920, 1080)).toEqual({ width: 1920, height: 1080, scaled: false });
  });

  it('caps the longest edge and keeps the aspect ratio', () => {
    const landscape = scaleToFit(5120, 2880);
    expect(landscape.width).toBe(MAX_BG_EDGE);
    expect(landscape.height).toBe(1440);
    expect(landscape.scaled).toBe(true);

    const portrait = scaleToFit(2000, 6000);
    expect(portrait.height).toBe(MAX_BG_EDGE);
    expect(portrait.width).toBe(853);
  });

  it('never rounds a dimension down to zero', () => {
    expect(scaleToFit(4000, 1, 10).height).toBe(1);
  });
});


/**
 * v0.8.1 - role tokens.
 *
 * Presets used to name theme variables directly, which welded the wallpaper to
 * the diary accent with no way to break the link. They name roles now, and each
 * role defaults to exactly the value its preset used before, so an upgrade with
 * no custom colour set renders identically. That is a property of the
 * construction rather than something to check by eye, and it matters because
 * Ruled is the default background: getting it wrong changes the wallpaper for
 * every existing user at once.
 */
describe('background role tokens', () => {
  it('defaults every role to the theme value it replaced', () => {
    const v = vars({ background: 'preset:ruled' });
    expect(v['--bg-tint']).toBe('var(--accent)');
    expect(v['--bg-tint-soft']).toBe('var(--accent-soft)');
    expect(v['--bg-line']).toBe('var(--ink)');
    expect(v['--bg-shade']).toBe('var(--ink)');
  });

  it('no preset still names a theme variable directly', () => {
    // The indirection is the whole feature. A preset that kept var(--accent)
    // would quietly ignore the user's background colour.
    for (const preset of BG_PRESETS) {
      expect(preset.image, preset.id).not.toMatch(/var\(--accent/);
      expect(preset.image, preset.id).not.toMatch(/var\(--ink\)/);
    }
  });

  it('a custom colour drives tint and lines but never shade', () => {
    const v = vars({ background: 'preset:grid', bgAccent: '#ff5500' });
    expect(v['--bg-tint']).toBe('#ff5500');
    expect(v['--bg-line']).toBe('#ff5500');
    expect(v['--bg-tint-soft']).toBe('color-mix(in srgb, #ff5500 35%, var(--paper-bright))');
    // Shade is depth, not colour. Tinting a vignette's shadow makes it glow
    // instead of shading, which is the opposite of what the preset is for.
    expect(v['--bg-shade']).toBe('var(--ink)');
  });

  it('refuses a colour it cannot trust into a CSS value', () => {
    // bgAccent is written into a style property. A value carrying a quote,
    // paren or semicolon could close that declaration and open another.
    for (const hostile of [
      'red; background: url(http://x)',
      '#fff);}html{display:none',
      'var(--accent)',
      'url(http://x)',
    ]) {
      expect(vars({ background: 'preset:grid', bgAccent: hostile })['--bg-tint'], hostile)
        .toBe('var(--accent)');
    }
  });

  it('accepts the shapes a colour input actually produces', () => {
    expect(vars({ background: 'preset:grid', bgAccent: '#7aa2a0' })['--bg-tint']).toBe('#7aa2a0');
    expect(vars({ background: 'preset:grid', bgAccent: 'rgb(12, 34, 56)' })['--bg-tint']).toBe('rgb(12, 34, 56)');
    expect(vars({ background: 'preset:grid', bgAccent: 'teal' })['--bg-tint']).toBe('teal');
  });

  it('publishes roles even with no wallpaper, so nothing flickers on switch', () => {
    // backgroundVars returns OFF for 'none'. The roles have to be in that
    // record too, or picking a preset would paint one frame with the tokens
    // still unset.
    expect(vars({ background: 'none' })['--bg-tint']).toBe('var(--accent)');
  });
});

describe('0.8.1 presets', () => {
  const added = ['graph', 'contour', 'pinstripe', 'crosshatch', 'dawn', 'fog', 'depths', 'current'];

  it('adds all eight', () => {
    for (const id of added) {
      expect(BG_PRESETS.find(p => p.id === id), id).toBeTruthy();
    }
    // 20 at 0.8.1, the three flowing patterns 0.8.8 added, the five 0.8.9 did,
    // the four ASCII shapes and the one WebGL backdrop.
    expect(BG_PRESETS).toHaveLength(33);
  });

  it('gives every preset something to show in the picker', () => {
    /*
     * The swatch paints `image`, so for the first three groups a preset
     * previews itself. The animated ones have no image -- they are a render
     * loop or a GPU context -- and shipped with blank paper for a swatch,
     * which made the whole group look unimplemented.
     *
     * Each one now has to carry either a `shape` (the picker renders a real
     * frame of it) or a still `preview`. A new animated preset with neither is
     * the bug this catches.
     */
    for (const preset of BG_PRESETS) {
      if (preset.image !== 'none') continue;
      const previewable = Boolean(preset.shape) || Boolean(preset.preview);
      expect(previewable, `${preset.id} has no image, no shape and no preview`).toBe(true);
    }
  });

  it('gives every preset a label of its own', () => {
    /*
     * The picker shows a label and nothing else, so two presets sharing one is
     * a coin toss for whoever is choosing. It happened twice at once: the
     * Vanta backdrop went in as "Fog" next to the wash that has been called
     * Fog since 0.8.1, and Aurora Veil went in as "Aurora" next to the still
     * one. Both were caught by counting rather than by looking.
     */
    const labels = BG_PRESETS.map(p => p.label);
    const seen = new Set<string>();
    const duplicated = labels.filter(l => seen.size === seen.add(l).size);
    expect(duplicated, 'these labels appear on more than one preset').toEqual([]);
  });

  it('keeps the animated presets to a budget', () => {
    /*
     * v0.8.9 raised this from 7 to 12, and corrected why it exists.
     *
     * The note here used to read "each animated preset costs compositing every
     * frame". That is not true and never was: `settings.background` holds ONE
     * tagged id and there is one `body::before`, so exactly one wallpaper is
     * ever live. A preset nobody has chosen costs a few hundred bytes of
     * gradient string and nothing else.
     *
     * What the number actually guards is the picker. The motion section is one
     * scrolling grid, and past a dozen swatches that all move it stops being a
     * choice and becomes a wall — the same reason 0.8.1 split the presets into
     * groups in the first place.
     */
    const animated = BG_PRESETS.filter(p => p.motion);
    expect(animated).toHaveLength(11);
    expect(BG_PRESETS.find(p => p.id === 'current')?.motion).toBe('drift');
  });

  it('lets a preset live in the motion group without a transform', () => {
    /*
     * Constellation has no `motion` and is not a mistake.
     *
     * `motion` names a TRANSFORM on the wallpaper layer. The night sky does
     * not transform at all -- it is fixed, and its constellations fade in and
     * out individually, which is a thing a transform cannot express and a
     * background-image layer cannot either. It carries `layer: 'stars'`
     * instead, and `backgroundLayers` mounts real elements for it.
     *
     * So "in the motion group" and "has a motion" came apart here, and the
     * grouping test below only constrains the direction that still holds:
     * anything WITH a motion belongs to the group.
     */
    const sky = BG_PRESETS.find(p => p.id === 'constellation')!;
    expect(sky.group).toBe('motion');
    expect(sky.motion).toBeUndefined();
    expect(sky.layer).toBe('stars');
    // And it is the only one, because it is the only one that needs elements.
    expect(BG_PRESETS.filter(p => p.layer).map(p => p.id)).toEqual(['constellation']);
  });

  it('gives the fixed sky no tile to travel', () => {
    // A flow tile on a preset that never moves would publish a stale distance
    // for the next preset to inherit.
    const sky = BG_PRESETS.find(p => p.id === 'constellation')!;
    expect(sky.flow).toBeUndefined();
    const v = vars({ background: 'preset:constellation' });
    expect(v['--bg-flow-x']).toBe('0px');
    expect(v['--bg-flow-y']).toBe('0px');
  });

  it('does not add a fourth preset that only slides', () => {
    /*
     * The first cut of 0.8.9 added five, and every one of them translated a
     * tiled gradient. Different textures, one idea -- together they read as a
     * single wallpaper with five skins, which is what sent the whole block
     * back.
     *
     * So this counts motion KINDS rather than presets. Sliding is allowed to
     * be a family; it is not allowed to be the only one.
     */
    const kinds = new Set(BG_PRESETS.filter(p => p.motion).map(p => p.motion));
    expect(kinds.size).toBeGreaterThanOrEqual(5);
    for (const kind of ['spin', 'tunnel', 'vortex'] as const) {
      expect([...kinds], `no preset uses ${kind}`).toContain(kind);
    }
    // And no single kind may dominate.
    const flowing = BG_PRESETS.filter(p => p.motion === 'flow').length;
    const animated = BG_PRESETS.filter(p => p.motion).length;
    expect(flowing, 'more than half of the moving presets are slides').toBeLessThanOrEqual(animated / 2);
  });

  it('gives a tunnel preset the ratio its rings were built at', () => {
    // The seam, as a number. Rings at first*ratio^n are self-similar under
    // scale(ratio) and under nothing else, so a tunnel without a ratio would
    // scale by the CSS default and jump once a cycle.
    for (const p of BG_PRESETS.filter(x => x.motion === 'tunnel')) {
      expect(p.tunnelRatio, `${p.id} has no tunnelRatio`).toBeGreaterThan(1);
      expect(p.tunnelRatio, `${p.id} scales too far to read as a tunnel`).toBeLessThanOrEqual(2);
    }
  });

  it('publishes the tunnel ratio, and 1 for everything else', () => {
    // applyBackground only sets vars, so a preset that does not tunnel has to
    // say 1 or it inherits the last tunnel's ratio and scales when it should
    // sit still.
    const sonar = BG_PRESETS.find(p => p.motion === 'tunnel')!;
    expect(vars({ background: `preset:${sonar.id}` })['--bg-tunnel-to'])
      .toBe(String(sonar.tunnelRatio));
    expect(vars({ background: 'preset:aurora' })['--bg-tunnel-to']).toBe('1');
  });

  it('gives every tiling preset a size, and every wash none', () => {
    for (const id of ['graph', 'contour', 'pinstripe', 'crosshatch']) {
      expect(BG_PRESETS.find(p => p.id === id)?.repeat, id).toBe('repeat');
    }
    for (const id of ['dawn', 'fog', 'depths', 'current']) {
      expect(BG_PRESETS.find(p => p.id === id)?.repeat, id).toBeUndefined();
    }
  });
});

describe('preset grouping', () => {
  it('groups every preset, because twenty in one grid is a wall', () => {
    for (const p of BG_PRESETS) {
      expect(['pattern', 'wash', 'motion', 'animated'], p.id).toContain(p.group);
    }
  });

  it('puts every animated preset in the motion group', () => {
    for (const p of BG_PRESETS.filter(x => x.motion)) {
      expect(p.group, p.id).toBe('motion');
    }
  });
});

/**
 * The length limit is a default, not a rule.
 *
 * It exists because a long clip loops forever behind everything you do, not
 * because anything breaks, so it can be turned off. The size cap is different:
 * that one protects storage, and only applies to a copied file.
 */
describe('validateClip length cap', () => {
  // v0.8.8 - "the cap is off" used to be a boolean third argument, then a
  // clipSeconds of 0, and off is now the shipped default: a clip plays to its
  // end and loops however long it is, and a limit is something you opt into.
  const lengthCapOff = { ...DEFAULT_BG_CAPS, clipSeconds: 0 };
  const lengthCapOn = { ...DEFAULT_BG_CAPS, clipSeconds: MAX_BG_VIDEO_SECONDS };

  it('rejects a long clip once a cap is set', () => {
    expect(validateClip(0, MAX_BG_VIDEO_SECONDS + 1, lengthCapOn)).toMatch(/too long/i);
  });

  it('is off by default, so a two hour film is simply accepted', () => {
    expect(validateClip(0, 2 * 60 * 60)).toBeNull();
  });

  it('accepts any length once the cap is off', () => {
    expect(validateClip(0, 60 * 60, lengthCapOff)).toBeNull();
  });

  it('still enforces the size cap with the length cap off', () => {
    // Turning off the length limit must not become a way to copy a 500 MB file
    // into the app.
    expect(validateClip(500 * 1024 * 1024, 10, lengthCapOff)).toMatch(/too large/i);
  });

  it('never caps a linked file by size, with the cap either way', () => {
    // bytes 0 means linked: the file stays where it is, so its size is not
    // ours to police.
    expect(validateClip(0, 10)).toBeNull();
    expect(validateClip(0, 10, lengthCapOff)).toBeNull();
  });

  it('still accepts a clip with no duration header', () => {
    // WebM from MediaRecorder routinely omits it, including the app's own
    // video entries.
    expect(validateClip(0, 0)).toBeNull();
    expect(validateClip(0, Number.POSITIVE_INFINITY)).toBeNull();
  });

  it('points at the setting rather than just refusing', () => {
    expect(validateClip(0, 9999, lengthCapOn)).toMatch(/Settings/);
  });
});

describe('flowing patterns', () => {
  const flowing = BG_PRESETS.filter(p => p.motion === 'flow');

  it('ships some', () => {
    expect(flowing.length).toBeGreaterThan(0);
  });

  it('gives every flowing preset a tile to travel and a size to tile at', () => {
    // The seamless loop depends on the translation being exactly one tile. A
    // flow preset without an explicit pixel size has no period to match, and
    // would visibly jump every cycle.
    for (const p of flowing) {
      expect(p.flow).toBeTruthy();
      expect(p.size).toMatch(/px/);
      expect(p.repeat).toBe('repeat');
    }
  });

  it('travels a whole number of tiles, on every layer, so the loop is seamless', () => {
    /*
     * v0.8.9 widened this from "travel === tile".
     *
     * Two things the old form rejected that are just as seamless:
     *
     * - **Reverse travel.** Minus one tile lands on a repeat exactly as plus
     *   one does. Ascend rises and Lattice goes up-left.
     * - **More than one tile size.** A preset may stack layers at different
     *   scales -- Constellation runs 160/80/40 -- and each is seamless as long
     *   as the travel is a whole multiple of THAT layer's tile.
     *
     * So the invariant is per layer and per axis: zero, or an exact non-zero
     * multiple. Anything else visibly jumps once a cycle, which is the one
     * defect a still screenshot can never show.
     */
    const px = (v: string) => (/^-?[\d.]+px$/.test(v.trim()) ? Math.abs(parseFloat(v)) : null);

    for (const p of flowing) {
      const layers = (p.size as string).split(',').map(l => l.trim().split(/\s+/));
      for (const [rawX, rawY] of layers) {
        const axes: [string, string | undefined][] = [
          [p.flow!.x, rawX],
          [p.flow!.y, rawY ?? rawX],
        ];
        for (const [travel, tile] of axes) {
          const t = px(travel);
          if (t === 0) continue;                    // not moving on this axis
          const size = px(tile ?? '');
          // A non-pixel tile (Ribbon's full-height '100%') can only be paired
          // with no travel on that axis; there is no period to land on.
          expect(size, `${p.id}: travels ${travel} against a tile of ${tile}`).toBeTruthy();
          const multiple = (t as number) / (size as number);
          expect(
            Number.isInteger(multiple) && multiple > 0,
            `${p.id}: ${travel} is not a whole number of ${tile} tiles`,
          ).toBe(true);
        }
      }
    }
  });

  it('lets a preset travel backwards, and still times it right', () => {
    // `pxOf` took the absolute value from the start, so the duration was always
    // correct for a negative tile — this pins that, since a regression there
    // would make a rising preset take one second per tile.
    expect(flowSeconds({ x: '0px', y: '-44px' })).toBe(flowSeconds({ x: '0px', y: '44px' }));
    expect(flowSeconds({ x: '-160px', y: '160px' })).toBe(160 / FLOW_PX_PER_SECOND);
  });

  it('leaves the still patterns still', () => {
    // ruled is the shipped default. Animating it would put every existing
    // install's wallpaper in motion without anyone asking for it.
    for (const id of ['ruled', 'grid', 'dots']) {
      expect(findPreset(id)!.motion).toBeUndefined();
    }
  });

  it('moves every flowing preset at the same pixels per second', () => {
    // The 0.8.8.0 bug: one flat 20s duration across three different tile
    // sizes is not a speed. A 26px tile crossed at 1.3 px/s — slower than the
    // 1.8 px/s the whole retune existed to fix — while a 64px tile went at
    // 3.2 px/s, so three presets meant to look alike all moved differently.
    for (const p of flowing) {
      const tile = Math.max(...[p.flow!.x, p.flow!.y].map(v => Math.abs(parseFloat(v))));
      const seconds = flowSeconds(p.flow!);
      expect(tile / seconds).toBeCloseTo(FLOW_PX_PER_SECOND, 1);
    }
  });

  it('publishes the derived duration, so CSS cannot pick its own', () => {
    const p = flowing[0];
    const v = vars({ background: `preset:${p.id}` });
    expect(v['--bg-anim-dur']).toBe(`${flowSeconds(p.flow!)}s`);
  });

  it('moves fast enough to be seen at all', () => {
    // The floor, as a number: a wallpaper animation ships only
    // if it is visible without staring.
    expect(FLOW_PX_PER_SECOND).toBeGreaterThanOrEqual(10);
  });

  it('publishes the tile as vars the keyframe can read', () => {
    const p = flowing[0];
    const v = vars({ background: `preset:${p.id}` });
    expect(v['--bg-flow-x']).toBe(p.flow!.x);
    expect(v['--bg-flow-y']).toBe(p.flow!.y);
  });

  it('resets the tile to zero for a preset that does not flow', () => {
    // applyBackground sets vars and never removes them, so a still preset has
    // to publish a zero tile rather than stay quiet — otherwise it inherits
    // whatever the last flowing preset left on the root element.
    const v = vars({ background: 'preset:aurora' });
    expect(v['--bg-flow-x']).toBe('0px');
    expect(v['--bg-flow-y']).toBe('0px');
  });
});

describe('undecodableClipMessage', () => {
  // Pure, and takes the platform as an argument rather than reading navigator,
  // so the Linux wording is testable from node without faking a user agent.
  it('names WebM as the answer on Linux, where it is the only one', () => {
    const msg = undecodableClipMessage('holiday.mkv', true);
    expect(msg).toContain('MKV');
    expect(msg).toContain('WebM');
    expect(msg).toContain('Linux');
  });

  it('offers both containers elsewhere', () => {
    const msg = undecodableClipMessage('holiday.mkv', false);
    expect(msg).toContain('WebM');
    expect(msg).toContain('MP4');
    expect(msg).not.toContain('Linux');
  });

  it('does not blame the file when it cannot name the container', () => {
    // A file with no extension is not a broken file, and saying so would send
    // someone off to re-export something that was fine.
    const msg = undecodableClipMessage('clip', false);
    expect(msg).not.toMatch(/invalid|corrupt|broken|not a video/i);
  });
});

describe('geometricRings', () => {
  /*
   * The seam, as arithmetic rather than as a screenshot.
   *
   * A ring field survives being scaled only if it is self-similar at that
   * factor. Evenly spaced rings are not: scaling by k sends r to k*r, and no
   * single k maps every evenly spaced ring onto the next. Rings at
   * `first * ratio^n` do exactly that, which is the only reason `bg-tunnel`
   * can end on `scale(ratio)` and start again with nothing moving.
   *
   * Every CSS tunnel that jumps once a cycle is one built by scaling a
   * `repeating-radial-gradient`, which is evenly spaced.
   */
  // The coloured stops ARE the rings; the transparent stops between them are
  // the gaps, and matching both interleaves starts with ends.
  const radii = (css: string) =>
    [...css.matchAll(/red ([\d.]+)px/g)].map(m => Number(m[1]));

  it('places each ring exactly one ratio out from the last', () => {
    const ring = geometricRings({ first: 8, ratio: 1.5, count: 6, thickness: 0.1, colour: 'red' });
    const r = radii(ring);
    expect(r.length).toBeGreaterThanOrEqual(6);
    for (let i = 1; i < 6; i++) {
      expect(r[i] / r[i - 1]).toBeCloseTo(1.5, 2);
    }
  });

  it('is self-similar under the ratio, which is what makes the loop invisible', () => {
    // Scale every radius by the ratio; the result must land on the radii that
    // were already there, one index along. That IS the seamlessness property.
    const ring = geometricRings({ first: 7, ratio: 1.5, count: 8, thickness: 0.1, colour: 'red' });
    const r = radii(ring).slice(0, 8);
    const scaled = r.map(x => x * 1.5);
    for (let i = 0; i < r.length - 1; i++) {
      expect(scaled[i]).toBeCloseTo(r[i + 1], 1);
    }
  });

  it('grows the stroke with the radius, or the loop restarts at the wrong weight', () => {
    // Thickness has to scale too. A fixed 1px stroke would be a hairline at
    // the centre and still a hairline after scaling, while everything around
    // it doubled — the field would visibly change character mid-cycle.
    const css = geometricRings({ first: 10, ratio: 2, count: 4, thickness: 0.5, colour: 'red' });
    const pairs = [...css.matchAll(/red ([\d.]+)px ([\d.]+)px/g)]
      .map(m => ({ at: Number(m[1]), width: Number(m[2]) - Number(m[1]) }));
    for (const p of pairs) expect(p.width / p.at).toBeCloseTo(0.5, 2);
  });

  it('is a radial gradient centred on the layer', () => {
    expect(geometricRings({ first: 8, ratio: 1.5, count: 3, thickness: 0.1, colour: 'red' }))
      .toMatch(/^radial-gradient\(circle at 50% 50%,/);
  });

  it('ends transparent, so the field does not fill to the corners', () => {
    // `repeating-radial-gradient` fills its box to the corners, which is what
    // makes a tiled ring motif seam at every tile edge. This one stops.
    const css = geometricRings({ first: 8, ratio: 1.5, count: 3, thickness: 0.1, colour: 'red' });
    expect(css.trimEnd().endsWith('px)')).toBe(true);
    expect(css).toMatch(/transparent [\d.]+px\)$/);
  });
});

describe('conicRays', () => {
  it('divides the circle exactly, so the last ray meets the first', () => {
    // A ray count that does not divide 360 leaves a wedge of the wrong width
    // at the wrap, which rotation drags past the eye once a revolution.
    for (const count of [6, 12, 18, 24]) {
      const css = conicRays({ count, duty: 0.5, colour: 'red' });
      const last = [...css.matchAll(/([\d.]+)deg\)/g)].pop();
      expect(Number(last?.[1]), `${count} rays`).toBeCloseTo(360, 1);
    }
  });

  it('honours the duty as a share of one sector', () => {
    const css = conicRays({ count: 4, duty: 0.5, colour: 'red' });
    const band = /red ([\d.]+)deg ([\d.]+)deg/.exec(css)!;
    expect(Number(band[2]) - Number(band[1])).toBeCloseTo(90 * 0.5, 1);
  });

  it('starts where it is told, so two ray layers can be offset', () => {
    expect(conicRays({ count: 6, duty: 0.5, colour: 'red', from: '15deg' }))
      .toMatch(/^conic-gradient\(from 15deg/);
  });

  it('centres each ray in its sector rather than butting it to the edge', () => {
    const css = conicRays({ count: 4, duty: 0.5, colour: 'red' });
    const band = /red ([\d.]+)deg ([\d.]+)deg/.exec(css)!;
    // Sector 0..90, duty 0.5 -> the ray occupies 22.5..67.5.
    expect(Number(band[1])).toBeCloseTo(22.5, 1);
  });
});

describe('the Animated group', () => {
  /*
   * A second category, and the separation is the point.
   *
   * Everything in "Moving" is a CSS image the compositor transforms: free while
   * it runs, and limited to what a transform can express. These run a real
   * loop producing a frame at a time, which is what lets them show a rotating
   * solid and what stops them being free. Choosing one should be a visibly
   * different decision, so they get their own heading rather than being filed
   * in with the sliding patterns.
   */
  const animated = BG_PRESETS.filter(p => p.group === 'animated');

  it('ships the ASCII set the reference wallpaper has', () => {
    // Named for the Wallpaper Engine item this was modelled on: donut, earth,
    // skeleton, heartbeat. Cube is ours -- after a torus and a sphere the eye
    // wants a straight line.
    expect(animated.filter(p => p.shape).map(p => p.id).sort())
      .toEqual(['cube', 'donut', 'globe', 'heartbeat']);
  });

  it('ships the WebGL backdrops beside them', () => {
    // Same group, because the group means "genuinely being drawn" rather than
    // "made of text", and a Vanta effect is as drawn as a torus is.
    expect(animated.filter(p => p.backdrop).map(p => p.id).sort())
      .toEqual(['vanta-fog']);
  });

  it('gives every animated preset exactly one way of drawing itself', () => {
    // A preset with both would mount two full-bleed layers and stack them.
    for (const p of animated) {
      expect(Boolean(p.shape) !== Boolean(p.backdrop), `${p.id} has both or neither`).toBe(true);
    }
    for (const p of BG_PRESETS.filter(x => x.group !== 'animated')) {
      expect(p.shape, p.id).toBeUndefined();
      expect(p.backdrop, p.id).toBeUndefined();
    }
  });

  it('paints no CSS image, because the loop is the whole wallpaper', () => {
    for (const p of animated) {
      expect(p.image, p.id).toBe('none');
      expect(p.size, p.id).toBeUndefined();
    }
  });

  it('carries no `motion`, because nothing here is a transform', () => {
    // `motion` names a CSS animation on the wallpaper layer. These are drawn,
    // not moved, and one of them carrying a motion would set data-bg-anim and
    // start transforming a <pre> that is already animating itself.
    for (const p of animated) expect(p.motion, p.id).toBeUndefined();
  });

  it('keeps them out of the moving group, which is the whole distinction', () => {
    for (const p of BG_PRESETS.filter(x => x.shape || x.backdrop)) {
      expect(p.group, p.id).toBe('animated');
    }
  });
});
