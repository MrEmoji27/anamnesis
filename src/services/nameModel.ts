// v0.9.0 - names, as plain data: the rules for what a name is and what a
// mention of one means. No storage, no React; everything here is pure.
import type { DiaryName, NameKind } from '../types';

export const MAX_LABEL = 80;

export function toKind(v: unknown): NameKind {
  return v === 'place' || v === 'topic' ? v : 'person';
}

export function cleanLabel(raw: string): string {
  return raw.replace(/\s+/g, ' ').trim().slice(0, MAX_LABEL);
}

export function newNameId(): string {
  return `n_${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`;
}

/** A name from untrusted JSON (the browser store, later a backup), or null. */
export function normalizeName(raw: unknown, diaryId: string): DiaryName | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const id = typeof r.id === 'string' ? r.id : '';
  const label = typeof r.label === 'string' ? cleanLabel(r.label) : '';
  if (!id || !label) return null;
  const now = new Date().toISOString();
  return {
    id,
    diaryId,
    label,
    kind: toKind(r.kind),
    mergedInto: typeof r.mergedInto === 'string' && r.mergedInto ? r.mergedInto : null,
    createdAt: typeof r.createdAt === 'string' ? r.createdAt : now,
    updatedAt: typeof r.updatedAt === 'string' ? r.updatedAt : now,
  };
}

export function indexNames(names: DiaryName[]): Map<string, DiaryName> {
  return new Map(names.map(n => [n.id, n]));
}

/**
 * The name a mention of `id` means now, following merges. A pointer to a name
 * that is gone stops where it is; a loop stops at the first name seen twice.
 */
export function resolveName(byId: ReadonlyMap<string, DiaryName>, id: string): DiaryName | null {
  let cur = byId.get(id);
  if (!cur) return null;
  const seen = new Set([cur.id]);
  while (cur.mergedInto) {
    const next = byId.get(cur.mergedInto);
    if (!next) break;
    if (seen.has(next.id)) return next;
    seen.add(next.id);
    cur = next;
  }
  return cur;
}

/** The words a mention of `id` shows now, or null when the name is gone or locked. */
export function labelIn(byId: ReadonlyMap<string, DiaryName>, id: string): string | null {
  const n = resolveName(byId, id);
  return n && !n.locked ? n.label : null;
}

/** Names that can be picked: not merged away, not locked. */
export function activeNames(names: DiaryName[]): DiaryName[] {
  return names.filter(n => !n.mergedInto && !n.locked);
}
