/**
 * v0.8.1 - readability scrim.
 *
 * Transparency over a wallpaper can put text on top of any colour at all. The
 * theme audit cannot see that, and says so at the top of scripts/theme-audit.mjs:
 * it measures contrast against --paper, which is exact with no wallpaper and
 * reasonable for the built-in presets, but a photograph can be anything and a
 * bright one under a dark theme beats every check we have.
 *
 * Rather than measure the image, bury it. A paper-coloured pad behind running
 * text restores the ink-on-paper relationship the theme was built for, whatever
 * sits underneath, and its strength follows from the surface alpha alone. With
 * surface alpha `a` and scrim alpha `s`, the paper fraction behind text is
 * a + s(1 - a); solving for a target t gives s = (t - a) / (1 - a).
 *
 * The alternative was clamping the user's transparency slider. That was
 * explicitly ruled out: the rice stays as they set it, and the text gets a pad.
 */

/**
 * Paper fraction we want behind running text, for a wallpaper we know nothing
 * about. A photograph can be any colour, so this is sized for the worst case:
 * a solid black or solid white image.
 */
export const SCRIM_TARGET_DEFAULT = 0.94;

/**
 * The same, for a built-in preset.
 *
 * Sizing every wallpaper for the worst case was wrong, and it showed the moment
 * anyone looked at it: at 45% see-through over the Aurora preset the scrim came
 * out at 0.925, so text sat on a nearly solid pad and the wallpaper vanished
 * exactly where you look most. The glass look died to defend against a
 * photograph that was not there.
 *
 * A preset is not unknown. Every one is a gradient mixed from the theme's own
 * --ink and --accent over --paper, so its luminance cannot stray further from
 * paper than ink does, and ink on paper is the relationship the theme was built
 * around and that the base audit already measures. Presets therefore need a
 * light touch rather than a worst-case pad.
 */
export const SCRIM_TARGET_PRESET = 0.80;

/** What we know about the wallpaper behind the surfaces. */
export type WallpaperKind = 'none' | 'preset' | 'unknown';

/**
 * Classify a background id. Presets are bounded by the theme palette; anything
 * the user supplied (an image, a linked file, a clip, a slideshow) is not.
 */
export function wallpaperKind(background: string | null | undefined): WallpaperKind {
  const id = (background || '').trim();
  if (!id || id === 'none') return 'none';
  return id.startsWith('preset:') ? 'preset' : 'unknown';
}

/**
 * Per-theme overrides, deliberately empty at first.
 *
 * Contrast fails when wallpaper luminance approaches ink luminance, and that
 * cuts both ways: a bright photo kills a dark theme, a dark photo kills a light
 * one. Which themes need more is a measured question, answered by the wallpaper
 * mode in scripts/theme-audit.mjs. Every entry that lands here carries a comment
 * naming the ratio that forced it, because a guess in this map would look
 * exactly like knowledge.
 */
export const SCRIM_TARGETS: Record<string, number> = {
  // Measured, not guessed. At the 0.94 default this theme came in at 2.98:1 for
  // --ink-muted and 1.98:1 for --ink-faint over a black wallpaper in the Solid
  // look, both a hair under their bars. Its paper is unusually warm and its
  // muted inks sit close to it, so it needs slightly more paper behind text
  // than everything else does.
  'everforest-light': 0.96,
};

export function scrimTargetFor(themeId: string | undefined, kind: WallpaperKind = 'unknown'): number {
  if (kind === 'none') return 0;
  const base = kind === 'preset' ? SCRIM_TARGET_PRESET : SCRIM_TARGET_DEFAULT;
  const override = themeId ? SCRIM_TARGETS[themeId] : undefined;
  // A per-theme override exists because that theme failed the worst case, so
  // it only applies to the worst case. Raising a preset's target to it would
  // reintroduce the heavy pad this split exists to remove.
  return override !== undefined && kind === 'unknown' ? override : base;
}

/**
 * How opaque a surface really is.
 *
 * --alpha-* is only half the story. Every theme also bakes an alpha into
 * --card-bg (0.85 to 0.90 depending on the theme), so the "Solid" look was
 * never actually solid: the editor pane has always let 10 to 15 percent
 * through. That was invisible when the only thing behind it was --paper. It
 * stops being invisible the moment the thing behind it is a photograph.
 *
 * The scrim has to size against the bleed that actually exists, so the two
 * multiply.
 */
export function effectiveAlpha(surfaceAlpha: number, cardAlpha: number): number {
  const a = Number.isFinite(surfaceAlpha) ? Math.min(1, Math.max(0, surfaceAlpha)) : 1;
  const c = Number.isFinite(cardAlpha) ? Math.min(1, Math.max(0, cardAlpha)) : 1;
  return a * c;
}

export function scrimAlpha(surfaceAlpha: number, target = SCRIM_TARGET_DEFAULT): number {
  // Anything unusable is treated as an opaque surface, which asks for no scrim.
  // Failing the other way would emit NaN into a CSS variable: the declaration
  // is dropped, and text silently loses its protection with nothing on screen
  // to say so.
  if (!Number.isFinite(surfaceAlpha)) return 0;
  const t = Math.min(1, Math.max(0, target));
  const a = Math.min(1, Math.max(0, surfaceAlpha));
  if (a >= t) return 0;
  return Math.min(1, Math.max(0, (t - a) / (1 - a)));
}
