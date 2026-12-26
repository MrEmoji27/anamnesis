/**
 * v0.8.4 - Looks.
 *
 * A Look is a whole rice: the theme, the wallpaper and its knobs, the
 * transparency sliders, the fonts, the scrim, the screensaver, the reader. It
 * is saved, switched between, and carried in a file.
 *
 * This module is the *model*: which settings are part of a look, how one is
 * captured, how one that arrived from somewhere else is made safe, and where
 * they are kept. The bytes - embedding a wallpaper into a file and getting one
 * back out - are lookFile.ts.
 *
 * The pair of lists below is the load-bearing part. Together they must be
 * exactly the settings that exist, and a test says so. Adding a setting in a
 * later release turns that test red until someone decides whether it is
 * something you look at or something the app does, which is the only defence
 * against a file format that rots quietly in other people's hands.
 */
import { parseColor } from '../audio/themeColors';
import { MAX_BG_BLUR } from './backgroundService';
import type { CustomTheme } from './customTheme';
import { DEFAULTS, MIN_SURFACE_ALPHA, type Settings } from './settingsService';

/** Settings a Look carries. Order follows the design doc. */
export const LOOK_FIELDS = [
  // Typography
  'fontSize', 'fontFamily', 'interfaceFont', 'lineHeight', 'editorWidth', 'editorOutline',
  // Surfaces
  'alphaSidebar', 'alphaEditor', 'alphaPanel', 'glassBlur', 'glassBlurRadius',
  // Wallpaper
  'background', 'bgFit', 'bgPosition', 'bgDim', 'bgBlur', 'bgAccent',
  'bgMotion', 'bgMotionSpeed',
  'bgMaxImageMB', 'bgMaxClipMB', 'bgMaxClipSeconds',
  'slideshowIds', 'slideshowSeconds',
  // Text
  'textBackdrop',
  // Screensaver
  'screensaverEnabled', 'screensaverMinutes', 'screensaverClock',
  'screensaverClockBox', 'screensaverClockFont',
  // Reader
  'readingMode', 'readingIncludesToday',
  // Visualiser
  'vizMode', 'vizColorScheme', 'vizBarCount', 'vizShowPeaks',
] as const satisfies readonly (keyof Settings)[];

/**
 * Everything else.
 *
 * Three of these look like appearance and are not. `zenMode` is a mode you are
 * currently in rather than a taste; `typewriter` is how the editor behaves as
 * you type; `globalTags` is your data. Importing someone's Look should never
 * touch any of them, and neither should it touch your voice, your transcription,
 * your devices, your locking or your onboarding.
 */
export const NOT_A_LOOK = [
  'speechLang', 'speechLangMoved', 'dualEntry', 'autoInsertTranscript', 'showWordCount',
  'showReadingTime', 'spellCheck', 'typewriter', 'lockOnBlur', 'autoLockMinutes',
  // v0.8.9 - how the app closes and whether that locks you out. Emphatically
  // not a look: importing someone else's rice must never change what your
  // close button does to an unlocked diary.
  'closeAction', 'lockOnHide',
  // v0.8.5 - where reminders may appear. Behaviour, emphatically not a look:
  // a Look from someone else must never silence your planner.
  'notifyToasts', 'notifyNative', 'notifyChime',
  // A writing target is yours, not a look. Importing someone's rice must not
  // hand you their word count.
  'dailyGoal',
  // Nor should it seize your window. Fullscreen is a state of this machine's
  // window, not a taste that travels.
  'fullscreen',
  'allowEditPastEntries', 'firstDayOfWeek', 'transcriptionBackend', 'zenMode',
  'globalTags', 'hasCompletedOnboarding', 'ttsEngine', 'ttsResourceProfile',
  'ttsResourceUnlocked', 'ttsMaxThreads', 'kokoroVoice', 'kittenVoice', 'supertonicVoice',
  'ttsVoiceURI', 'ttsRate', 'ttsPitch', 'ttsVolume', 'transcriptionModel',
  'transcriptionTask', 'transcriptionResourceProfile',
  'transcriptionResourceUnlocked', 'transcriptionMaxThreads', 'micDeviceId',
  'labsVideoEntries', 'videoPrivateOnly', 'videoEncrypt', 'videoMirror',
  'videoCountdown', 'videoCameraId', 'videoMicId',
] as const satisfies readonly (keyof Settings)[];

export type LookField = typeof LOOK_FIELDS[number];
export type LookSettings = Pick<Settings, LookField>;

export type Look = {
  id: string;
  name: string;
  createdAt: string;
  /** A built-in theme id, or a custom one. */
  theme: string;
  /** The custom theme itself, carried when `theme` names one. A bare id is
   *  useless on a machine that has never heard of it. */
  customTheme?: CustomTheme;
  settings: LookSettings;
  /**
   * Fields this Look must not apply.
   *
   * Set only by an import: a wallpaper that could not travel leaves its field
   * here rather than blanking yours or dropping you onto the default paper.
   * It rides along in storage, so re-applying the Look years later is still
   * honest about what it never had.
   */
  missing?: LookField[];
};

export const MAX_LOOK_NAME = 60;
export const MAX_SLIDESHOW_IDS = 50;
/** A font family name reaches a CSS declaration. Nothing real is this long. */
export const MAX_FONT_NAME = 120;

/**
 * The reserved way back.
 *
 * One slot, overwritten before every apply, rather than a new saved Look each
 * time: five imports would otherwise leave five near-identical cards, and the
 * value is entirely in the most recent one.
 */
export const RESTORE_POINT_ID = 'look-previous';
export const RESTORE_POINT_NAME = 'Previous look';

const isCustomThemeId = (id: string): boolean => id.startsWith('custom-');

export function captureLook(
  name: string, settings: Settings, theme: string, customThemes: CustomTheme[],
): Look {
  const picked = {} as LookSettings;
  for (const field of LOOK_FIELDS) {
    // Arrays are copied: a Look must not share a slideshow with live settings,
    // or editing one would silently edit the other.
    const value = settings[field];
    (picked as Record<string, unknown>)[field] = Array.isArray(value) ? [...value] : value;
  }
  const carried = isCustomThemeId(theme) ? customThemes.find(t => t.id === theme) : undefined;
  return {
    id: `look-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`,
    name: name.trim().slice(0, MAX_LOOK_NAME) || 'My look',
    createdAt: new Date().toISOString(),
    theme,
    ...(carried ? { customTheme: { ...carried } } : {}),
    settings: picked,
  };
}

/** What a Look actually applies: its settings, minus anything that never came. */
export function patchFor(look: Look): Partial<LookSettings> {
  const out = {} as Record<string, unknown>;
  for (const [key, value] of Object.entries(look.settings)) {
    // Copied, not shared. captureLook copies for the same reason: a Look handing
    // its own array to live settings makes editing one edit the other.
    out[key] = Array.isArray(value) ? [...value] : value;
  }
  for (const field of look.missing ?? []) delete out[field];
  return out as Partial<LookSettings>;
}

// ── Sanitising ──────────────────────────────────────────────────────────────
// Everything below treats its input as hostile, because a Look can arrive in a
// file written by someone else. Each field gets a validator; a field with no
// validator is a type error rather than an unchecked passthrough.

type Validator<K extends LookField> = (value: unknown, fallback: Settings[K]) => Settings[K];

const bool = (v: unknown, fallback: boolean) => (typeof v === 'boolean' ? v : fallback);

const num = (lo: number, hi: number) => (v: unknown, fallback: number) => {
  if (typeof v !== 'number' || !Number.isFinite(v)) return fallback;
  return Math.min(hi, Math.max(lo, v));
};

const oneOf = <T extends string | number>(...allowed: T[]) =>
  (v: unknown, fallback: T): T => (allowed.includes(v as T) ? v as T : fallback);

const text = (max: number) => (v: unknown, fallback: string) =>
  (typeof v === 'string' ? v.slice(0, max) : fallback);

/** 'none', a preset or a stored record. Anything else is not an id we wrote. */
const backgroundId = (v: unknown, fallback: string) => {
  if (typeof v !== 'string') return fallback;
  if (v === 'none') return v;
  if (v.startsWith('preset:') || v.startsWith('custom:')) return v.slice(0, 200);
  return fallback;
};

/** Reaches a CSS declaration, so it is a colour or it is nothing. */
const colorOrNull = (v: unknown, _fallback: string | null): string | null => {
  if (typeof v !== 'string') return null;
  return parseColor(v) ? v : null;
};

const idList = (v: unknown, fallback: string[]) => {
  if (!Array.isArray(v)) return fallback;
  return v.filter((x): x is string => typeof x === 'string')
    .slice(0, MAX_SLIDESHOW_IDS)
    .map(x => x.slice(0, 200));
};

const VALIDATORS: { [K in LookField]: Validator<K> } = {
  fontSize: oneOf('sm', 'md', 'lg'),
  editorOutline: bool,
  fontFamily: text(MAX_FONT_NAME),
  interfaceFont: text(MAX_FONT_NAME),
  lineHeight: oneOf('compact', 'normal', 'relaxed'),
  editorWidth: oneOf('normal', 'wide', 'full'),

  alphaSidebar: num(MIN_SURFACE_ALPHA, 100),
  alphaEditor: num(MIN_SURFACE_ALPHA, 100),
  alphaPanel: num(MIN_SURFACE_ALPHA, 100),
  glassBlur: bool,
  glassBlurRadius: num(0, 40),

  background: backgroundId,
  bgFit: oneOf('cover', 'contain', 'tile'),
  bgPosition: oneOf(
    'center', 'top', 'bottom', 'left', 'right',
    'top-left', 'top-right', 'bottom-left', 'bottom-right',
  ),
  bgDim: num(0, 100),
  bgBlur: num(0, MAX_BG_BLUR),
  bgAccent: colorOrNull,
  bgMotion: bool,
  // v0.8.8 - 0 is the no-limit escape, so the floor is 0 rather than 1. The
  // ceilings are sanity rails against a hand-edited Look, not policy.
  // The ceilings match the sliders in Settings exactly. A Look carrying a
  // value the UI cannot represent would be a setting you can import and then
  // never see again, and touching the slider once would silently lose it.
  bgMaxImageMB: num(0, 250),
  bgMaxClipMB: num(0, 250),
  bgMaxClipSeconds: num(0, 7200),
  bgMotionSpeed: num(0.25, 3),
  slideshowIds: idList,
  slideshowSeconds: num(3, 600),

  textBackdrop: bool,

  screensaverEnabled: bool,
  screensaverMinutes: num(1, 240),
  screensaverClock: bool,
  screensaverClockBox: bool,
  screensaverClockFont: text(MAX_FONT_NAME),

  readingMode: oneOf('page', 'scroll', 'spread'),
  readingIncludesToday: bool,

  vizMode: oneOf('bars', 'bricks', 'columns', 'wave', 'scatter', 'flame', 'pulse', 'none'),
  vizColorScheme: oneOf('theme', 'green', 'amber', 'cyber', 'cotton', 'mono'),
  vizBarCount: oneOf(16, 24, 32, 48),
  vizShowPeaks: bool,
};

/** A custom theme body is only carried if it is one, whole. */
function sanitizeCustomTheme(raw: unknown): CustomTheme | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const t = raw as Record<string, unknown>;
  const strings = ['id', 'name', 'base', 'paper', 'ink', 'accent'] as const;
  if (strings.some(k => typeof t[k] !== 'string')) return undefined;
  if (!parseColor(t.paper as string) || !parseColor(t.ink as string) || !parseColor(t.accent as string)) {
    return undefined;
  }
  return {
    id: (t.id as string).slice(0, 100),
    name: (t.name as string).slice(0, MAX_LOOK_NAME) || 'Imported theme',
    createdAt: typeof t.createdAt === 'string' ? t.createdAt : new Date().toISOString(),
    base: (t.base as CustomTheme['base']),
    paper: t.paper as string,
    ink: t.ink as string,
    accent: t.accent as string,
  };
}

/**
 * Anything to a Look, or to null.
 *
 * Unknown settings keys are dropped rather than carried: a Look from someone
 * else must not be able to reach a setting that is not a look at all.
 */
export function sanitizeLook(raw: unknown): Look | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const l = raw as Record<string, unknown>;
  if (typeof l.id !== 'string' || !l.id) return null;
  if (typeof l.theme !== 'string' || !l.theme) return null;
  if (!l.settings || typeof l.settings !== 'object' || Array.isArray(l.settings)) return null;

  const from = l.settings as Record<string, unknown>;
  const settings = {} as LookSettings;
  for (const field of LOOK_FIELDS) {
    const validate = VALIDATORS[field] as Validator<LookField>;
    (settings as Record<string, unknown>)[field] = validate(from[field], DEFAULTS[field]);
  }

  const theme = sanitizeCustomTheme(l.customTheme);
  // Only real field names, so a hostile file cannot use `missing` to smuggle
  // arbitrary keys into a delete loop.
  const missing = Array.isArray(l.missing)
    ? (l.missing as unknown[]).filter((f): f is LookField =>
        (LOOK_FIELDS as readonly string[]).includes(f as string))
    : [];
  return {
    id: l.id.slice(0, 100),
    name: (typeof l.name === 'string' ? l.name.trim() : '').slice(0, MAX_LOOK_NAME) || 'My look',
    createdAt: typeof l.createdAt === 'string' ? l.createdAt : new Date().toISOString(),
    theme: l.theme.slice(0, 100),
    ...(theme ? { customTheme: theme } : {}),
    settings,
    ...(missing.length ? { missing } : {}),
  };
}

// ── Storage ─────────────────────────────────────────────────────────────────
// localStorage beside anamnesis.theme and anamnesis.customThemes. A Look holds
// no bytes - it points at a wallpaper record that already exists - so a shelf
// full of them stays small.

const STORE_KEY = 'anamnesis.looks';

export const looksStorage = {
  load(): Look[] {
    try {
      const raw = localStorage.getItem(STORE_KEY);
      if (!raw) return [];
      const parsed: unknown = JSON.parse(raw);
      if (!Array.isArray(parsed)) return [];
      // One bad entry loses one Look, never the shelf and never the boot.
      return parsed.map(sanitizeLook).filter((l): l is Look => l !== null);
    } catch {
      return [];
    }
  },

  save(looks: Look[]): void {
    try {
      localStorage.setItem(STORE_KEY, JSON.stringify(looks));
    } catch {
      // Storage can be full or blocked. Losing the write is better than losing
      // the session; what is on screen is already applied.
    }
  },

  upsert(look: Look): Look[] {
    const rest = looksStorage.load().filter(l => l.id !== look.id);
    const next = [...rest, look];
    looksStorage.save(next);
    return next;
  },

  remove(id: string): Look[] {
    const next = looksStorage.load().filter(l => l.id !== id);
    looksStorage.save(next);
    return next;
  },
};
