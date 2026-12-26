// @vitest-environment jsdom
/**
 * v0.8.9 - the encrypted entry payload.
 *
 * The gap this closes: a diary password protects pictures and clips and does
 * nothing whatsoever for the words. `entry.content` is a plain TEXT column,
 * there is no SQLCipher, and `encryptEntryFields` has sat in
 * `diaryEncryption.ts` since 0.7.1 with zero callers.
 *
 * One sealed payload rather than a column each. Column-at-a-time encryption
 * grows a new decision every time a field is added and leaks structure through
 * the sizes; one blob per entry has one version to reason about.
 *
 * jsdom for `crypto.subtle` — the suite runs jsdom fine, whatever
 * 0.8.0-verification.md used to say.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import {
  ENTRY_CRYPTO_VERSION,
  decryptEntryPayload,
  encryptEntryPayload,
  decryptNotePayload,
  encryptNotePayload,
  isEncryptedEntryRow,
  type EntryPayload,
  type NotePayload,
} from './entryCrypto';

let key: CryptoKey;
let otherKey: CryptoKey;

const payload: EntryPayload = {
  title: 'A Tuesday',
  content: '<p>It rained, and I did not mind.</p>',
  contentText: 'It rained, and I did not mind.',
  summary: 'weather, contentment',
  tags: ['weather', 'quiet'],
  document: '{"blocks":[{"type":"paragraph","text":"It rained, and I did not mind."}]}',
  documentFormat: 'html',
  contentMdBackup: 'It rained, and I did not mind.',
  mood: 'content',
};

beforeAll(async () => {
  key = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  otherKey = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
});

describe('round trip', () => {
  it('returns every field exactly as it went in', async () => {
    const sealed = await encryptEntryPayload(payload, key);
    expect(await decryptEntryPayload(sealed, key)).toEqual(payload);
  });

  it('survives the characters people actually write', async () => {
    // Emoji, CJK, RTL, combining marks, and a lone newline. A codec that
    // round-trips ASCII and mangles these is worse than none, because the
    // damage only shows up in somebody's real diary.
    const awkward: EntryPayload = {
      ...payload,
      title: '🌧️ 火曜日 — يوم الثلاثاء',
      content: '<p>é vs é, and a   line separator</p>\n',
      contentText: 'é vs é',
      summary: '',
      tags: ['🌧️', '日本語'],
    };
    const out = await decryptEntryPayload(await encryptEntryPayload(awkward, key), key);
    expect(out).toEqual(awkward);
  });

  it('keeps an empty entry empty rather than turning it into nulls', async () => {
    const blank: EntryPayload = {
      title: '', content: '', contentText: '', summary: '', tags: [],
      document: null, documentFormat: null, contentMdBackup: null, mood: null,
    };
    expect(await decryptEntryPayload(await encryptEntryPayload(blank, key), key)).toEqual(blank);
  });

  it('handles an entry long enough to be a real day', async () => {
    const long = { ...payload, content: '<p>' + 'x'.repeat(200_000) + '</p>' };
    const out = await decryptEntryPayload(await encryptEntryPayload(long, key), key);
    expect(out.content.length).toBe(long.content.length);
  });
});

describe('the envelope', () => {
  it('carries a version, so a future format can be told apart', async () => {
    const sealed = await encryptEntryPayload(payload, key);
    expect(sealed.cryptoVersion).toBe(ENTRY_CRYPTO_VERSION);
  });

  it('gives every entry its own iv', async () => {
    // Same key, same plaintext, twice. A repeated iv under one key is the one
    // mistake that would unravel GCM completely.
    const a = await encryptEntryPayload(payload, key);
    const b = await encryptEntryPayload(payload, key);
    expect(a.iv).not.toBe(b.iv);
    expect(a.ciphertext).not.toBe(b.ciphertext);
  });

  it('leaks no plaintext into the envelope', async () => {
    const sealed = await encryptEntryPayload(payload, key);
    const blob = JSON.stringify(sealed);
    for (const secret of ['Tuesday', 'rained', 'contentment', 'quiet']) {
      expect(blob).not.toContain(secret);
    }
  });

  it('is a string pair, so it can live in two TEXT columns', async () => {
    const sealed = await encryptEntryPayload(payload, key);
    expect(typeof sealed.ciphertext).toBe('string');
    expect(typeof sealed.iv).toBe('string');
  });
});

describe('refusing what it should refuse', () => {
  it('rejects the wrong key', async () => {
    const sealed = await encryptEntryPayload(payload, key);
    await expect(decryptEntryPayload(sealed, otherKey)).rejects.toThrow();
  });

  it('rejects tampered ciphertext', async () => {
    const sealed = await encryptEntryPayload(payload, key);
    const chars = [...sealed.ciphertext];
    // Flip a character in the middle; base64 stays valid, the tag does not.
    const at = Math.floor(chars.length / 2);
    chars[at] = chars[at] === 'A' ? 'B' : 'A';
    await expect(decryptEntryPayload({ ...sealed, ciphertext: chars.join('') }, key)).rejects.toThrow();
  });

  it('rejects a swapped iv', async () => {
    const a = await encryptEntryPayload(payload, key);
    const b = await encryptEntryPayload(payload, key);
    await expect(decryptEntryPayload({ ...a, iv: b.iv }, key)).rejects.toThrow();
  });

  it('rejects a version it does not understand', async () => {
    const sealed = await encryptEntryPayload(payload, key);
    await expect(
      decryptEntryPayload({ ...sealed, cryptoVersion: 99 }, key),
    ).rejects.toThrow(/version/i);
  });
});

describe('the voice note payload', () => {
  // The recording was already encrypted; the transcript was not. `transcript`
  // is a plain TEXT column on audio_note, so a diary whose audio is sealed
  // still handed over a readable transcript of every spoken note.
  const note: NotePayload = {
    name: 'walking home',
    transcript: 'I keep thinking about what she said.',
    segments: [{ start: 0, end: 2.4, text: 'I keep thinking' }, { start: 2.4, end: 4, text: 'about what she said.' }],
    audioUrl: '',
  };

  it('returns every field exactly as it went in', async () => {
    const sealed = await encryptNotePayload(note, key);
    expect(await decryptNotePayload(sealed, key)).toEqual(note);
  });

  it('seals a legacy inline recording, not just the words', async () => {
    // Notes written before 0.7.7 hold the whole recording as a data: URL in the
    // row. Sealing the column covers them without a migration of their own.
    const legacy: NotePayload = { ...note, audioUrl: 'data:audio/webm;base64,AAAAAAAA' };
    const out = await decryptNotePayload(await encryptNotePayload(legacy, key), key);
    expect(out.audioUrl).toBe(legacy.audioUrl);
  });

  it('keeps an untranscribed note readable rather than turning it into nulls', async () => {
    const bare: NotePayload = { name: '', transcript: '', segments: null, audioUrl: '' };
    expect(await decryptNotePayload(await encryptNotePayload(bare, key), key)).toEqual(bare);
  });

  it('leaks no spoken words into the envelope', async () => {
    const blob = JSON.stringify(await encryptNotePayload(note, key));
    for (const secret of ['thinking', 'walking', 'said']) {
      expect(blob).not.toContain(secret);
    }
  });

  it('rejects the wrong key', async () => {
    await expect(decryptNotePayload(await encryptNotePayload(note, key), otherKey)).rejects.toThrow();
  });

  it('normalises a note payload opened as an entry rather than inventing text', async () => {
    // Both shapes share one envelope, so nothing in the ciphertext says which
    // it is — the column it came from does. If the two ever got crossed, the
    // wrong reader must yield empty fields, never a fragment of the other
    // payload passed off as entry content.
    const asEntry = await decryptEntryPayload(await encryptNotePayload(note, key), key);
    expect(asEntry.content).toBe('');
    expect(asEntry.title).toBe('');
    expect(asEntry.tags).toEqual([]);
  });
});

describe('isEncryptedEntryRow — the dual-read gate', () => {
  // Migration reads both shapes: a row with a payload is decrypted, a row
  // without one is read from its legacy columns. This predicate is the switch,
  // so it has to be exact — a false positive loses an entry to a failed
  // decrypt, a false negative silently serves plaintext from a diary the user
  // believes is encrypted.
  it('says yes only when both halves are present', () => {
    expect(isEncryptedEntryRow({ ciphertext: 'abc', iv: 'def', cryptoVersion: 1 })).toBe(true);
  });

  it('says no for a legacy row', () => {
    expect(isEncryptedEntryRow({})).toBe(false);
    expect(isEncryptedEntryRow({ ciphertext: null, iv: null })).toBe(false);
  });

  it('says no for a half-written row rather than trying to decrypt it', () => {
    // A crash between two column writes must not look encrypted.
    expect(isEncryptedEntryRow({ ciphertext: 'abc' })).toBe(false);
    expect(isEncryptedEntryRow({ iv: 'def' })).toBe(false);
    expect(isEncryptedEntryRow({ ciphertext: '', iv: 'def' })).toBe(false);
  });
});
