// ─────────────────────────────────────────────────────────────────────────────
// v0.7.5 — pure tag operations (rename / merge / usage counts).
//
// These are pure functions over the entry array: no I/O, no persistence. The
// store action (useChronicleStore.renameTag / mergeTags) wraps them with a
// pre-op snapshot + durable write. Keeping the logic pure makes the dedupe /
// case-rename edge cases exhaustively unit-testable.
// ─────────────────────────────────────────────────────────────────────────────

import type { Entry } from '../types';

export type TagUsage = { tag: string; count: number };

/** Distinct tags across all entries with their usage counts, busiest first. */
export function tagUsageCounts(entries: Entry[]): TagUsage[] {
  const counts = new Map<string, number>();
  for (const e of entries) {
    for (const t of e.tags) counts.set(t, (counts.get(t) ?? 0) + 1);
  }
  return [...counts.entries()]
    .map(([tag, count]) => ({ tag, count }))
    .sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag));
}

/** Remove duplicate strings, preserving first-seen order (case-sensitive). */
function dedupe(tags: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const t of tags) {
    if (!seen.has(t)) { seen.add(t); out.push(t); }
  }
  return out;
}

export type TagRewriteResult = { entries: Entry[]; changed: number };

/**
 * Rename every occurrence of `from` to `to` across all entries. Case-sensitive
 * match (so `work` → `Work` is a valid case-only fix). If an entry already has
 * `to`, the rename de-duplicates rather than producing a doubled tag. Unchanged
 * entries keep their object identity (so React/memoization is preserved).
 */
export function applyTagRename(entries: Entry[], from: string, to: string): TagRewriteResult {
  const target = to.trim();
  if (!from || !target || from === target) return { entries, changed: 0 };
  return rewrite(entries, new Map([[from, target]]));
}

/**
 * Merge multiple source tags into a single target tag across all entries.
 * Sources equal to the target are ignored. De-dupes within each entry.
 */
export function applyTagMerge(entries: Entry[], sources: string[], target: string): TagRewriteResult {
  const dest = target.trim();
  if (!dest) return { entries, changed: 0 };
  const map = new Map<string, string>();
  for (const s of sources) {
    if (s && s !== dest) map.set(s, dest);
  }
  if (map.size === 0) return { entries, changed: 0 };
  return rewrite(entries, map);
}

const nowIso = () => new Date().toISOString();

function rewrite(entries: Entry[], map: Map<string, string>): TagRewriteResult {
  let changed = 0;
  const next = entries.map((e) => {
    if (!e.tags.some((t) => map.has(t))) return e;
    const renamed = dedupe(e.tags.map((t) => map.get(t) ?? t));
    // Skip the rewrite if it produced an identical tag list (e.g. renaming a
    // tag the entry doesn't actually carry after dedupe).
    if (renamed.length === e.tags.length && renamed.every((t, i) => t === e.tags[i])) {
      return e;
    }
    changed++;
    return { ...e, tags: renamed, updatedAt: nowIso() };
  });
  return changed ? { entries: next, changed } : { entries, changed: 0 };
}
