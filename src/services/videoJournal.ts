// ─────────────────────────────────────────────────────────────────────────────
// v0.8.7 — the journal.
//
// A pass that encrypts files records what it intends to do before doing any of
// it. That is the answer to "a diary that reports itself as locked must not
// have plaintext clips sitting beside it": across a crash, the only way to keep
// that promise is to have written the intent down first.
//
// The file lives beside the videos, at <videos>/<diaryId>/journal.json.
// ─────────────────────────────────────────────────────────────────────────────

import { isVideoFileStore } from './videoStore';

export type JournalOp = 'encrypt' | 'decrypt' | 'migrate';

export type Journal = {
  version: 1;
  op: JournalOp;
  diaryId: string;
  startedAt: string;
  /** Every file the pass intends to touch, decided before it starts. */
  files: string[];
  /** Those it has finished. `files` minus `done` is what a resume picks up. */
  done: string[];
  /** The copies folder at the time the pass started, so a resume can still
   *  delete the plaintext copies of what it has just locked. */
  copiesDir: string;
};

const JOURNAL_FILE = 'journal.json';
const OPS: JournalOp[] = ['encrypt', 'decrypt', 'migrate'];

export function newJournal(
  op: JournalOp, diaryId: string, files: string[], copiesDir: string, now = new Date(),
): Journal {
  return {
    version: 1, op, diaryId,
    startedAt: now.toISOString(),
    files: [...files], done: [], copiesDir,
  };
}

export function pending(j: Journal): string[] {
  const done = new Set(j.done);
  return j.files.filter(f => !done.has(f));
}

/** Idempotent, and it ignores a name that was never planned — a resumed pass
 *  redoing a file must not be able to corrupt its own record of the work. */
export function markDone(j: Journal, name: string): Journal {
  if (!j.files.includes(name) || j.done.includes(name)) return j;
  return { ...j, done: [...j.done, name] };
}

export function isFinished(j: Journal): boolean {
  return pending(j).length === 0;
}

/** Never trust a file on disk. Anything unusable is null rather than half-read,
 *  because a half-read plan would leave files nobody knows to finish. */
export function normalizeJournal(raw: unknown): Journal | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  if (r.version !== 1) return null;
  if (typeof r.op !== 'string' || !OPS.includes(r.op as JournalOp)) return null;
  if (typeof r.diaryId !== 'string' || !r.diaryId) return null;
  const strings = (v: unknown) =>
    Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
  return {
    version: 1,
    op: r.op as JournalOp,
    diaryId: r.diaryId,
    startedAt: typeof r.startedAt === 'string' ? r.startedAt : '',
    files: strings(r.files),
    done: strings(r.done),
    copiesDir: typeof r.copiesDir === 'string' ? r.copiesDir : '',
  };
}

async function core() {
  return import('@tauri-apps/api/core');
}

export async function readJournal(diaryId: string): Promise<Journal | null> {
  if (!isVideoFileStore()) return null;
  try {
    const { invoke } = await core();
    const buf = await invoke<ArrayBuffer>('video_read', { diaryId, filename: JOURNAL_FILE });
    return normalizeJournal(JSON.parse(new TextDecoder().decode(new Uint8Array(buf))));
  } catch {
    return null; // no journal is the ordinary case, not an error
  }
}

export async function writeJournal(diaryId: string, j: Journal): Promise<void> {
  if (!isVideoFileStore()) return;
  const { invoke } = await core();
  const bytes = new TextEncoder().encode(JSON.stringify(j));
  await invoke('video_write', bytes, {
    headers: { 'x-diary-id': diaryId, 'x-filename': JOURNAL_FILE },
  });
}

export async function clearJournal(diaryId: string): Promise<void> {
  if (!isVideoFileStore()) return;
  const { invoke } = await core();
  await invoke('video_delete', { diaryId, filename: JOURNAL_FILE }).catch(() => {});
}
