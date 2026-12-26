/**
 * v0.8.9 — the encrypted entry payload.
 *
 * ## The gap this closes
 *
 * A diary password protects pictures, voice notes and clips. It does nothing
 * for the words. `entry.content` is a plain `TEXT` column, there is no
 * SQLCipher, and `encryptEntryFields` has sat in `diaryEncryption.ts` since
 * 0.7.1 with zero callers — dead code standing in for a feature.
 *
 * So today a password gates the UI and locks the media, and anyone with the
 * database file can read every word. Nothing in the app claims otherwise, but
 * nobody would guess it either.
 *
 * ## One payload, not a column each
 *
 * Encrypting `title`, `content`, `content_text` and `summary` separately means
 * four ivs, four decisions, and a fifth the next time a field is added — and
 * the ciphertext lengths still leak the shape of each field. One sealed blob
 * per entry has a single version to reason about and one thing to get right.
 *
 * What stays in the clear, deliberately, because the app needs to sort and
 * index by it without a key: `id`, `diary_id`, `date`, `created_at`,
 * `updated_at`, `word_count`, `bookmarked`. That is metadata, and section 16
 * of the storage design says to document it rather than pretend otherwise —
 * a reader of the database file can see that an entry exists, when it was
 * written, and roughly how long it is.
 *
 * ## Format
 *
 * Two TEXT columns plus an integer, which is what SQLite is good at holding:
 *
 *     ciphertext     base64 of AES-GCM(JSON(payload))
 *     iv             base64 of the 96-bit nonce, fresh per write
 *     crypto_version integer, so a later format is distinguishable
 *
 * The nonce is random per *write*, not per entry: editing an entry re-seals it
 * with a new one. Reusing a nonce under one key is the single mistake that
 * would undo GCM entirely, and "new every write" is the only rule simple
 * enough to never get wrong.
 */
/** Bump when the payload shape or the algorithm changes. */
export const ENTRY_CRYPTO_VERSION = 1;

const IV_BYTES = 12;

/**
 * The part of an entry that belongs to whoever holds the key.
 *
 * Every field here is text the user wrote. `document` is the serialised block
 * document rather than the object — it is one string in the row, and it holds
 * the same words as `content`, so sealing one and not the other would seal
 * nothing. `contentMdBackup` is the pre-conversion markdown of exactly that
 * text. `mood` is a word about the day.
 *
 * Left outside on purpose, because the app orders and counts by them with no
 * key in hand: `date`, `created_at`, `updated_at`, `word_count`, `bookmarked`,
 * `kind`, and the two page-identity columns `icon` and `cover_media_id` — an
 * emoji and a media id are decoration, and putting them behind the key would
 * make a locked diary's list render as a wall of blanks.
 */
export type EntryPayload = {
  title: string;
  content: string;
  contentText: string;
  summary: string;
  tags: string[];
  /** Serialised block document (`serializeDocument` output), not the object. */
  document: string | null;
  documentFormat: 'md' | 'html' | null;
  contentMdBackup: string | null;
  mood: string | null;
};

/**
 * The part of a voice note that belongs to whoever holds the key.
 *
 * The recording itself is already encrypted — it lives in `audioStorage` under
 * the diary key. The *words* were not: `transcript` is a plain TEXT column on
 * `audio_note`, so a diary whose audio is sealed still hands over a readable
 * transcript of every spoken note. `segments` is the same text with timings,
 * and `name` is whatever the user called it.
 *
 * `audioUrl` is here too. New notes store `''` and keep the blob in
 * `audioStorage`, but notes written before 0.7.7 hold an inline `data:` URL —
 * the whole recording, in the row, in the clear. Sealing the column covers them
 * without a separate migration for a case that only some databases have.
 *
 * What stays outside: `id`, `entry_id`, `diary_id`, `duration`, `created_at`.
 * The app groups notes by entry and shows their length without a key.
 */
export type NotePayload = {
  name: string;
  transcript: string;
  segments: { start: number; end: number; text: string }[] | null;
  audioUrl: string;
};

/** What gets written to the row. Strings, so two TEXT columns hold it. */
export type SealedEntry = {
  ciphertext: string;
  iv: string;
  cryptoVersion: number;
};

const toBase64 = (bytes: Uint8Array): string => {
  let s = '';
  // Chunked: String.fromCharCode(...bytes) blows the argument limit on a long
  // entry, which is exactly the case that must not fail.
  const CHUNK = 0x8000;
  for (let i = 0; i < bytes.length; i += CHUNK) {
    s += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
  }
  return btoa(s);
};

const fromBase64 = (s: string): Uint8Array => {
  const raw = atob(s);
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
};

/**
 * Seal any JSON-shaped payload under a diary key.
 *
 * Entries and voice notes share this rather than each growing their own
 * envelope: one version number, one nonce rule, one place where a mistake in
 * the AES-GCM call could live. The typed wrappers below are what callers use —
 * they carry the normalisation that makes an older payload safe to read.
 */
async function seal(payload: unknown, key: CryptoKey): Promise<SealedEntry> {
  const iv = crypto.getRandomValues(new Uint8Array(IV_BYTES));
  const plain = new TextEncoder().encode(JSON.stringify(payload));
  const sealed = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv: iv as BufferSource },
    key,
    plain as BufferSource,
  );
  return {
    ciphertext: toBase64(new Uint8Array(sealed)),
    iv: toBase64(iv),
    cryptoVersion: ENTRY_CRYPTO_VERSION,
  };
}

async function open(sealed: SealedEntry, key: CryptoKey): Promise<unknown> {
  if (sealed.cryptoVersion !== ENTRY_CRYPTO_VERSION) {
    // Refuse loudly. Guessing at an unknown version is how a future format
    // gets silently mangled by an older build.
    throw new Error(
      `unsupported entry crypto version ${sealed.cryptoVersion} (this build understands ${ENTRY_CRYPTO_VERSION})`,
    );
  }
  const opened = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: fromBase64(sealed.iv) as BufferSource },
    key,
    fromBase64(sealed.ciphertext) as BufferSource,
  );
  return JSON.parse(new TextDecoder().decode(opened));
}

/** Seal one entry's words under the diary key. */
export function encryptEntryPayload(payload: EntryPayload, key: CryptoKey): Promise<SealedEntry> {
  return seal(payload, key);
}

/**
 * Open a sealed entry.
 *
 * Throws rather than returning a partial entry. A caller that cannot decrypt
 * must show the entry as locked, not as blank — a blank entry looks like data
 * loss and invites the user to overwrite it with nothing.
 */
export async function decryptEntryPayload(
  sealed: SealedEntry,
  key: CryptoKey,
): Promise<EntryPayload> {
  const parsed = (await open(sealed, key)) as Partial<EntryPayload>;
  // Normalised on the way out: a payload written by a build with fewer fields
  // must not come back with undefined where the UI expects a string.
  return {
    title: parsed.title ?? '',
    content: parsed.content ?? '',
    contentText: parsed.contentText ?? '',
    summary: parsed.summary ?? '',
    tags: Array.isArray(parsed.tags) ? parsed.tags : [],
    document: parsed.document ?? null,
    documentFormat: parsed.documentFormat ?? null,
    contentMdBackup: parsed.contentMdBackup ?? null,
    mood: parsed.mood ?? null,
  };
}

/** Seal one voice note's words under the diary key. */
export function encryptNotePayload(payload: NotePayload, key: CryptoKey): Promise<SealedEntry> {
  return seal(payload, key);
}

/** Open a sealed voice note. Throws, for the same reason entries do. */
export async function decryptNotePayload(
  sealed: SealedEntry,
  key: CryptoKey,
): Promise<NotePayload> {
  const parsed = (await open(sealed, key)) as Partial<NotePayload>;
  return {
    name: parsed.name ?? '',
    transcript: parsed.transcript ?? '',
    segments: Array.isArray(parsed.segments) ? parsed.segments : null,
    audioUrl: parsed.audioUrl ?? '',
  };
}

/**
 * v0.9.0 - the part of a name that belongs to whoever holds the key. The id,
 * the diary and the two timestamps stay outside, as an entry's date does.
 */
export type NamePayload = { label: string; kind: string; mergedInto: string | null };

/** Seal one name under the diary key. */
export function encryptNamePayload(payload: NamePayload, key: CryptoKey): Promise<SealedEntry> {
  return seal(payload, key);
}

/** Open a sealed name. Throws, for the same reason entries do. */
export async function decryptNamePayload(sealed: SealedEntry, key: CryptoKey): Promise<NamePayload> {
  const parsed = (await open(sealed, key)) as Partial<NamePayload>;
  return {
    label: parsed.label ?? '',
    kind: parsed.kind ?? 'person',
    mergedInto: parsed.mergedInto ?? null,
  };
}

/**
 * Is this row sealed?
 *
 * The dual-read gate: a row with a payload is decrypted, a row without one is
 * read from its legacy plaintext columns. Both halves must be present and
 * non-empty, because a crash between two column writes must read as legacy
 * rather than as a payload that fails to open.
 *
 * A false positive costs an entry to a failed decrypt. A false negative
 * silently serves plaintext from a diary the user believes is encrypted. So
 * this is deliberately strict and has its own tests.
 */
export function isEncryptedEntryRow(row: {
  ciphertext?: string | null;
  iv?: string | null;
  cryptoVersion?: number | null;
}): boolean {
  return typeof row.ciphertext === 'string' && row.ciphertext.length > 0
    && typeof row.iv === 'string' && row.iv.length > 0;
}
