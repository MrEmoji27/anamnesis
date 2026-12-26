import type { AudioNote, DiaryName, Entry, Expense, ExpenseBudget, MediaItem, RecurringExpense, Todo } from '../types';
import { audioStorage, mediaStorage } from './mediaStorage';
import { todosForBackup } from './todoService';
import { namesForBackup } from './names';
import { expensesForBackup } from './expenseService';
import { APP_VERSION } from '../version';
import { DOCUMENT_VERSION, deserializeDocument } from '../document/model';
import { decryptString, encryptString, isEncryptedContainer } from './cryptoService';
import { downloadText } from './download';
import { getDataKey, hasEncryption } from './diaryEncryption';
import { diaryService } from './diaryService';
import { isDiaryKeyContainer, openWithDataKey, openWithSecret, parseDiaryKeyContainer, sealWithDiaryKey } from './diaryKeyContainer';
import type { SkippedVideo } from './videoRecords';

// ─────────────────────────────────────────────────────────────────────────────
// Backup format (v4)
//
// A v4 backup is COMPLETE: it includes entries (with their block documents,
// v0.7.0), audio note metadata, media items AND the audio blobs from
// IndexedDB. It may optionally be wrapped in an encrypted container
// (cryptoService) — same single portable .json file either way.
// Earlier formats are still accepted on restore:
//   v1 — { version: 1, entries, audioNotes }                (old "full backup")
//   v2 — { schemaVersion: 2, entries, audioNotes, media }   (old cloud export;
//        previously REJECTED by restore — that was a bug)
//   v3 — v4 minus documents
// ─────────────────────────────────────────────────────────────────────────────

export type FullBackup = {
  version: 4;
  /** Block-document schema carried by entries in this backup. */
  documentVersion: typeof DOCUMENT_VERSION;
  appVersion: string;
  exportedAt: string;
  diaryId: string;
  diaryName: string;
  entries: Entry[];
  audioNotes: AudioNote[];
  media: MediaItem[];
  audioBlobs: Record<string, string>; // audioNote.id -> dataUrl
  /** Planner tasks & goals (0.7.1). Absent in pre-0.7.1 backups. */
  todos?: Todo[];
  /** v0.8.6 - true when this diary's media could not be read, because the
   *  diary was locked. The entries are complete; the pictures are not here. */
  mediaUnavailable?: boolean;
  /** v0.8.7 - clips this backup names rather than carries, because embedding
   *  them would have put a several hundred megabyte string through
   *  JSON.stringify and lost the whole file. They are safe on disk; the
   *  storage panel says where. Absent when every clip fitted. */
  videosNotEmbedded?: SkippedVideo[];
  /** Expense tracker (0.7.9). Absent in earlier backups. */
  expenses?: Expense[];
  expenseBudgets?: ExpenseBudget[];
  expenseRecurring?: RecurringExpense[];
  /** v0.9.0 - the people, places and topics entries mention. Absent in earlier backups, and when there are none. */
  names?: DiaryName[];
};

export type ParsedBackup = {
  entries: Entry[];
  audioNotes: AudioNote[];
  media: MediaItem[];
  audioBlobs: Record<string, string>;
  /** Raw todo objects from the file; normalized by todoService on merge. */
  todos: Record<string, unknown>[];
  /** Raw expense-tracker objects; normalized by expenseService on merge. */
  expenses: Record<string, unknown>[];
  expenseBudgets: Record<string, unknown>[];
  expenseRecurring: Record<string, unknown>[];
  /** v0.9.0 - raw name objects; normalized by names.ts on merge. */
  names: Record<string, unknown>[];
  sourceInfo: string;
};

// ─────────────────────────────────────────────────────────────────────────────
// Normalization — never trust fields from a JSON file
// ─────────────────────────────────────────────────────────────────────────────

export function normalizeEntry(raw: Record<string, unknown>): Entry {
  const nowIso = new Date().toISOString();
  return {
    id:        typeof raw.id === 'string' && raw.id ? raw.id : crypto.randomUUID(),
    date:      typeof raw.date === 'string' ? raw.date : '',
    title:     typeof raw.title === 'string' ? raw.title : '',
    content:   typeof raw.content === 'string' ? raw.content : '',
    tags:      Array.isArray(raw.tags) ? (raw.tags as unknown[]).filter((t): t is string => typeof t === 'string') : [],
    bookmarked: raw.bookmarked === true,
    wordCount: typeof raw.wordCount === 'number' ? raw.wordCount : null,
    mood:      typeof raw.mood === 'string' ? raw.mood : null,
    summary:   typeof raw.summary === 'string' ? raw.summary : null,
    embedding: null,
    document:  normalizeDocument(raw.document),
    // v0.7.4 — preserve the rich-text storage fields so re-imported HTML entries
    // are NOT re-run through the markdown→HTML migration (which would escape the
    // already-HTML content into visible literal tags).
    documentFormat:  raw.documentFormat === 'html' || raw.documentFormat === 'md' ? raw.documentFormat : null,
    contentText:     typeof raw.contentText === 'string' ? raw.contentText : null,
    contentMdBackup: typeof raw.contentMdBackup === 'string' ? raw.contentMdBackup : null,
    kind:            raw.kind === 'video' ? 'video' : null, // video entries (Labs)
    createdAt: typeof raw.createdAt === 'string' ? raw.createdAt : nowIso,
    updatedAt: typeof raw.updatedAt === 'string' ? raw.updatedAt : nowIso,
  };
}

/** Validate an entry's block document from untrusted JSON; null if unusable. */
function normalizeDocument(raw: unknown): Entry['document'] {
  if (!raw || typeof raw !== 'object') return null;
  try {
    return deserializeDocument(JSON.stringify(raw));
  } catch {
    return null; // content remains the source of truth
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Content hash — dedupe by entry id AND content.
// FNV-1a over the fields a user would call "the same entry"; synchronous so
// mergeBackup stays pure.
// ─────────────────────────────────────────────────────────────────────────────

export function entryContentHash(e: Entry): string {
  const material = `${e.date}\u0000${e.title}\u0000${e.content}\u0000${[...e.tags].sort().join(',')}`;
  let hash = 0x811c9dc5;
  for (let i = 0; i < material.length; i++) {
    hash ^= material.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

export function normalizeAudioNote(raw: Record<string, unknown>): AudioNote {
  return {
    id:         typeof raw.id === 'string' && raw.id ? raw.id : crypto.randomUUID(),
    entryId:    typeof raw.entryId === 'string' ? raw.entryId : '',
    name:       typeof raw.name === 'string' ? raw.name : '',
    audioUrl:   typeof raw.audioUrl === 'string' ? raw.audioUrl : '',
    duration:   typeof raw.duration === 'number' ? raw.duration : 0,
    transcript: typeof raw.transcript === 'string' ? raw.transcript : null,
    segments:   Array.isArray(raw.segments) ? (raw.segments as AudioNote['segments']) : null,
    createdAt:  typeof raw.createdAt === 'string' ? raw.createdAt : new Date().toISOString(),
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// Build / download
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Thrown when a backup would be a booby trap rather than a backup.
 *
 * v0.8.9: entry text is sealed now, and a sealed row read without the key comes
 * back marked `locked` with empty text. Writing that into a backup produces a
 * file that looks complete, restores cleanly, and replaces every entry with a
 * blank. Media has a softer answer (`mediaUnavailable`, stated in the file)
 * because a backup missing its pictures is still worth having; a backup missing
 * its words is worse than no backup at all.
 */
export class LockedEntriesError extends Error {
  constructor(public readonly lockedIds: string[]) {
    super(
      `${lockedIds.length} sealed row${lockedIds.length === 1 ? '' : 's'} could not be read ` +
      '(entries, voice notes, or both) — unlock this diary before backing it up, or the backup ' +
      'would contain blanks where the words are.',
    );
    this.name = 'LockedEntriesError';
  }
}

export async function buildFullBackup(
  diaryId: string,
  diaryName: string,
  entries: Entry[],
  audioNotes: AudioNote[],
): Promise<FullBackup> {
  // Before anything else. The old comment below reads "the words are the
  // diary" as the reason a missing picture is survivable; that argument only
  // holds while the words are actually present.
  const lockedIds = [...entries.filter(e => e.locked), ...audioNotes.filter(n => n.locked)].map(x => x.id);
  if (lockedIds.length) throw new LockedEntriesError(lockedIds);

  let media: MediaItem[] = [];
  let videosNotEmbedded: SkippedVideo[] = [];
  let mediaUnavailable = false;
  try {
    const entryIds = new Set(entries.map(e => e.id));
    // A locked diary has no data key, so mediaStorage cannot decrypt what it
    // reads. That is not an error -- the words are the diary -- but it is a
    // fact the caller has to be able to state rather than let someone discover
    // when they open the backup a year later.
    if (hasEncryption(diaryId) && !(await getDataKey(diaryId))) {
      mediaUnavailable = true;
    } else {
      const portable = await mediaStorage.getAllPortable();
      media = portable.items.filter(m => entryIds.has(m.entryId));
      videosNotEmbedded = portable.videosNotEmbedded.filter(v => entryIds.has(v.entryId));
    }
  } catch (err) {
    console.error('[anamnesis/backup] media collection failed (continuing without media)', err);
    mediaUnavailable = true;
  }

  const audioBlobs: Record<string, string> = {};
  for (const note of audioNotes) {
    try {
      const blob = await audioStorage.get(note.id);
      if (blob) {
        const dataUrl = await blobToDataUrl(blob);
        audioBlobs[note.id] = dataUrl;
      }
    } catch {
      /* missing blob is not fatal — metadata still backed up */
    }
  }

  function blobToDataUrl(blob: Blob): Promise<string> {
    return new Promise((resolve, reject) => {
      const r = new FileReader();
      r.onload = () => resolve(r.result as string);
      r.onerror = () => reject(r.error);
      r.readAsDataURL(blob);
    });
  }

  const expenseSlice = await expensesForBackup(diaryId); // 0.7.9: expenses ride along
  const names = await namesForBackup(diaryId); // 0.9.0: so do the names mentions point at
  return {
    version: 4,
    documentVersion: DOCUMENT_VERSION,
    appVersion: APP_VERSION,
    exportedAt: new Date().toISOString(),
    diaryId,
    diaryName,
    entries,
    audioNotes,
    media,
    audioBlobs,
    // Only present when it is true, so old readers and old fixtures are
    // unaffected by a field they have never heard of.
    ...(mediaUnavailable ? { mediaUnavailable: true } : {}),
    // Same rule: present only when it is non-empty, so a backup with nothing
    // to report looks exactly like a 0.8.6 one to anything reading it.
    ...(videosNotEmbedded.length ? { videosNotEmbedded } : {}),
    todos: await todosForBackup(diaryId), // 0.7.1: planner rides along
    ...expenseSlice,
    // Without them a restored mention would show its saved words but open nothing.
    ...(names.length ? { names } : {}),
  };
}

/**
 * Serialize a backup, optionally encrypting it (opt-in passphrase).
 * Either way the result is a single portable JSON string.
 */
export async function serializeBackup(data: FullBackup, passphrase?: string): Promise<string> {
  const json = JSON.stringify(data); // no pretty-print: blobs can be large
  if (!passphrase) return json;
  return encryptString(json, passphrase, 'backup');
}

/** v0.8.7 - returns the clips it could not carry, so the caller can name them.
 *  Empty in the ordinary case. A gap the user is not told about is the one
 *  thing this whole arrangement was meant to avoid. */
export async function downloadFullBackup(
  diaryId: string,
  diaryName: string,
  entries: Entry[],
  audioNotes: AudioNote[],
  passphrase?: string,
): Promise<SkippedVideo[]> {
  const data = await buildFullBackup(diaryId, diaryName, entries, audioNotes);
  const payload = await serializeBackup(data, passphrase);
  const date = new Date().toISOString().slice(0, 10);
  const safeName = (diaryName || 'diary').replace(/[^a-zA-Z0-9_-]/g, '_');
  const suffix = passphrase ? '-encrypted' : '';
  downloadText(payload, `anamnesis-${safeName}-backup-${date}${suffix}.json`, 'application/json');
  return data.videosNotEmbedded ?? [];
}

/** A diary with a password whose data key is not in memory (it is locked). */
export class DiaryKeyUnavailableError extends Error {
  constructor() {
    super('This diary is locked, so its backup cannot be encrypted. Unlock it and the next scheduled backup will run.');
    this.name = 'DiaryKeyUnavailableError';
  }
}

/**
 * v0.9.0 - how a scheduled backup is written. A diary with a password is
 * sealed with its own data key, the same key its entries use; it is never
 * written in the clear, so a locked diary (no key in memory) is refused
 * rather than backed up readable. A diary without a password stays plain
 * JSON: there is no key to seal it with, as everywhere else in the app.
 */
export async function serializeScheduledBackup(data: FullBackup): Promise<string> {
  if (!hasEncryption(data.diaryId)) return serializeBackup(data);
  const diary = diaryService.loadList().diaries.find(d => d.id === data.diaryId);
  const dek = await getDataKey(data.diaryId);
  if (!dek || !diary?.wrappedDataKey) throw new DiaryKeyUnavailableError();
  return sealWithDiaryKey(JSON.stringify(data), dek, data.diaryId, {
    password: diary.wrappedDataKey,
    recovery: diary.recoveryWrappedDataKey ?? null,
  });
}

// Encrypted-restore helpers (UI: detect, prompt, decrypt, parse).
export const isEncryptedBackup = (json: string): boolean =>
  isEncryptedContainer(json) || isDiaryKeyContainer(json);

/** What the restore prompt should ask for, or null for a plain file. */
export function backupUnlockKind(json: string): 'passphrase' | 'diary-password' | null {
  if (isDiaryKeyContainer(json)) return 'diary-password';
  if (isEncryptedContainer(json)) return 'passphrase';
  return null;
}

/** Words for the restore prompt, by what the file needs. */
export function restorePromptCopy(kind: 'passphrase' | 'diary-password'): { message: string; placeholder: string; wrong: string } {
  if (kind === 'diary-password') {
    return {
      message: 'This scheduled backup is encrypted with its diary’s key. Enter the password that diary had when the backup was made, or its recovery key.',
      placeholder: 'Diary password or recovery key',
      wrong: 'That is not this diary’s password or recovery key. Try again.',
    };
  }
  return {
    message: 'This backup is encrypted. Enter its passphrase to continue.',
    placeholder: 'Backup passphrase',
    wrong: 'Wrong passphrase, try again.',
  };
}

/** Decrypt either kind: a passphrase backup, or a diary-key backup with its password or recovery key. */
export async function decryptBackup(json: string, secret: string): Promise<string> {
  const diaryKeyed = parseDiaryKeyContainer(json);
  if (diaryKeyed) return openWithSecret(diaryKeyed, secret);
  return decryptString(json, secret);
}

/** A diary-key backup of a diary that is unlocked right now opens without asking. */
export async function decryptBackupWithUnlockedDiary(json: string): Promise<string | null> {
  const c = parseDiaryKeyContainer(json);
  if (!c) return null;
  const dek = await getDataKey(c.diaryId);
  if (!dek) return null;
  try {
    return await openWithDataKey(c, dek);
  } catch {
    return null;
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Parse — accepts v1, v2 (cloud) and v3 backups
// ─────────────────────────────────────────────────────────────────────────────

export function parseAny(json: string): ParsedBackup | null {
  try {
    const data = JSON.parse(json) as Record<string, unknown>;
    if (!data || typeof data !== 'object') return null;

    const isV1 = data.version === 1;
    const isV2 = (data as { schemaVersion?: unknown }).schemaVersion === 2;
    const isV3 = data.version === 3;
    const isV4 = data.version === 4;
    if (!isV1 && !isV2 && !isV3 && !isV4) return null;
    if (!Array.isArray(data.entries)) return null;

    const entries = (data.entries as Record<string, unknown>[])
      .map(normalizeEntry)
      .filter(e => e.date); // entries without a date can never be displayed

    const audioNotes = Array.isArray(data.audioNotes)
      ? (data.audioNotes as Record<string, unknown>[]).map(normalizeAudioNote)
      : [];

    const media = Array.isArray(data.media) ? (data.media as MediaItem[]) : [];

    const objectArray = (v: unknown): Record<string, unknown>[] =>
      Array.isArray(v) ? (v as unknown[]).filter((t): t is Record<string, unknown> => !!t && typeof t === 'object') : [];
    const todos = objectArray(data.todos);
    const expenses = objectArray(data.expenses);
    const expenseBudgets = objectArray(data.expenseBudgets);
    const expenseRecurring = objectArray(data.expenseRecurring);
    const names = objectArray(data.names);

    const audioBlobs =
      (isV3 || isV4) && data.audioBlobs && typeof data.audioBlobs === 'object' && !Array.isArray(data.audioBlobs)
        ? (data.audioBlobs as Record<string, string>)
        : {};

    const parts: string[] = [];
    if (typeof data.appVersion === 'string') parts.push(`app ${data.appVersion}`);
    if (typeof data.exportedAt === 'string') parts.push(String(data.exportedAt).slice(0, 10));
    if (typeof data.diaryName === 'string' && data.diaryName) parts.push(`"${data.diaryName}"`);

    return {
      entries, audioNotes, media, audioBlobs, todos,
      expenses, expenseBudgets, expenseRecurring, names,
      sourceInfo: parts.join(' · ') || 'unknown origin',
    };
  } catch {
    return null;
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Merge — non-destructive restore
//
// Entries are matched by id, then by date (one entry per date). On a date
// collision the EXISTING id is kept so the UNIQUE(diary_id, date) constraint
// never silently replaces a row; the newer `updatedAt` wins for content.
// The idMap records incoming-id -> final-id so audio notes and media items
// can be re-pointed.
// ─────────────────────────────────────────────────────────────────────────────

export type MergeResult = { entries: Entry[]; audioNotes: AudioNote[]; idMap: Map<string, string> };

export function mergeBackup(
  existingEntries: Entry[],
  existingNotes: AudioNote[],
  incoming: ParsedBackup,
): MergeResult {
  const entries = [...existingEntries];
  const idMap = new Map<string, string>();
  const byId = new Map(entries.map((e, i) => [e.id, i]));
  const byDate = new Map(entries.map((e, i) => [e.date, i]));
  // Dedupe by content too: a re-imported entry whose id
  // was regenerated must not become a duplicate.
  const byHash = new Map(entries.map((e, i) => [entryContentHash(e), i]));

  for (const inc of incoming.entries) {
    const idx = byId.get(inc.id) ?? byDate.get(inc.date) ?? byHash.get(entryContentHash(inc));
    if (idx === undefined) {
      byId.set(inc.id, entries.length);
      byDate.set(inc.date, entries.length);
      byHash.set(entryContentHash(inc), entries.length);
      idMap.set(inc.id, inc.id);
      entries.push(inc);
    } else {
      const cur = entries[idx];
      idMap.set(inc.id, cur.id);
      if ((inc.updatedAt ?? '') > (cur.updatedAt ?? '')) {
        entries[idx] = { ...inc, id: cur.id };
      }
    }
  }

  const audioNotes = [...existingNotes];
  const noteIds = new Set(audioNotes.map(n => n.id));
  const entryIds = new Set(entries.map(e => e.id));
  for (const inc of incoming.audioNotes) {
    if (noteIds.has(inc.id)) continue;
    const entryId = idMap.get(inc.entryId) ?? inc.entryId;
    if (!entryIds.has(entryId)) continue; // skip orphaned notes
    noteIds.add(inc.id);
    audioNotes.push({ ...inc, entryId });
  }

  return { entries, audioNotes, idMap };
}

/** Write a backup's media items and audio blobs into IndexedDB. */
export async function writeBackupMediaToIndexedDb(
  incoming: ParsedBackup,
  idMap: Map<string, string> | null,
): Promise<void> {
  for (const m of incoming.media) {
    try {
      const entryId = idMap?.get(m.entryId) ?? m.entryId;
      await mediaStorage.put({ ...m, entryId });
    } catch (err) {
      console.error('[anamnesis/backup] media item restore failed', m.id, err);
    }
  }
  /*
   * v0.8.9 - a restored note is encrypted for the diary it is restored into.
   *
   * audioStorage.put used to pick the first unlocked encrypted diary's key,
   * so restoring on a machine with another diary unlocked could encrypt these
   * blobs under a key this diary will never hold. A restore merges into the
   * active diary — that is the owner, and the backup format has no per-note
   * diary to disagree with.
   */
  const { diaryService } = await import('./diaryService');
  const restoreDiaryId = diaryService.getActiveDiaryId();
  for (const [id, dataUrl] of Object.entries(incoming.audioBlobs)) {
    try {
      if (typeof dataUrl === 'string' && dataUrl.startsWith('data:')) {
        await audioStorage.put(id, dataUrl, restoreDiaryId);
      }
    } catch (err) {
      console.error('[anamnesis/backup] audio blob restore failed', id, err);
    }
  }
}
