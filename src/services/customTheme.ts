/**
 * v0.8.3 - themes you make yourself.
 *
 * A custom theme is a base theme plus three colours: paper, ink and accent.
 *
 * A theme block in styles.css sets about twenty-six custom properties, but only
 * fourteen of them actually depend on those three. The rest, the danger colours
 * and the waveform and the record icon, are inherited from the base block by
 * leaving data-theme pointing at it: the derived tokens are written as inline
 * properties, which win over the stylesheet, and everything untouched resolves
 * from the base. Inventing the other twelve would be guesswork.
 */
import { luminance, parseColor, type Rgb } from '../audio/themeColors';
import type { ThemeColors, ThemeId } from './themeService';

export type CustomThemeInput = {
  base: ThemeId;
  paper: string;
  ink: string;
  accent: string;
};

export type CustomTheme = CustomThemeInput & {
  id: string;
  name: string;
  createdAt: string;
};

/** The bars the theme audit already holds body and faint text to. */
export const CONTRAST_BODY = 4.5;
export const CONTRAST_FAINT = 3.0;

const FALLBACK_INK: Rgb = { r: 39, g: 37, b: 31 };
const FALLBACK_PAPER: Rgb = { r: 232, g: 227, b: 215 };

const rgb = ({ r, g, b }: Rgb) => `${Math.round(r)}, ${Math.round(g)}, ${Math.round(b)}`;
const hex = ({ r, g, b }: Rgb) =>
  '#' + [r, g, b].map(n => Math.round(Math.min(255, Math.max(0, n))).toString(16).padStart(2, '0')).join('');

/** Move `from` a fraction of the way toward `to`. */
function toward(from: Rgb, to: Rgb, amount: number): Rgb {
  const t = Math.min(1, Math.max(0, amount));
  return {
    r: from.r + (to.r - from.r) * t,
    g: from.g + (to.g - from.g) * t,
    b: from.b + (to.b - from.b) * t,
  };
}

/** The opposite direction, clamped to the channel range. */
function away(from: Rgb, to: Rgb, amount: number): Rgb {
  const t = Math.min(1, Math.max(0, amount));
  return {
    r: Math.min(255, Math.max(0, from.r - (to.r - from.r) * t)),
    g: Math.min(255, Math.max(0, from.g - (to.g - from.g) * t)),
    b: Math.min(255, Math.max(0, from.b - (to.b - from.b) * t)),
  };
}

/**
 * The tokens a custom theme writes onto <html>.
 *
 * Anything absent here is inherited from the base theme's stylesheet block,
 * which is the point.
 */
export function deriveTheme(input: CustomThemeInput): Record<string, string> {
  const ink = parseColor(input.ink) ?? FALLBACK_INK;
  const paper = parseColor(input.paper) ?? FALLBACK_PAPER;
  const accentHex = parseColor(input.accent) ? input.accent : '#3e7d6a';

  // "Toward ink" rather than "lighter", so one rule works in both directions:
  // a dark theme lifts its surfaces and a light one deepens them, with no
  // branch on which kind it is.
  const lift = toward(paper, ink, 0.06);
  const bright = away(paper, ink, 0.12);

  // Borders read differently on a dark palette, where the same alpha over a
  // dark surface is far more visible. The built-in themes split at exactly
  // these values, so custom ones follow.
  const darkBase = luminance(paper) < 128;
  const borderA = darkBase ? 0.10 : 0.16;
  const borderStrongA = darkBase ? 0.20 : 0.32;

  return {
    '--ink': hex(ink),
    '--ink-rgb': rgb(ink),
    // The same mixes :root has used since 0.8.1, and the same ones the theme
    // audit measures across all forty-seven built-ins.
    '--ink-muted': `color-mix(in srgb, ${hex(ink)} 84%, ${hex(paper)})`,
    '--ink-faint': `color-mix(in srgb, ${hex(ink)} 70%, ${hex(paper)})`,

    '--paper': hex(paper),
    '--paper-rgb': rgb(paper),
    '--paper-lift': hex(lift),
    '--paper-lift-rgb': rgb(lift),
    '--paper-bright': hex(bright),
    '--paper-bright-rgb': rgb(bright),
    // Alpha stays with the base: --paper-sidebar-a and --card-bg-a are part of
    // the base block and are not overridden here.
    '--paper-sidebar': `rgba(${rgb(lift)}, var(--paper-sidebar-a))`,
    '--paper-sidebar-rgb': rgb(lift),
    '--card-bg': `rgba(${rgb(bright)}, var(--card-bg-a))`,
    '--card-bg-rgb': rgb(bright),

    '--accent': accentHex,
    // Measured in 0.8.1: 35% of the accent over paper-bright lands within about
    // 5/255 per channel of the default theme's hand-authored --accent-soft.
    '--accent-soft': `color-mix(in srgb, ${accentHex} 35%, ${hex(bright)})`,

    '--border': `rgba(${rgb(ink)}, ${borderA})`,
    '--border-strong': `rgba(${rgb(ink)}, ${borderStrongA})`,
  };
}

export type ContrastReport = {
  ink: number;
  muted: number;
  faint: number;
  inkOk: boolean;
  mutedOk: boolean;
  faintOk: boolean;
};

const relative = ({ r, g, b }: Rgb) => {
  const f = (c: number) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
};

export const contrastRatio = (a: Rgb, b: Rgb) => {
  const [hi, lo] = [relative(a), relative(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};

/**
 * What the chosen colours actually measure, using the same maths the theme
 * audit uses. Reported, never enforced: this is a diary nobody else has to
 * read, and the choice was explicitly left with the user.
 */
export function contrastReport(inkValue: string, paperValue: string): ContrastReport {
  const ink = parseColor(inkValue) ?? FALLBACK_INK;
  const paper = parseColor(paperValue) ?? FALLBACK_PAPER;
  const muted = toward(ink, paper, 0.16);
  const faint = toward(ink, paper, 0.30);
  const r = { ink: contrastRatio(ink, paper), muted: contrastRatio(muted, paper), faint: contrastRatio(faint, paper) };
  return {
    ...r,
    inkOk: r.ink >= CONTRAST_BODY,
    mutedOk: r.muted >= CONTRAST_BODY,
    faintOk: r.faint >= CONTRAST_FAINT,
  };
}

export function newCustomTheme(name: string, input: CustomThemeInput): CustomTheme {
  const clean = name.trim() || 'My theme';
  return {
    id: `custom-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`,
    name: clean,
    createdAt: new Date().toISOString(),
    ...input,
  };
}

/** The three colours a base theme lends a custom one. */
type BasePalette = Pick<ThemeColors, 'bg' | 'ink' | 'accent'>;

/** The same colour however it was written: #FFF, #ffffff and rgb() all agree. */
function sameColor(a: string, b: string): boolean {
  const x = parseColor(a);
  const y = parseColor(b);
  if (!x || !y) return a.trim().toLowerCase() === b.trim().toLowerCase();
  return Math.round(x.r) === Math.round(y.r)
    && Math.round(x.g) === Math.round(y.g)
    && Math.round(x.b) === Math.round(y.b);
}

/**
 * Switch which theme a draft is based on.
 *
 * A colour you picked survives the switch: only the twelve inherited tokens
 * move, which is the half of a theme "based on" actually controls.
 *
 * On a theme you are still making, a colour left on the old base's value was
 * never picked, so it follows the new base. That is what keeps the field useful
 * while you are choosing a starting point. It is a guess, though, and there are
 * two places it must not be made. A theme already saved has all three colours
 * settled, including any deliberately left matching its base, so `saved` turns
 * the guess off. And a base that is not a theme any more leaves nothing to
 * compare against, so `from` is null there and the answer is the same: keep
 * everything, and let the switch through.
 */
export function rebaseCustomTheme(
  input: CustomThemeInput,
  from: BasePalette | null,
  to: { id: ThemeId; colors: BasePalette },
  /** True when editing a theme that already exists: every colour is deliberate. */
  saved = false,
): CustomThemeInput {
  const keepAll = saved || !from;
  const follow = (chosen: string, was: string | undefined, now: string) =>
    (!keepAll && was !== undefined && sameColor(chosen, was) ? now : chosen);
  return {
    base: to.id,
    paper: follow(input.paper, from?.bg, to.colors.bg),
    ink: follow(input.ink, from?.ink, to.colors.ink),
    accent: follow(input.accent, from?.accent, to.colors.accent),
  };
}

// ── Storage ─────────────────────────────────────────────────────────────────
// localStorage beside anamnesis.theme. A theme is a name, a base id and three
// hex values, so this stays small however many are saved, and it is exactly
// what a Look needs to carry one later.

const STORE_KEY = 'anamnesis.customThemes';

export function loadCustomThemes(): CustomTheme[] {
  try {
    const raw = localStorage.getItem(STORE_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    // Anything missing the three colours cannot be rendered, so it is dropped
    // rather than applied as a half theme.
    return parsed.filter((t): t is CustomTheme =>
      !!t && typeof t === 'object'
      && typeof (t as CustomTheme).id === 'string'
      && typeof (t as CustomTheme).paper === 'string'
      && typeof (t as CustomTheme).ink === 'string'
      && typeof (t as CustomTheme).accent === 'string');
  } catch {
    return [];
  }
}

export function saveCustomThemes(themes: CustomTheme[]): void {
  try {
    localStorage.setItem(STORE_KEY, JSON.stringify(themes));
  } catch {
    // Storage can be full or blocked. Losing the write is better than losing
    // the session, and the theme in use is already applied.
  }
}

export function findCustomTheme(id: string): CustomTheme | null {
  return loadCustomThemes().find(t => t.id === id) ?? null;
}

export const isCustomThemeId = (id: string): boolean => id.startsWith('custom-');

/**
 * Write a custom theme's derived tokens onto <html>, or clear them.
 *
 * Clearing matters as much as setting: an inline property outlives a theme
 * change, so switching from a custom theme to a built-in has to remove every
 * token this ever wrote or the old palette bleeds through.
 */
export function applyCustomTokens(root: HTMLElement, theme: CustomTheme | null): void {
  const previous = root.dataset.customTokens;
  if (previous) {
    for (const name of previous.split(',')) root.style.removeProperty(name);
    delete root.dataset.customTokens;
  }
  if (!theme) return;
  const tokens = deriveTheme(theme);
  for (const [name, value] of Object.entries(tokens)) root.style.setProperty(name, value);
  root.dataset.customTokens = Object.keys(tokens).join(',');
  root.dataset.customTheme = theme.id;
}

/**
 * Whether the diary's own colour may still drive --accent.
 *
 * Each diary carries a colour and that colour is normally the accent. A custom
 * theme sets an accent explicitly, and letting the diary colour win over it
 * made the editor's accent field do nothing: a theme saved as orange rendered
 * in the diary's green. The more specific, more recent choice wins, and only
 * while that theme is the active one.
 */
export function diaryAccentAllowed(root: HTMLElement): boolean {
  return !root.dataset.customTheme;
}
