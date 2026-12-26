import type { VizColorScheme, VizMode } from '../types';
import type { TtsResourceProfile } from './ttsResources';
import type { BgFit, BgPosition } from './backgroundService';
import { effectiveAlpha, scrimAlpha, scrimTargetFor, wallpaperKind } from './scrim';
import { cssFontFamily } from './fontIdentity';
import { systemFamilyOf } from './systemFonts';

const KEY = 'anamnesis.settings';

export type FontSize    = 'sm' | 'md' | 'lg';
export type FontFamily  = 'serif' | 'sans' | 'mono' | string;
export type EditorWidth = 'normal' | 'wide' | 'full';
export type LineHeight  = 'compact' | 'normal' | 'relaxed';

const FONT_SIZES: Record<FontSize, string> = {
  sm: '13px', md: '15px', lg: '18px',
};

export const FONT_FAMILIES: Record<string, string> = {
  // The original three. Their ids are in stored settings, so neither the id
  // nor the stack may change.
  serif: '"Georgia", "Cambria", serif',
  sans: '"Aptos", "Segoe UI", system-ui, sans-serif',
  mono: '"Cascadia Code", "Consolas", "Courier New", monospace',

  // Book serifs.
  cambria:    '"Cambria", "Georgia", serif',
  constantia: '"Constantia", "Georgia", serif',
  palatino:   '"Palatino Linotype", "Book Antiqua", "Georgia", serif',
  garamond:   '"Garamond", "EB Garamond", "Georgia", serif',

  // Screen sans.
  segoe:   '"Segoe UI", "Aptos", system-ui, sans-serif',
  calibri: '"Calibri", "Segoe UI", system-ui, sans-serif',
  verdana: '"Verdana", "Tahoma", "Segoe UI", sans-serif',
  tahoma:  '"Tahoma", "Verdana", "Segoe UI", sans-serif',

  // Fixed width.
  consolas: '"Consolas", "Cascadia Code", "Courier New", monospace',
  courier:  '"Courier New", "Consolas", monospace',
};

const LINE_HEIGHTS: Record<LineHeight, string> = {
  compact: '1.5', normal: '1.78', relaxed: '2.1',
};

export type Settings = {
  fontSize: FontSize;
  fontFamily: FontFamily;
  lineHeight: LineHeight;
  editorWidth: EditorWidth;
  speechLang: string;
  /** False only in settings saved up to 0.9.2, where English was the default. */
  speechLangMoved: boolean;
  dualEntry: boolean;
  autoInsertTranscript: boolean;
  showWordCount: boolean;
  showReadingTime: boolean;
  spellCheck: boolean;
  /**
   * v0.8.5 — the window with no frame around it.
   *
   * Remembered so someone who works fullscreen gets it back on launch. Not a
   * look: importing someone else's rice must not seize your window.
   */
  fullscreen: boolean;

  /**
   * v0.8.5 — the font the app itself is set in: sidebar, buttons, modals,
   * calendar, search. 'default' is the stack the app has always used.
   *
   * Kept separate from fontFamily rather than reusing it, because wanting a
   * serif to write in and a sans to navigate in is the normal case, and a whole
   * interface set in a display face is hard to use.
   */
  interfaceFont: string;

  /** v0.8.5 — the heading list beside a long entry. Appearance, so it travels
   *  in a Look. */
  editorOutline: boolean;

  /** v0.8.5 — words to aim for in a day. 0 is off, which is the default: a
   *  diary that sets you a target unasked is a different product. */
  dailyGoal: number;

  /** v0.7.6 — typewriter / focus mode: keep the active line centered + dim the rest. */
  typewriter: boolean;
  /* ── v0.8.5 — where a planner reminder is allowed to appear ──
   * All three default on, which is what the app did before they existed. They
   * are behaviour rather than appearance, so they are NOT_A_LOOK: importing
   * someone's Look must never turn your reminders off. */
  /** In-app toasts while the window is focused. */
  notifyToasts: boolean;
  /** Windows notifications while it is not. */
  notifyNative: boolean;
  /** The two-note chime when a reminder fires. */
  notifyChime: boolean;

  /** v0.7.0 — auto-lock protected diaries when the window loses focus. */
  lockOnBlur: boolean;
  /**
   * v0.8.9 - what the window's close button does.
   *
   * 'quit' is what the app has always done and stays the default: closing
   * currently destroys every in-memory diary key, which some people use as
   * their lock, and changing that silently is not something a default should
   * do.
   */
  closeAction: 'quit' | 'tray';
  /**
   * v0.8.9 - clear the current diary's key when the window hides to the tray.
   *
   * On by default. Off is reachable because it was asked for; it means an
   * unlocked diary sits in the tray readable by anyone who clicks the icon.
   */
  lockOnHide: boolean;
  /** v0.7.0 — auto-lock after N idle minutes (0 = off). */
  autoLockMinutes: number;
  allowEditPastEntries: boolean;
  firstDayOfWeek: 0 | 1;
  // Visualizer
  vizMode: VizMode;
  vizColorScheme: VizColorScheme;
  vizBarCount: 16 | 24 | 32 | 48;
  vizShowPeaks: boolean;
  // v0.5.0 Extensions
  transcriptionBackend: 'native' | 'whisper';
  zenMode: boolean;
  globalTags: string[];
  hasCompletedOnboarding: boolean;
  // v0.5.8 TTS & Whisper Extensions
  ttsEngine: 'kokoro' | 'supertonic' | 'kitten' | 'system';
  ttsResourceProfile: TtsResourceProfile;
  ttsResourceUnlocked: boolean;
  ttsMaxThreads: number;
  kokoroVoice: string;
  kittenVoice: string;
  supertonicVoice: string;
  ttsVoiceURI: string;
  ttsRate: number;
  ttsPitch: number;
  ttsVolume: number;
  transcriptionModel: string;
  transcriptionTask: 'transcribe' | 'translate';
  transcriptionResourceProfile: TtsResourceProfile;
  transcriptionResourceUnlocked: boolean;
  transcriptionMaxThreads: number;
  /** v0.7.2 — preferred microphone device ID (empty = system default). */
  micDeviceId: string;
  /** Labs (experimental, off by default): camera-recorded video entries. */
  labsVideoEntries: boolean;

  /* ── v0.8.0 — video entries ── */
  /** Keep recorded video inside the app: it is left out of HTML and Markdown
   *  exports, which would otherwise embed the whole clip as a data URL in a
   *  file anyone can open. Backups still carry it, or a restore would lose it. */
  videoPrivateOnly: boolean;
  /** Encrypt recordings with the diary key, when the diary has one. On by
   *  default. Turning it off is a real trade rather than a mistake: a clip is
   *  far larger than an entry, so encrypting it costs time and memory on every
   *  save and every play. It only has any effect on diaries with a password;
   *  without one there is no key and nothing to encrypt with. */
  videoEncrypt: boolean;
  /** Mirror the camera preview. Affects the preview only, never the recording,
   *  which is the same choice every video call makes. */
  videoMirror: boolean;
  /** Seconds of countdown before recording starts. 0 starts immediately. */
  videoCountdown: number;
  /** Remembered camera and microphone. Empty means the system default. */
  videoCameraId: string;
  videoMicId: string;

  /* ── v0.8.0 — surface transparency ──
   * Percentages (0-100). Each is a multiplier on the theme's own baked alpha,
   * so 100 is an exact no-op and every theme renders as it did in 0.7.9. */
  /** Sidebar / side chrome opacity. */
  alphaSidebar: number;
  /** The writing surface itself. Kept separate so text stays readable while
   *  the chrome around it goes glassy. */
  alphaEditor: number;
  /** Cards, popovers, modals, inputs, buttons. */
  alphaPanel: number;
  /** Frosted glass (backdrop-filter) behind translucent surfaces. GPU-heavy,
   *  and unsupported/janky on some WebKitGTK builds — hence opt-in. */
  glassBlur: boolean;
  /** Blur radius in px when glassBlur is on. */
  glassBlurRadius: number;

  /* ── v0.8.0 — background layer ──
   * The wallpaper sits above the opaque --paper base and below .shell, so the
   * grid space a collapsed panel frees up shows it. */
  /** Tagged id: 'none' | 'preset:<id>' | 'custom:<record id>'. */
  background: string;
  /** How a photo fills the window. Pattern presets carry their own tiling. */
  bgFit: BgFit;
  bgPosition: BgPosition;
  /** 0-100 — a scrim tinted with the theme's own --paper, so one slider works
   *  for both light and dark themes. */
  bgDim: number;
  /** 0-40 px of blur on the wallpaper itself (not the panels — that is
   *  the frosted glass). */
  bgBlur: number;
  /**
   * v0.8.1 - the wallpaper's colour, independent of the diary accent.
   * null means follow the theme, which is what every existing user gets.
   */
  bgAccent: string | null;
  /**
   * v0.8.8 - the wallpaper copy limits, as numbers rather than constants.
   *
   * A limit here is about a wallpaper being held in IndexedDB and decoded for
   * as long as the app is open, not about anything breaking — so it is the
   * user's call. `0` means no limit; it is never a limit of zero.
   *
   * The defaults are the constants the app enforced before 0.8.8, so an
   * install that never opens these is policed exactly as it always was.
   */
  bgMaxImageMB: number;
  bgMaxClipMB: number;
  bgMaxClipSeconds: number;
  /**
   * v0.8.8 - a multiplier on every wallpaper animation's duration.
   *
   * How much movement is pleasant behind text is taste, and 1 is only the
   * starting point. bgMotion:false and the OS reduced-motion setting both
   * still win outright — this is a speed control, not a way around either.
   */
  bgMotionSpeed: number;
  /** v0.8.2 - which reading mode the Read button opens. */
  /**
   * v0.8.2 - the pad behind running text.
   *
   * On by default, because a photograph can put any colour behind your words.
   * Turning it off gives the wallpaper back the text column, and makes
   * readability your call rather than the app's.
   */
  textBackdrop: boolean;
  /** v0.8.2 - the tinted chip behind the screensaver clock. Off leaves a soft blur. */
  screensaverClockBox: boolean;
  /**
   * v0.8.2 - the clock's font, in the same tagged form as fontFamily, plus
   * 'match' for "whatever the editor is using".
   */
  screensaverClockFont: string;
  readingMode: 'page' | 'scroll' | 'spread';
  /**
   * v0.8.2 - whether today's entry appears in the reader.
   *
   * Off by default. Today's entry is a writing surface first, and the Read
   * button is for looking back.
   */
  readingIncludesToday: boolean;
  /** Play animated wallpapers — a clip looping, a GIF running, the slideshow
   *  advancing. Off shows a single still frame and creates no video decoder at
   *  all. The OS reduced-motion setting overrides this to off; see
   *  backgroundService.shouldAnimate(). */
  bgMotion: boolean;
  /** Wallpaper ids the slideshow rotates through (stills only). */
  slideshowIds: string[];
  /** Seconds per slide. */
  slideshowSeconds: number;

  /* ── v0.8.0 — screensaver ──
   * Idle → hide the whole UI and leave only the wallpaper. Off by default:
   * an app that blanks itself unasked is a support ticket. */
  screensaverEnabled: boolean;
  /** Idle minutes before it starts. Clamped in useScreensaver. */
  screensaverMinutes: number;
  /** Show the clock over the wallpaper. Off = nothing but the background. */
  screensaverClock: boolean;
};

/** Surface alpha can't go below this — a fully invisible sidebar is a
 *  usability trap, not a rice. */
export const MIN_SURFACE_ALPHA = 10;

export const DEFAULTS: Settings = {
  fontSize: 'md',
  fontFamily: 'serif',
  lineHeight: 'normal',
  editorWidth: 'normal',
  speechLang: 'auto',
  speechLangMoved: true,
  dualEntry: false,
  autoInsertTranscript: false,
  showWordCount: true,
  showReadingTime: false,
  spellCheck: true,
  fullscreen: false,
  interfaceFont: 'default',
  editorOutline: true,
  dailyGoal: 0,
  typewriter: false,
  notifyToasts: true,
  notifyNative: true,
  notifyChime: true,
  lockOnBlur: false,
  closeAction: 'quit',
  lockOnHide: true,
  autoLockMinutes: 0,
  allowEditPastEntries: false,
  firstDayOfWeek: 0,
  vizMode: 'bars',
  vizColorScheme: 'theme',
  vizBarCount: 32,
  vizShowPeaks: true,
  transcriptionBackend: 'whisper',
  zenMode: false,
  globalTags: ['Personal', 'Work', 'Journal', 'Ideas'],
  hasCompletedOnboarding: true,
  ttsEngine: 'kokoro',
  ttsResourceProfile: 'balanced',
  ttsResourceUnlocked: false,
  ttsMaxThreads: 4,
  kokoroVoice: 'af_heart',
  kittenVoice: 'Leo',
  supertonicVoice: 'F1',
  ttsVoiceURI: '',
  ttsRate: 1.0,
  ttsPitch: 1.0,
  ttsVolume: 1.0,
  transcriptionModel: 'Xenova/whisper-base',
  transcriptionTask: 'transcribe',
  transcriptionResourceProfile: 'balanced',
  transcriptionResourceUnlocked: false,
  transcriptionMaxThreads: 4,
  micDeviceId: '',
  labsVideoEntries: false,
  videoPrivateOnly: true,
  videoEncrypt: true,
  videoMirror: true,
  videoCountdown: 3,
  videoCameraId: '',
  videoMicId: '',
  alphaSidebar: 100,
  alphaEditor: 100,
  alphaPanel: 100,
  glassBlur: false,
  glassBlurRadius: 12,
  // The paper ruling moved out of body's background and into this preset, so
  // the default has to name it or every existing install would silently lose
  // its ruled paper on upgrade. Picking "None" now really is bare paper.
  background: 'preset:ruled',
  bgFit: 'cover',
  bgPosition: 'center',
  bgDim: 0,
  bgBlur: 0,
  bgAccent: null,
  bgMaxImageMB: 25,
  bgMaxClipMB: 40,
  bgMaxClipSeconds: 0,
  bgMotionSpeed: 1,
  textBackdrop: true,
  screensaverClockBox: false,
  screensaverClockFont: 'match',
  readingMode: 'page',
  readingIncludesToday: false,
  bgMotion: true,
  slideshowIds: [],
  slideshowSeconds: 20,
  screensaverEnabled: false,
  screensaverMinutes: 5,
  screensaverClock: true,
};

export const SPEECH_LANGS = [
  { value: 'auto', label: 'Auto-Detect (Multilingual)' },
  { value: 'hi-en', label: 'Hinglish (Hindi + English)' },
  { value: 'en-US', label: 'English (US)' },
  { value: 'en-GB', label: 'English (UK)' },
  { value: 'en-AU', label: 'English (AU)' },
  { value: 'es-ES', label: 'Spanish (Spain)' },
  { value: 'es-MX', label: 'Spanish (Mexico)' },
  { value: 'fr-FR', label: 'French' },
  { value: 'de-DE', label: 'German' },
  { value: 'it-IT', label: 'Italian' },
  { value: 'pt-BR', label: 'Portuguese (BR)' },
  { value: 'pt-PT', label: 'Portuguese (PT)' },
  { value: 'ja-JP', label: 'Japanese' },
  { value: 'ko-KR', label: 'Korean' },
  { value: 'zh-CN', label: 'Chinese (Simplified)' },
  { value: 'zh-TW', label: 'Chinese (Traditional)' },
  { value: 'ar-SA', label: 'Arabic' },
  { value: 'hi-IN', label: 'Hindi' },
  { value: 'ru-RU', label: 'Russian' },
  { value: 'nl-NL', label: 'Dutch' },
  { value: 'sv-SE', label: 'Swedish' },
  { value: 'tr-TR', label: 'Turkish' },
];

export const VIZ_MODES: { value: VizMode; label: string }[] = [
  { value: 'bars',    label: 'Bars'    },
  { value: 'bricks',  label: 'Bricks'  },
  { value: 'columns', label: 'Columns' },
  { value: 'wave',    label: 'Wave'    },
  { value: 'scatter', label: 'Scatter' },
  { value: 'flame',   label: 'Flame'   },
  { value: 'pulse',   label: 'Pulse'   },
  { value: 'none',    label: 'None'    },
];

export const VIZ_COLOR_SCHEMES: { value: VizColorScheme; label: string }[] = [
  { value: 'theme',  label: 'Match the app theme' },
  { value: 'green',  label: 'Matrix Green'    },
  { value: 'amber',  label: 'Amber'           },
  { value: 'cyber',  label: 'Cyber Blue'      },
  { value: 'cotton', label: 'Cotton Candy'    },
  { value: 'mono',   label: 'Monochrome'      },
];

const clampAlpha = (n: number) =>
  Math.min(100, Math.max(MIN_SURFACE_ALPHA, Number.isFinite(n) ? n : 100)) / 100;

/**
 * Resolve the alpha baked into --card-bg for the active theme.
 *
 * Memoized by theme id: this runs on every slider drag, and the value only
 * changes when the theme does.
 */
const cardAlphaCache = new Map<string, number>();
function cardAlpha(root: HTMLElement): number {
  const theme = root.dataset.theme || 'default';
  const cached = cardAlphaCache.get(theme);
  if (cached !== undefined) return cached;
  const raw = getComputedStyle(root).getPropertyValue('--card-bg');
  const m = raw.match(/rgba?\([^)]*?[\s,]([\d.]+)\s*\)/);
  // A theme whose --card-bg has no fourth component is fully opaque.
  const parsed = m ? Math.min(1, Math.max(0, Number(m[1]))) : 1;
  const value = Number.isFinite(parsed) ? parsed : 1;
  cardAlphaCache.set(theme, value);
  return value;
}

/**
 * Resolve any font choice to a CSS stack.
 *
 * Three kinds, in order of how specific they are: an installed family the user
 * picked, one of the built-in stacks, or an imported file whose id doubles as
 * its FontFace family name. Shared by the editor and the screensaver clock so
 * the two cannot drift apart.
 */
/** What the interface is set in when nothing has been chosen. Matches body. */
export const APP_FONT_STACK = '"Aptos", "Segoe UI", system-ui, sans-serif';

/**
 * The stack for the interface font setting.
 *
 * Falls back to the app stack rather than to Georgia: a missing interface font
 * should look like the app, not like the writing surface.
 */
export function resolveInterfaceFont(id: string): string {
  if (!id || id === 'default') return APP_FONT_STACK;
  const installed = systemFamilyOf(id);
  if (installed) return `${cssFontFamily(installed)}, ${APP_FONT_STACK}`;
  return FONT_FAMILIES[id] || `${cssFontFamily(id)}, ${APP_FONT_STACK}`;
}

/** What headings are set in when nothing has been chosen. The Georgia the app
 *  has always used, so an untouched install is unchanged. */
export const DISPLAY_FONT_STACK = '"Georgia", "Cambria", serif';

/**
 * v0.8.8 - the display role: headings, brand marks, the date above an entry,
 * the screensaver clock.
 *
 * This app has three font roles and only ever declared two. The editor font is
 * the writing surface, the interface font is controls and chrome, and Georgia
 * was a display face hardcoded into fifteen stylesheet rules — which is why
 * setting the interface font did nothing to the date heading.
 *
 * It is derived rather than chosen. 'default' keeps Georgia, so nobody's app
 * changes for free; any other interface font is a deliberate act, and the
 * display face follows it. A third font picker would be one control too many
 * for a distinction most people do not want to make.
 */
export function resolveDisplayFont(id: string): string {
  if (!id || id === 'default') return DISPLAY_FONT_STACK;
  return resolveInterfaceFont(id);
}

export function resolveFontStack(id: string): string {
  const installed = systemFamilyOf(id);
  if (installed) return `${cssFontFamily(installed)}, "Georgia", "Cambria", serif`;
  return FONT_FAMILIES[id] || `${cssFontFamily(id)}, "Georgia", "Cambria", serif`;
}

/** Write the transparency CSS vars onto <html>, where the theme palette lives. */
function applySurface(settings: Settings) {
  const root = document.documentElement;
  root.style.setProperty('--alpha-sidebar', String(clampAlpha(settings.alphaSidebar)));
  root.style.setProperty('--alpha-editor', String(clampAlpha(settings.alphaEditor)));
  root.style.setProperty('--alpha-panel', String(clampAlpha(settings.alphaPanel)));
  const radius = Math.min(40, Math.max(0, settings.glassBlurRadius || 0));
  root.style.setProperty('--glass-blur', settings.glassBlur ? `${radius}px` : '0px');

  // v0.8.1 - readability scrim. Derived here rather than in CSS because
  // dividing by a variable is not reliably supported, and because riding the
  // same path as the alphas means a drag writes both in one pass and the two
  // can never drift apart.
  // No wallpaper means nothing can bleed through, so no pads. Without this
  // gate the baked --card-bg alpha alone would scrim every surface even on a
  // plain paper background: a visible change for no benefit.
  const kind = wallpaperKind(settings.background);
  // The backdrop is a readability aid, not a requirement. Someone who can read
  // their own wallpaper fine should be able to have it.
  const hasWallpaper = kind !== 'none' && settings.textBackdrop !== false;
  const target = scrimTargetFor(root.dataset.theme, kind);
  const card = hasWallpaper ? cardAlpha(root) : 1;
  const surfaceScrim = (alpha: number) =>
    hasWallpaper ? scrimAlpha(effectiveAlpha(clampAlpha(alpha), card), target) : 0;
  const scrims: Array<[string, number]> = [
    ['--scrim-editor', surfaceScrim(settings.alphaEditor)],
    ['--scrim-sidebar', surfaceScrim(settings.alphaSidebar)],
    ['--scrim-panel', surfaceScrim(settings.alphaPanel)],
  ];
  for (const [name, value] of scrims) {
    root.style.setProperty(name, value === 0 ? '0' : value.toFixed(3));
  }
  // One flag so the stylesheet can skip every scrim rule when nothing needs
  // one, exactly as data-glassy does for the transparency rules. Leaving it
  // set on a solid surface would keep painting pads behind text for no reason.
  if (scrims.some(([, v]) => v > 0)) root.dataset.scrim = 'on';
  else delete root.dataset.scrim;

  // A flag for "any surface is see-through", so the stylesheet can stop chrome
  // *inside* a translucent panel from painting its own pale layer on top. Three
  // stacked 50% whites composite to nearly solid white, which is what drained
  // the colour out of the editor. Solid keeps every rule it always had.
  const glassy = [settings.alphaSidebar, settings.alphaEditor, settings.alphaPanel]
    .some(v => clampAlpha(v) < 1);
  if (glassy) root.dataset.glassy = 'true';
  else delete root.dataset.glassy;
}

// ── Credential guard ─────────────────────────────────────────────────────────
// Settings persist as plain JSON to localStorage (and flow into UI state), so
// credential-like fields must never survive a save/load round trip. API keys
// belong exclusively to services/apiKeys.ts; this strip is defense in depth so
// a stray `apiKey`-style field can never silently leak into storage, backups,
// or diagnostics. Exported for tests.
export const CREDENTIAL_FIELD_PATTERN =
  /api[-_]?key|secret|token|password|credential|private[-_]?key|bearer|authorization/i;

export function stripCredentialFields<T extends Record<string, unknown>>(input: T): T {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(input)) {
    if (CREDENTIAL_FIELD_PATTERN.test(key)) continue;
    out[key] = value;
  }
  return out as T;
}

/** Pocket TTS was removed (unstable under WebView2) — land its users on Kokoro. */
function migrateLegacyEngines(settings: Settings): Settings {
  if ((settings as { ttsEngine?: string }).ttsEngine === 'pocket') {
    return { ...settings, ttsEngine: 'kokoro' };
  }
  return settings;
}

/** Every migration, in order. One call site so a new one cannot be added to
 *  the primary path and forgotten on the legacy-key path. */
const migrate = (s: Settings): Settings => migrateLegacyEngines(s);

/**
 * v0.9.3 - English was the default recognition language, and Whisper was told
 * so. Every other language came out as English-sounding nonsense. Nobody can
 * tell a default from a choice in old settings, so en-US moves to auto, once.
 * Auto hears English as English, and whoever picks it again keeps it.
 */
function read(raw: string): Settings {
  const saved = stripCredentialFields(JSON.parse(raw)) as Partial<Settings>;
  const old = saved.speechLang === 'en-US' && !saved.speechLangMoved;
  return migrate({ ...DEFAULTS, ...saved, ...(old ? { speechLang: 'auto' } : {}), speechLangMoved: true });
}

export const settingsService = {
  load(): Settings {
    try {
      const raw = localStorage.getItem(KEY);
      if (raw) return read(raw);
      const legacy = localStorage.getItem('chronicle.settings');
      if (legacy) return read(legacy);
      const dualEntry = localStorage.getItem('chronicle.dualEntry') === 'true';
      return { ...DEFAULTS, dualEntry };
    } catch {
      return { ...DEFAULTS };
    }
  },

  save(settings: Settings) {
    // Strip before serializing: even if a credential field ever sneaks onto
    // the Settings object by mistake, it must not reach persistent storage.
    localStorage.setItem(KEY, JSON.stringify(stripCredentialFields(settings)));
  },

  apply(settings: Settings) {
    const root = document.documentElement;
    root.style.setProperty('--editor-font-size', FONT_SIZES[settings.fontSize]);
    // Escaped, not interpolated raw. A family name reaches this declaration
    // from a custom font import and, from 0.8.1, from the OS font list, where
    // the string is whatever the font's author chose to call it.
    const fontValue = resolveFontStack(settings.fontFamily);
    root.style.setProperty('--editor-font-family', fontValue);
    // v0.8.5 - the interface itself. Everything outside the writing surface
    // reads this through body.
    root.style.setProperty('--app-font-family', resolveInterfaceFont(settings.interfaceFont));
    root.style.setProperty('--display-font-family', resolveDisplayFont(settings.interfaceFont));
    root.style.setProperty('--editor-line-height', LINE_HEIGHTS[settings.lineHeight]);

    /*
     * The screensaver clock.
     *
     * v0.8.2 shipped 'match' meaning the *editor* font. That was the wrong
     * default: someone who sets the interface font to a sans and then sees a
     * serif clock has no way to know the clock is quietly tracking a writing
     * font they never touched, and "the app's font" is what almost anyone
     * means. 0.8.8 first added a separate 'interface' option and left the
     * default alone, which just moved the confusion into a second dropdown.
     *
     * 'match' means the interface font now. The editor font is still available,
     * as an option that says so. 'interface' stays accepted because the build
     * that introduced it may have written it into someone's settings or Look.
     */
    const clockChoice = settings.screensaverClockFont || 'match';
    const clockFont =
      clockChoice === 'match' || clockChoice === 'interface'
        ? resolveInterfaceFont(settings.interfaceFont)
        : clockChoice === 'editor' ? fontValue
        : resolveFontStack(clockChoice);
    root.style.setProperty('--screensaver-font', clockFont);
    if (settings.screensaverClockBox) root.dataset.clockBox = 'on';
    else delete root.dataset.clockBox;

    // v0.8.8 - a multiplier on animation duration, so one number reaches every
    // animated wallpaper. Clamped here as well as in the Look validator: this
    // value divides a duration, and 0 would mean an infinite one.
    const motionSpeed = Math.min(3, Math.max(0.25, settings.bgMotionSpeed || 1));
    root.style.setProperty('--bg-motion-speed', String(motionSpeed));
    // Fluid, not fixed: a hard 680px left the writing surface using 42% of the
    // column on a 1920 monitor, with a 300px gutter either side. The floors are
    // the old fixed values, so no window ends up narrower than before; the
    // ceilings are the real constraint, since line length is a readability
    // limit rather than a layout one.
    // The writing surface takes the column it is given. It used to be pinned at
    // 680px, which on a wide monitor meant a narrow strip of paper floating in
    // the middle of an empty workspace. The ceilings only stop a line of text
    // from becoming unreadably long on a very wide screen.
    const widths: Record<EditorWidth, string> = {
      normal: 'min(100%, 1100px)',
      wide:   'min(100%, 1500px)',
      full:   '100%',
    };
    root.style.setProperty('--editor-max-width', widths[settings.editorWidth]);
    applySurface(settings);
  },

  /** v0.8.0 — push the transparency knobs without re-applying fonts,
   *  so slider drags stay cheap. */
  applySurface(settings: Settings) {
    applySurface(settings);
  },

  applyFontSize(size: FontSize) {
    document.documentElement.style.setProperty('--editor-font-size', FONT_SIZES[size]);
  },
};
