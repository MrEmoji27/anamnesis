/**
 * v0.8.9 — where you were in Settings, so reopening puts you back there.
 *
 * The tab already survived a close: the modal stays mounted and returns null
 * rather than unmounting, so its `useState` outlives the dialog. What did not
 * survive is the SCROLL, because the body element itself is gone while the
 * modal renders nothing, and a DOM node takes its `scrollTop` with it.
 *
 * ## Scroll is remembered per tab, not once
 *
 * One shared number means switching from the bottom of Appearance to Security
 * lands you halfway down Security for no reason you could explain. Each tab
 * keeps its own offset and starts at the top until you have actually scrolled
 * it.
 *
 * ## Why it is on disk rather than in a ref
 *
 * A ref would cover the close-and-reopen the request was about and lose the
 * place on every restart, which is the same annoyance one day later. It is one
 * small key, and `DataStoragePanel.keys.test.ts` will fail the build if it is
 * not declared in the storage panel — so a key added here cannot quietly go
 * undisclosed.
 *
 * Everything here is pure apart from the two localStorage calls at the bottom,
 * which is what lets the merging and clamping rules be tested without a DOM.
 */

export const SETTINGS_PLACE_KEY = 'anamnesis.settingsPlace';

/** Beyond this a remembered offset is treated as junk rather than restored. */
const MAX_SCROLL = 1_000_000;

/** How many tabs' offsets to keep. There are eleven; this is not a cache. */
const MAX_TABS = 24;

export type SettingsPlace = {
  /** The tab that was open, or '' when nothing has been chosen yet. */
  tab: string;
  /** Scroll offset per tab id. Absent means "top". */
  scroll: Record<string, number>;
};

export const NO_PLACE: SettingsPlace = { tab: '', scroll: {} };

/**
 * Parse what was stored, treating anything unexpected as "no place".
 *
 * This runs on every open, on data a previous version wrote, so it refuses
 * rather than throws: a settings modal that will not open because one number
 * in localStorage is a string would be a bad trade for remembering a scroll
 * position.
 */
export function readPlace(raw: string | null | undefined): SettingsPlace {
  if (!raw) return NO_PLACE;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return NO_PLACE;
  }
  if (!parsed || typeof parsed !== 'object') return NO_PLACE;

  const obj = parsed as Partial<SettingsPlace>;
  const tab = typeof obj.tab === 'string' ? obj.tab : '';
  const scroll: Record<string, number> = {};
  if (obj.scroll && typeof obj.scroll === 'object') {
    for (const [key, value] of Object.entries(obj.scroll)) {
      if (typeof value !== 'number' || !Number.isFinite(value)) continue;
      if (value <= 0 || value > MAX_SCROLL) continue;
      scroll[key] = Math.round(value);
    }
  }
  return { tab, scroll };
}

/** Record that `tab` is open, without disturbing any remembered offsets. */
export function withTab(place: SettingsPlace, tab: string): SettingsPlace {
  return { ...place, tab };
}

/**
 * Record a scroll offset for one tab.
 *
 * Zero deletes the entry rather than storing it: "at the top" is the default,
 * and an explicit 0 for every tab ever visited is a growing record of nothing.
 */
export function withScroll(place: SettingsPlace, tab: string, top: number): SettingsPlace {
  if (!tab) return place;
  const scroll = { ...place.scroll };
  const rounded = Number.isFinite(top) ? Math.round(top) : 0;

  if (rounded <= 0 || rounded > MAX_SCROLL) delete scroll[tab];
  else scroll[tab] = rounded;

  // Oldest-first eviction by insertion order, which is what object key order
  // gives us here and is good enough for a list that should never reach 24.
  const keys = Object.keys(scroll);
  for (const key of keys.slice(0, Math.max(0, keys.length - MAX_TABS))) delete scroll[key];

  return { ...place, scroll };
}

/** The offset to restore for a tab. Always a number, always sane. */
export function scrollFor(place: SettingsPlace, tab: string): number {
  const value = place.scroll[tab];
  return typeof value === 'number' && value > 0 ? value : 0;
}

/**
 * The tab to open, given what is remembered and what actually exists.
 *
 * A remembered tab that this build no longer has falls back rather than opening a blank panel.
 */
export function tabToOpen<T extends string>(place: SettingsPlace, available: readonly T[], fallback: T): T {
  return (available as readonly string[]).includes(place.tab) ? (place.tab as T) : fallback;
}

// ── The two impure lines ────────────────────────────────────────────────────

export function loadPlace(): SettingsPlace {
  try {
    return readPlace(localStorage.getItem(SETTINGS_PLACE_KEY));
  } catch {
    return NO_PLACE;
  }
}

export function savePlace(place: SettingsPlace): void {
  try {
    localStorage.setItem(SETTINGS_PLACE_KEY, JSON.stringify(place));
  } catch {
    // A full or blocked localStorage must not break closing a dialog.
  }
}
