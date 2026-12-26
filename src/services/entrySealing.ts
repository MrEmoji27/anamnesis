/**
 * v0.8.9 — turning entries and voice notes into rows, sealed or not.
 *
 * `entryCrypto` knows how to seal a payload. This module knows which columns a
 * sealed row is allowed to keep, and — the part that matters — what to do when
 * a sealed row arrives and the key does not.
 *
 * ## The failure that would cost somebody their diary
 *
 * A sealed row read without a key has empty text columns. If that came back as
 * an ordinary `Entry` with `content: ''`, the editor would render a blank page,
 * autosave would fire on the first keystroke, and the write path would replace
 * the ciphertext with that blank. The entry would be gone, permanently, and the
 * app would have done it quietly while looking like it was working.
 *
 * So an unopenable row comes back marked `locked`, and the write path refuses
 * locked entries — not by dropping them, which the full-replace writer would
 * read as "deleted", but by leaving their rows untouched while keeping their
 * ids in the keep-list.
 *
 * The two halves of that rule live in `openEntryRow` and
 * `partitionWritableEntries` below, and neither is any use without the other.
 */
import { DOCUMENT_VERSION, deserializeDocument, serializeDocument } from '../document/model';
import type { AudioNote, Entry } from '../types';
import {
  decryptEntryPayload,
  decryptNotePayload,
  encryptEntryPayload,
  encryptNotePayload,
  isEncryptedEntryRow,
  type SealedEntry,
} from './entryCrypto';

/** The text half of an `entry` row: everything that goes behind the key. */
export type EntryTextColumns = {
  title: string;
  content: string;
  tags: string;
  mood: string | null;
  summary: string | null;
  document: string | null;
  documentVersion: number | null;
  documentFormat: string | null;
  contentText: string | null;
  contentMdBackup: string | null;
  ciphertext: string | null;
  iv: string | null;
  cryptoVersion: number | null;
};

/** The text half of an `audio_note` row. */
export type NoteTextColumns = {
  name: string;
  audioUrl: string;
  transcript: string | null;
  segments: string | null;
  ciphertext: string | null;
  iv: string | null;
  cryptoVersion: number | null;
};

/**
 * A sealed row's plaintext columns, emptied.
 *
 * NOT NULL columns keep their defaults rather than becoming null — `title`,
 * `content` and `tags` are declared NOT NULL, and a migration that started
 * writing nulls into them would fail at the insert, on a real diary, at save
 * time.
 */
const EMPTY_ENTRY_TEXT = {
  title: '',
  content: '',
  tags: '[]',
  mood: null,
  summary: null,
  document: null,
  documentVersion: null,
  documentFormat: null,
  contentText: null,
  contentMdBackup: null,
} as const;

/**
 * Build the text columns for one entry.
 *
 * With no key this is exactly what the app wrote before 0.8.9. With a key the
 * plaintext columns are emptied and the payload replaces them — emptying is the
 * whole point, since a row that holds both is a row that leaks.
 */
export async function sealEntryColumns(e: Entry, key: CryptoKey | null): Promise<EntryTextColumns> {
  const documentJson = e.document ? serializeDocument(e.document) : null;
  if (!key) {
    return {
      title: e.title,
      content: e.content,
      tags: JSON.stringify(e.tags ?? []),
      mood: e.mood ?? null,
      summary: e.summary ?? null,
      document: documentJson,
      documentVersion: e.document ? DOCUMENT_VERSION : null,
      documentFormat: e.documentFormat ?? null,
      contentText: e.contentText ?? null,
      contentMdBackup: e.contentMdBackup ?? null,
      ciphertext: null,
      iv: null,
      cryptoVersion: null,
    };
  }
  const sealed = await encryptEntryPayload({
    title: e.title,
    content: e.content,
    contentText: e.contentText ?? '',
    summary: e.summary ?? '',
    tags: e.tags ?? [],
    document: documentJson,
    documentFormat: e.documentFormat ?? null,
    contentMdBackup: e.contentMdBackup ?? null,
    mood: e.mood ?? null,
  }, key);
  return { ...EMPTY_ENTRY_TEXT, ...sealed };
}

/** Build the text columns for one voice note. Same rule, same reason. */
export async function sealNoteColumns(n: AudioNote, key: CryptoKey | null): Promise<NoteTextColumns> {
  if (!key) {
    return {
      name: n.name,
      audioUrl: n.audioUrl,
      transcript: n.transcript ?? null,
      segments: n.segments ? JSON.stringify(n.segments) : null,
      ciphertext: null,
      iv: null,
      cryptoVersion: null,
    };
  }
  const sealed = await encryptNotePayload({
    name: n.name,
    transcript: n.transcript ?? '',
    segments: n.segments ?? null,
    audioUrl: n.audioUrl,
  }, key);
  return { name: '', audioUrl: '', transcript: null, segments: null, ...sealed };
}

function sealedOf(row: Record<string, unknown>): SealedEntry {
  return {
    ciphertext: row.ciphertext as string,
    iv: row.iv as string,
    cryptoVersion: (row.crypto_version as number | null) ?? 1,
  };
}

/**
 * Parse the tags column without letting one bad row take the diary down.
 *
 * `JSON.parse` on a corrupt `tags` value threw out of the row reader, and since
 * `loadSnapshot` maps every row through `Promise.all`, one unparseable column
 * rejected the load of the ENTIRE diary — the user sees "could not load" and
 * every entry is invisible, because of one field that only decorates.
 *
 * Same rule the document column has followed since 0.7.0: a bad piece of an
 * entry must never make the entry unreadable. Losing a tag list is a small,
 * visible, recoverable loss; losing the diary is not.
 */
function tagsFrom(raw: unknown, entryId: string): string[] {
  if (typeof raw !== 'string' || raw === '') return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed as string[] : [];
  } catch (err) {
    console.error('[anamnesis/db] dropping unreadable tags for entry', entryId, err);
    return [];
  }
}

function documentFrom(raw: string | null, entryId: string) {
  if (!raw) return null;
  try {
    return deserializeDocument(raw);
  } catch (err) {
    // A bad document must never make the entry unreadable — content is still
    // the source of truth (the same rule the plaintext path has always used).
    console.error('[anamnesis/db] dropping unreadable document for entry', entryId, err);
    return null;
  }
}

/**
 * Read one `entry` row, sealed or not.
 *
 * A row with no payload is read from its plaintext columns, unchanged — that is
 * how a half-migrated database stays readable while the batch pass works
 * through it.
 *
 * A row with a payload and no usable key comes back `locked`. It is deliberately
 * NOT an exception: one unopenable entry must not take down the load of every
 * other entry in the diary, and the list still has this entry's date and word
 * count to show.
 */
export async function openEntryRow(
  row: Record<string, unknown>,
  key: CryptoKey | null,
): Promise<Entry> {
  const base: Entry = {
    id:         row.id as string,
    date:       row.date as string,
    title:      (row.title as string) ?? '',
    content:    (row.content as string) ?? '',
    tags:       tagsFrom(row.tags, row.id as string),
    bookmarked: (row.bookmarked as number) === 1,
    wordCount:  (row.word_count as number | null) ?? null,
    mood:       (row.mood as string | null) ?? null,
    summary:    (row.summary as string | null) ?? null,
    embedding:  null,
    document:   documentFrom((row.document as string | null) ?? null, row.id as string),
    documentFormat: (row.document_format as 'md' | 'html' | null) ?? null,
    contentText:    (row.content_text as string | null) ?? null,
    contentMdBackup:(row.content_md_backup as string | null) ?? null,
    icon:       (row.icon as string | null) ?? null,
    coverMediaId: (row.cover_media_id as string | null) ?? null,
    kind:       (row.kind as 'text' | 'video' | null) ?? null,
    createdAt:  row.created_at as string,
    updatedAt:  row.updated_at as string,
  };

  if (!isEncryptedEntryRow({ ciphertext: row.ciphertext as string, iv: row.iv as string })) {
    return base;
  }
  if (!key) return { ...base, locked: true };

  try {
    const p = await decryptEntryPayload(sealedOf(row), key);
    return {
      ...base,
      title: p.title,
      content: p.content,
      tags: p.tags,
      mood: p.mood,
      summary: p.summary,
      document: documentFrom(p.document, base.id),
      documentFormat: p.documentFormat,
      contentText: p.contentText,
      contentMdBackup: p.contentMdBackup,
    };
  } catch (err) {
    // Wrong key, tampered row, or a version this build does not know. Locked,
    // never blank — the write guard depends on this flag being set.
    console.error('[anamnesis/db] entry will not open; showing it locked', base.id, err);
    return { ...base, locked: true };
  }
}

/** Read one `audio_note` row, sealed or not. Same locked rule as entries. */
export async function openNoteRow(
  row: Record<string, unknown>,
  key: CryptoKey | null,
): Promise<AudioNote> {
  const base: AudioNote = {
    id:         row.id as string,
    entryId:    row.entry_id as string,
    name:       (row.name as string) ?? '',
    audioUrl:   (row.audio_url as string) ?? '',
    duration:   row.duration as number,
    transcript: (row.transcript as string | null) ?? null,
    segments:   row.segments ? JSON.parse(row.segments as string) : null,
    createdAt:  row.created_at as string,
  };

  if (!isEncryptedEntryRow({ ciphertext: row.ciphertext as string, iv: row.iv as string })) {
    return base;
  }
  if (!key) return { ...base, locked: true };

  try {
    const p = await decryptNotePayload(sealedOf(row), key);
    return { ...base, name: p.name, transcript: p.transcript, segments: p.segments, audioUrl: p.audioUrl };
  } catch (err) {
    console.error('[anamnesis/db] voice note will not open; showing it locked', base.id, err);
    return { ...base, locked: true };
  }
}

/**
 * Must this whole write be refused?
 *
 * The locked-row guard below catches a sealed row that came out of the database
 * unopened. It does NOT catch an entry that never came from the database at all
 * — one built by a restore, an import, or a merge — because nothing marked it
 * `locked`.
 *
 * That entry looks perfectly writable, and `sealEntryColumns(e, null)` will
 * happily produce plaintext columns with a null payload. `INSERT OR REPLACE`
 * then writes those over a row that WAS sealed, and the diary is silently
 * decrypted: the words survive, the encryption does not, and nothing anywhere
 * says so.
 *
 * So when a diary holds a wrapped key that is not in memory, the write is
 * refused outright. There is no legitimate entry write to a locked diary — the
 * app is showing the lock screen — so this should be unreachable, and being
 * unreachable is not a reason to leave the door open.
 *
 * Refused, not thrown: `writeEntriesFull` keeps every id in its keep-list, so
 * refusing leaves the rows exactly as they were. Throwing from inside the drain
 * loop would reject a shared promise that several callers await.
 */
export function mustRefuseWrite(diaryHasKey: boolean, keyInMemory: boolean): boolean {
  return diaryHasKey && !keyInMemory;
}

/**
 * Split a save into what may be written and what must be left alone.
 *
 * `locked` ids are returned rather than discarded. The full-replace writer
 * deletes every row whose id is absent from the list it was given, so silently
 * dropping a locked entry would delete it — turning "we could not read this"
 * into "we destroyed this".
 */
export function partitionWritableEntries(entries: Entry[]): { writable: Entry[]; lockedIds: string[] } {
  const writable: Entry[] = [];
  const lockedIds: string[] = [];
  for (const e of entries) {
    if (e.locked) lockedIds.push(e.id);
    else writable.push(e);
  }
  return { writable, lockedIds };
}

/** The same split for voice notes. */
export function partitionWritableNotes(notes: AudioNote[]): { writable: AudioNote[]; lockedIds: string[] } {
  const writable: AudioNote[] = [];
  const lockedIds: string[] = [];
  for (const n of notes) {
    if (n.locked) lockedIds.push(n.id);
    else writable.push(n);
  }
  return { writable, lockedIds };
}
