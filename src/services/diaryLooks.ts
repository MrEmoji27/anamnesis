/**
 * Per-diary look overrides.
 *
 * A sparse map keyed by diary id. A diary absent from the map follows the
 * global look. The map is stored under its own key so it can be cleared,
 * inspected, and pruned independently of the global look shelf.
 */
import { captureLook, LOOK_FIELDS, Look, patchFor, sanitizeLook } from './looks';
import type { CustomTheme } from './customTheme';
import { settingsService, type Settings } from './settingsService';
import { themeService } from './themeService';

const STORE_KEY = 'anamnesis.diaryLooks';

/** Load the raw map, sanitise each entry, and drop the ones that fail. */
function loadMap(): Record<string, Look> {
  try {
    const raw = localStorage.getItem(STORE_KEY);
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const map = parsed as Record<string, unknown>;
    const out: Record<string, Look> = {};
    for (const [diaryId, value] of Object.entries(map)) {
      const sanitized = sanitizeLook(value);
      if (sanitized) out[diaryId] = sanitized;
    }
    return out;
  } catch {
    return {};
  }
}

/** Write the map, swallowing any storage error. */
function saveMap(map: Record<string, Look>): void {
  try {
    localStorage.setItem(STORE_KEY, JSON.stringify(map));
  } catch {
    // Storage can be full or blocked. Losing the write is acceptable; the
    // session continues with the in-memory state.
  }
}

export const diaryLooksStorage = {
  /** Load the entire per-diary look map. */
  load(): Record<string, Look> {
    return loadMap();
  },

  /** Replace the entire map. */
  save(map: Record<string, Look>): void {
    saveMap(map);
  },

  /** Get one diary's own look, or null when it follows the global look. */
  get(diaryId: string): Look | null {
    const map = loadMap();
    return map[diaryId] ?? null;
  },

  /** Give a diary its own look. Returns the updated map. */
  set(diaryId: string, look: Look): Record<string, Look> {
    const map = loadMap();
    map[diaryId] = look;
    saveMap(map);
    return map;
  },

  /** Return a diary to following the global look. Returns the updated map. */
  clear(diaryId: string): Record<string, Look> {
    const map = loadMap();
    if (diaryId in map) {
      delete map[diaryId];
      saveMap(map);
    }
    return map;
  },
};

/**
 * Resolve the effective look for a diary.
 *
 * Returns the diary's own look when it has one; otherwise the global look.
 * Neither argument is mutated.
 */
export function resolveLook(diaryId: string, globalLook: Look): Look {
  const own = diaryLooksStorage.get(diaryId);
  return own ?? globalLook;
}

/** Whether this diary has a look of its own. */
export function hasOwnLook(diaryId: string): boolean {
  return diaryLooksStorage.get(diaryId) !== null;
}

/**
 * Drop looks belonging to diaries that no longer exist.
 *
 * Returns the ids that were removed, so a caller can log or test what it
 * cleaned.
 */
export function pruneOrphans(liveDiaryIds: string[]): string[] {
  const map = loadMap();
  const liveSet = new Set(liveDiaryIds);
  const removed: string[] = [];
  for (const diaryId of Object.keys(map)) {
    if (!liveSet.has(diaryId)) {
      delete map[diaryId];
      removed.push(diaryId);
    }
  }
  if (removed.length) saveMap(map);
  return removed;
}
/**
 * The shared look: what a diary sees when it has none of its own.
 *
 * Read from storage rather than from whatever settings are in memory. Those
 * settings are the look of the diary currently on screen, and if that diary has
 * one of its own, using it here hands the next diary the previous one's look.
 */
export function globalLook(customThemes: CustomTheme[] = []): Look {
  return captureLook('global', settingsService.load(), themeService.load(), customThemes);
}

/**
 * The settings patch and theme a diary should be shown with.
 *
 * Returns a patch rather than applying anything, so the caller stays in charge
 * of the theme service and this stays testable without a DOM to paint into.
 */
export function applyResolvedLook(
  diaryId: string, customThemes: CustomTheme[] = [],
): { settings: Partial<Settings>; theme: string } {
  const look = resolveLook(diaryId, globalLook(customThemes));
  return { settings: patchFor(look), theme: look.theme };
}

/**
 * Record an appearance change against whichever look is in force.
 *
 * A diary with no look of its own is looking at the global one, so that is what
 * the sliders edit, and every other following diary changes with it. Giving
 * this diary its own look the moment a slider moved would make state nobody
 * asked for and leave nothing following the global after a while.
 *
 * Returns which target it wrote, so the caller can say so on screen.
 */
export function writeAppearance(
  diaryId: string,
  patch: Partial<Settings>,
  _current: { settings: Settings; theme: string; customThemes: CustomTheme[] },
  theme?: string,
): 'global' | 'diary' {
  const own = diaryLooksStorage.get(diaryId);
  if (!own) return 'global';

  const lookPatch = Object.fromEntries(
    Object.entries(patch).filter(([k]) => (LOOK_FIELDS as readonly string[]).includes(k)),
  );
  const themeChanged = theme !== undefined && theme !== own.theme;
  if (!Object.keys(lookPatch).length && !themeChanged) return 'diary';

  diaryLooksStorage.set(diaryId, {
    ...own,
    theme: themeChanged ? theme : own.theme,
    settings: { ...own.settings, ...lookPatch } as Look['settings'],
  });
  return 'diary';
}
