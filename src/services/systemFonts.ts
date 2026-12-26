import { invoke } from '@tauri-apps/api/core';

// src/services/systemFonts.ts
/**
 * v0.8.1 - installed font families.
 *
 * The Windows registry lists one entry per font FILE, so a single family
 * arrives four or more times with style suffixes attached, wrapped in a
 * file-type tag. This turns roughly 486 entries into roughly 150 families.
 */

/** Style words that appear as suffixes on a registry entry. */
const STYLE_WORDS = new Set([
  'bold', 'italic', 'oblique', 'light', 'regular', 'medium', 'semibold',
  'demibold', 'black', 'heavy', 'thin', 'condensed', 'expanded', 'narrow',
]);

/** Peel every trailing style word, returning the bare stem. */
function stemOf(name: string): string {
  let current = name;
  for (;;) {
    const words = current.split(/\s+/);
    if (words.length < 2) return current;
    if (!STYLE_WORDS.has(words[words.length - 1].toLowerCase())) return current;
    current = words.slice(0, -1).join(' ');
  }
}

export function normalizeFontNames(raw: string[]): string[] {
  const base: string[] = [];
  for (const entry of raw) {
    const withoutTag = entry.replace(/\s*\([^)]*\)\s*$/, '').trim();
    if (!withoutTag) continue;
    // One file can serve several families, listed with an ampersand.
    for (const part of withoutTag.split('&')) {
      const name = part.trim();
      if (name) base.push(name);
    }
  }

  const present = new Set(base);

  // Count how many distinct entries reduce to each stem.
  //
  // The first rule tried here was "only fold when the stem exists as its own
  // entry". Run against a real registry (486 entries on the development
  // machine) that leaves dozens of duplicates, because most families never
  // register a bare name: the regular weight is registered as "Orbitron
  // Regular", so "Orbitron" is not present and none of its five weights fold.
  //
  // Sharing is the better signal. Several entries reducing to one stem means
  // those are weights of one family. A stem reached by exactly one entry means
  // the style word is part of the name, which is why Rage Italic, Vivaldi
  // Italic, Magneto Bold and Rockwell Extra Bold survive intact: each is the
  // only entry with its stem, and each really is the family's name.
  const stemCount = new Map<string, number>();
  for (const name of present) {
    const stem = stemOf(name);
    if (stem !== name) stemCount.set(stem, (stemCount.get(stem) ?? 0) + 1);
  }

  const families = new Set<string>();
  for (const name of present) {
    const stem = stemOf(name);
    const shared = (stemCount.get(stem) ?? 0) > 1 || present.has(stem);
    if (shared) { families.add(stem); continue; }
    // "Regular" is the default-weight label, never part of a family name, so
    // it comes off even when nothing shares the stem. Cascadia Code is exactly
    // this case: it ships as one variable font registered as "Cascadia Code
    // Regular", so sharing never fires and the app's own mono default would
    // otherwise appear in the picker under a name nobody calls it.
    families.add(/\sregular$/i.test(name) ? name.replace(/\s+regular$/i, '') : name);
  }

  return [...families].sort((a, b) => a.localeCompare(b));
}

/**
 * `system:<Family>` is how a chosen installed font is stored, tagged the same
 * way backgrounds tag `preset:` and `custom:`. Three distinguishable kinds is
 * what lets a Look serialize a font choice later without guessing.
 */
export function systemFamilyOf(fontFamily: string): string | null {
  if (typeof fontFamily !== 'string' || !fontFamily.startsWith('system:')) return null;
  const family = fontFamily.slice('system:'.length).trim();
  return family || null;
}

let cache: string[] | null = null;

/**
 * Ask the OS what is installed, once per session.
 *
 * The answer does not change while the app is open and the call crosses the
 * Tauri bridge, so it is cached. An empty list is the honest answer in browser
 * development and on platforms where the command is not implemented yet; the
 * picker hides itself rather than showing an empty box that looks broken.
 */
export async function loadSystemFonts(): Promise<string[]> {
  if (cache) return cache;
  try {
    const raw = await invoke<string[]>('list_system_fonts');
    cache = normalizeFontNames(raw);
  } catch {
    cache = [];
  }
  return cache;
}
