// @vitest-environment jsdom
/**
 * v0.8.9 — sealing a diary that was written in the clear.
 *
 * The pass runs against a fake table that enforces the one rule the real SQL
 * enforces: an update only lands on a row whose `ciphertext IS NULL`. Real
 * cryptography, fake storage — because what can be wrong here is the batching,
 * the resume and the double-seal guard, and none of those need Tauri to prove.
 */
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { openEntryRow } from './entrySealing';
import { BATCH_SIZE, decryptDiary, encryptDiary, type SealPort, type SealedUpdate, type UnsealPort } from './entryEncryptPass';

let key: CryptoKey;
let otherKey: CryptoKey;

beforeAll(async () => {
  key = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  otherKey = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
});

type Row = Record<string, unknown>;

function entryRow(i: number): Row {
  return {
    id: `e${i}`, diary_id: 'd1', date: `2026-09-${String((i % 28) + 1).padStart(2, '0')}`,
    title: `Day ${i}`, content: `<p>Something happened on day ${i}.</p>`, tags: '["daily"]',
    bookmarked: 0, word_count: 5, mood: 'fine', summary: null,
    document: null, document_version: null, document_format: 'html',
    content_text: `Something happened on day ${i}.`, content_md_backup: null,
    icon: null, cover_media_id: null, kind: null,
    ciphertext: null, iv: null, crypto_version: null,
    created_at: 'then', updated_at: 'then',
  };
}

function noteRow(i: number): Row {
  return {
    id: `n${i}`, entry_id: `e${i}`, diary_id: 'd1',
    name: `note ${i}`, audio_url: '', duration: 3,
    transcript: `spoken words ${i}`, segments: null,
    ciphertext: null, iv: null, crypto_version: null,
    created_at: 'then',
  };
}

/** A table that behaves the way the real UPDATE ... WHERE ciphertext IS NULL does. */
function fakePort(entries: Row[], notes: Row[]) {
  const applied: string[] = [];
  const apply = (rows: Row[], updates: SealedUpdate[]): number => {
    let changed = 0;
    for (const u of updates) {
      const row = rows.find(r => r.id === u.id);
      // The guard. A row that already has a payload is not touched — sealing it
      // again would encrypt the emptied columns over the real one.
      if (!row || row.ciphertext) continue;
      Object.assign(row, {
        title: '', content: '', tags: '[]', mood: null, summary: null,
        document: null, document_version: null, document_format: null,
        content_text: null, content_md_backup: null,
        name: '', audio_url: '', transcript: null, segments: null,
        ciphertext: u.ciphertext, iv: u.iv, crypto_version: u.cryptoVersion,
      });
      applied.push(u.id);
      changed++;
    }
    return changed;
  };
  const port: SealPort = {
    async nextUnsealedEntries(_d, limit) { return entries.filter(r => !r.ciphertext).slice(0, limit); },
    async nextUnsealedNotes(_d, limit) { return notes.filter(r => !r.ciphertext).slice(0, limit); },
    async sealEntries(u) { return apply(entries, u); },
    async sealNotes(u) { return apply(notes, u); },
    async countUnsealed() {
      return { entries: entries.filter(r => !r.ciphertext).length, notes: notes.filter(r => !r.ciphertext).length };
    },
  };
  return { port, applied };
}

const noYield = async () => {};

describe('sealing a plaintext diary', () => {
  it('seals every row and empties what it replaced', async () => {
    const entries = [entryRow(1), entryRow(2), entryRow(3)];
    const { port } = fakePort(entries, []);
    const result = await encryptDiary('d1', key, port, { yieldTo: noYield });

    expect(result.done).toBe(3);
    expect(result.stopped).toBe(false);
    for (const row of entries) {
      expect(row.ciphertext).toBeTruthy();
      expect(row.content).toBe('');
      expect(row.content_text).toBe(null);
    }
  });

  it('leaves the words readable through the key afterwards', async () => {
    // The test that actually matters: sealing that cannot be undone is data loss
    // with extra steps.
    const entries = [entryRow(7)];
    const { port } = fakePort(entries, []);
    await encryptDiary('d1', key, port, { yieldTo: noYield });

    const opened = await openEntryRow(entries[0], key);
    expect(opened.content).toBe('<p>Something happened on day 7.</p>');
    expect(opened.mood).toBe('fine');
    expect(opened.tags).toEqual(['daily']);
    expect(opened.locked).toBeUndefined();
  });

  it('seals voice notes as well as entries', async () => {
    const notes = [noteRow(1), noteRow(2)];
    const { port } = fakePort([], notes);
    const result = await encryptDiary('d1', key, port, { yieldTo: noYield });
    expect(result.done).toBe(2);
    expect(notes[0].transcript).toBe(null);
    expect(JSON.stringify(notes)).not.toContain('spoken words');
  });

  it('does the entries before the notes', async () => {
    // If the pass is killed halfway, the words should be the part that made it.
    const { port, applied } = fakePort([entryRow(1)], [noteRow(1)]);
    await encryptDiary('d1', key, port, { yieldTo: noYield });
    expect(applied).toEqual(['e1', 'n1']);
  });

  it('is a no-op on a diary that is already sealed', async () => {
    const entries = [entryRow(1), entryRow(2)];
    const { port } = fakePort(entries, []);
    await encryptDiary('d1', key, port, { yieldTo: noYield });
    const before = entries.map(r => r.ciphertext);

    const second = await encryptDiary('d1', key, port, { yieldTo: noYield });
    expect(second.done).toBe(0);
    expect(second.total).toBe(0);
    // Byte-identical: the second run did not re-seal anything.
    expect(entries.map(r => r.ciphertext)).toEqual(before);
  });
});

describe('being interrupted', () => {
  it('stops between batches when asked', async () => {
    const entries = Array.from({ length: BATCH_SIZE * 3 }, (_, i) => entryRow(i));
    const { port } = fakePort(entries, []);
    let batches = 0;
    const result = await encryptDiary('d1', key, port, {
      yieldTo: noYield,
      shouldStop: () => batches++ >= 1,
    });
    expect(result.stopped).toBe(true);
    expect(result.done).toBe(BATCH_SIZE);
  });

  it('resumes exactly where it stopped, with no cursor to persist', async () => {
    // `ciphertext IS NULL` is the cursor. A quit mid-pass costs progress, not
    // data — which is the whole reason the pass is shaped this way.
    const entries = Array.from({ length: BATCH_SIZE * 2 }, (_, i) => entryRow(i));
    const { port } = fakePort(entries, []);
    let batches = 0;
    const first = await encryptDiary('d1', key, port, { yieldTo: noYield, shouldStop: () => batches++ >= 1 });
    expect(first.done).toBe(BATCH_SIZE);

    const second = await encryptDiary('d1', key, port, { yieldTo: noYield });
    expect(second.done).toBe(BATCH_SIZE);
    expect(second.total).toBe(BATCH_SIZE);
    expect(entries.every(r => r.ciphertext)).toBe(true);
  });

  it('leaves a half-sealed diary fully readable', async () => {
    const entries = Array.from({ length: BATCH_SIZE * 2 }, (_, i) => entryRow(i));
    const { port } = fakePort(entries, []);
    let batches = 0;
    await encryptDiary('d1', key, port, { yieldTo: noYield, shouldStop: () => batches++ >= 1 });

    const opened = await Promise.all(entries.map(r => openEntryRow(r, key)));
    expect(opened.every(e => !e.locked)).toBe(true);
    expect(opened.every(e => e.content.includes('Something happened'))).toBe(true);
  });

  it('yields between batches so the window can paint', async () => {
    const entries = Array.from({ length: BATCH_SIZE * 2 }, (_, i) => entryRow(i));
    const { port } = fakePort(entries, []);
    const yielded = vi.fn(async () => {});
    await encryptDiary('d1', key, port, { yieldTo: yielded });
    expect(yielded.mock.calls.length).toBeGreaterThanOrEqual(2);
  });
});

describe('rows it will not touch', () => {
  it('leaves a row sealed under a lost key byte-identical', async () => {
    // Sealed under a password whose wrapped key was thrown away. It reads as
    // empty, and re-sealing that empty would replace a lost-but-present entry
    // with a definitely-empty one. The payload check catches it before any of
    // the decrypt logic runs, which is the guard that actually matters.
    const lost = entryRow(1);
    const { port: seedPort } = fakePort([lost], []);
    await encryptDiary('d1', otherKey, seedPort, { yieldTo: noYield });
    const before = lost.ciphertext;

    // A port with no guard of its own, so only the pass can stop this.
    const rows = [lost];
    const port: SealPort = {
      async nextUnsealedEntries() { return rows; },
      async nextUnsealedNotes() { return []; },
      async sealEntries(u) {
        for (const x of u) Object.assign(rows.find(r => r.id === x.id)!, { ciphertext: x.ciphertext, iv: x.iv });
        return u.length;
      },
      async sealNotes() { return 0; },
      async countUnsealed() { return { entries: 0, notes: 0 }; },
    };
    const result = await encryptDiary('d1', key, port, { yieldTo: noYield });

    expect(lost.ciphertext).toBe(before);
    expect(result.done).toBe(0);
    // Already sealed is not a failure. Counting it as one would show the user a
    // "could not encrypt 1 entry" warning about a row that is perfectly fine.
    expect(result.skippedIds).toEqual([]);
  });

  it('skips a row it cannot seal and keeps going', async () => {
    // Fault injection rather than corrupt data: a corrupt `tags` column no
    // longer throws (the row reader tolerates it, so one bad field cannot take
    // down a whole diary's load). What can still fail per row is the encrypt
    // call itself -- a revoked key, or memory -- so that is what is simulated.
    const good = entryRow(2);
    const bad = entryRow(1);
    const { port } = fakePort([bad, good], []);
    const real = crypto.subtle.encrypt.bind(crypto.subtle);
    const spy = vi.spyOn(crypto.subtle, 'encrypt').mockImplementation(
      async (algo: AlgorithmIdentifier | AesGcmParams, k: CryptoKey, data: BufferSource) => {
        const text = new TextDecoder().decode(data as ArrayBuffer);
        if (text.includes('day 1')) throw new Error('key revoked');
        return real(algo as AesGcmParams, k, data);
      },
    );
    try {
      const result = await encryptDiary('d1', key, port, { yieldTo: noYield });
      expect(result.skippedIds).toEqual(['e1']);
      expect(result.done).toBe(1);
      expect(good.ciphertext).toBeTruthy();
      expect(bad.ciphertext).toBe(null);
      // The row it could not seal keeps its words, rather than being emptied.
      expect(bad.content).toBe('<p>Something happened on day 1.</p>');
    } finally {
      spy.mockRestore();
    }
  });

  it('terminates even when every row is one it refuses', async () => {
    // A refused row still has no payload, so a `ciphertext IS NULL` query hands
    // it back on every pass of the loop. Without the handled set this is an
    // infinite loop that pins a core and never finishes.
    const rows = [entryRow(1), entryRow(2)];
    const { port } = fakePort(rows, []);
    const spy = vi.spyOn(crypto.subtle, 'encrypt').mockRejectedValue(new Error('key revoked'));
    try {
      const result = await encryptDiary('d1', key, port, { yieldTo: noYield });
      expect(result.skippedIds).toEqual(['e1', 'e2']);
      expect(result.done).toBe(0);
      expect(result.stopped).toBe(false);
      expect(rows.every(r => r.ciphertext === null)).toBe(true);
    } finally {
      spy.mockRestore();
    }
  });
});

describe('progress', () => {
  it('reports a total before it starts, so the bar is not a guess', async () => {
    const { port } = fakePort([entryRow(1), entryRow(2)], [noteRow(1)]);
    const seen: number[] = [];
    await encryptDiary('d1', key, port, {
      yieldTo: noYield,
      onProgress: p => seen.push(p.total),
    });
    expect(seen[0]).toBe(3);
    expect(new Set(seen).size).toBe(1);
  });

  it('counts up and finishes at the total', async () => {
    const entries = Array.from({ length: BATCH_SIZE * 2 }, (_, i) => entryRow(i));
    const { port } = fakePort(entries, []);
    const seen: number[] = [];
    const result = await encryptDiary('d1', key, port, { yieldTo: noYield, onProgress: p => seen.push(p.done) });
    expect(seen[0]).toBe(0);
    expect(seen[seen.length - 1]).toBe(result.total);
    // Monotonic — a bar that goes backwards reads as a bug even when it is not.
    expect([...seen].sort((a, b) => a - b)).toEqual(seen);
  });
});

/**
 * The reverse pass.
 *
 * Removing a diary's password clears its wrapped key, and after that a sealed
 * row cannot be opened by anything. So the rows have to be written back in the
 * clear first, with the dying key, before the wrap goes — the same rule the
 * video and media decrypt passes already follow.
 */
function fakeUnsealPort(entries: Row[], notes: Row[]) {
  const port: UnsealPort = {
    async nextSealedEntries(_d, limit) { return entries.filter(r => r.ciphertext).slice(0, limit); },
    async nextSealedNotes(_d, limit) { return notes.filter(r => r.ciphertext).slice(0, limit); },
    async unsealEntries(updates) {
      let n = 0;
      for (const { id, columns: c } of updates) {
        const row = entries.find(r => r.id === id);
        // Mirrors `WHERE ciphertext IS NOT NULL`: a row already in the clear is
        // not touched, so the pass is safe to re-run after an interruption.
        if (!row || !row.ciphertext) continue;
        Object.assign(row, {
          title: c.title, content: c.content, tags: c.tags, mood: c.mood, summary: c.summary,
          document: c.document, document_version: c.documentVersion, document_format: c.documentFormat,
          content_text: c.contentText, content_md_backup: c.contentMdBackup,
          ciphertext: null, iv: null, crypto_version: null,
        });
        n++;
      }
      return n;
    },
    async unsealNotes(updates) {
      let n = 0;
      for (const { id, columns: c } of updates) {
        const row = notes.find(r => r.id === id);
        if (!row || !row.ciphertext) continue;
        Object.assign(row, {
          name: c.name, audio_url: c.audioUrl, transcript: c.transcript, segments: c.segments,
          ciphertext: null, iv: null, crypto_version: null,
        });
        n++;
      }
      return n;
    },
    async countSealed() {
      return { entries: entries.filter(r => r.ciphertext).length, notes: notes.filter(r => r.ciphertext).length };
    },
  };
  return port;
}

describe('putting a diary back in the clear', () => {
  it('restores every word, which is what makes removing a password survivable', async () => {
    const entries = [entryRow(1), entryRow(2)];
    const original = entries.map(r => ({ ...r }));
    const { port: seal } = fakePort(entries, []);
    await encryptDiary('d1', key, seal, { yieldTo: noYield });
    expect(entries[0].content).toBe('');

    const result = await decryptDiary('d1', key, fakeUnsealPort(entries, []), { yieldTo: noYield });
    expect(result.done).toBe(2);
    for (let i = 0; i < entries.length; i++) {
      expect(entries[i].content).toBe(original[i].content);
      expect(entries[i].content_text).toBe(original[i].content_text);
      expect(entries[i].tags).toBe(original[i].tags);
      expect(entries[i].mood).toBe(original[i].mood);
      expect(entries[i].ciphertext).toBe(null);
    }
  });

  it('restores voice-note transcripts too', async () => {
    const notes = [noteRow(1)];
    const { port: seal } = fakePort([], notes);
    await encryptDiary('d1', key, seal, { yieldTo: noYield });
    await decryptDiary('d1', key, fakeUnsealPort([], notes), { yieldTo: noYield });
    expect(notes[0].transcript).toBe('spoken words 1');
    expect(notes[0].ciphertext).toBe(null);
  });

  it('keeps the payload of a row it cannot open, rather than blanking it', async () => {
    // The key is about to be destroyed, so this row's words are about to become
    // unreachable. Clearing the payload to tidy the count would turn
    // "unreadable" into "definitely empty" — a strictly worse outcome.
    const entries = [entryRow(1)];
    const { port: seal } = fakePort(entries, []);
    await encryptDiary('d1', otherKey, seal, { yieldTo: noYield });
    const sealedBytes = entries[0].ciphertext;

    const result = await decryptDiary('d1', key, fakeUnsealPort(entries, []), { yieldTo: noYield });
    expect(result.skippedIds).toEqual(['e1']);
    expect(result.done).toBe(0);
    expect(entries[0].ciphertext).toBe(sealedBytes);
    expect(entries[0].content).toBe('');
  });

  it('is a no-op on a diary that is already in the clear', async () => {
    const entries = [entryRow(1)];
    const result = await decryptDiary('d1', key, fakeUnsealPort(entries, []), { yieldTo: noYield });
    expect(result.done).toBe(0);
    expect(result.total).toBe(0);
    expect(entries[0].content).toBe('<p>Something happened on day 1.</p>');
  });

  it('resumes after an interruption without a cursor', async () => {
    const entries = Array.from({ length: BATCH_SIZE * 2 }, (_, i) => entryRow(i));
    const { port: seal } = fakePort(entries, []);
    await encryptDiary('d1', key, seal, { yieldTo: noYield });

    let batches = 0;
    const unseal = fakeUnsealPort(entries, []);
    const first = await decryptDiary('d1', key, unseal, { yieldTo: noYield, shouldStop: () => batches++ >= 1 });
    expect(first.stopped).toBe(true);
    expect(first.done).toBe(BATCH_SIZE);

    const second = await decryptDiary('d1', key, unseal, { yieldTo: noYield });
    expect(second.done).toBe(BATCH_SIZE);
    expect(entries.every(r => r.ciphertext === null)).toBe(true);
  });

  it('leaves a half-decrypted diary fully readable', async () => {
    // The interrupted state has to be readable in both directions, or a crash
    // mid-removal costs entries.
    const entries = Array.from({ length: BATCH_SIZE * 2 }, (_, i) => entryRow(i));
    const { port: seal } = fakePort(entries, []);
    await encryptDiary('d1', key, seal, { yieldTo: noYield });
    let batches = 0;
    await decryptDiary('d1', key, fakeUnsealPort(entries, []), { yieldTo: noYield, shouldStop: () => batches++ >= 1 });

    const opened = await Promise.all(entries.map(r => openEntryRow(r, key)));
    expect(opened.every(e => !e.locked)).toBe(true);
    expect(opened.every(e => e.content.includes('Something happened'))).toBe(true);
  });
});
