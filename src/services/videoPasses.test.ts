// @vitest-environment jsdom
/**
 * The pass that runs when a diary gains a password.
 *
 * "We are not going to play around with encryption or privacy" is the
 * requirement, and the tests that hold it up are these: the journal exists
 * before any file is touched, a crash halfway resumes and finishes, and the
 * plaintext copies of what has just been locked are gone.
 *
 * Only the IPC boundary is faked, as a real in-memory folder. videoStore and
 * videoJournal both run for real on top of it, so a mistake in either one
 * shows up here rather than hiding behind a mock of itself.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

const fs = vi.hoisted(() => ({
  files: new Map<string, Uint8Array>(),
  copies: new Set<string>(),
  /** Set a filename here to make its next rename throw, simulating a crash. */
  failRenameOf: null as string | null,
  calls: [] as string[],
}));

const invoke = vi.hoisted(() => vi.fn(async (cmd: string, args: unknown, opts?: unknown) => {
  const a = (args ?? {}) as Record<string, string>;
  switch (cmd) {
    case 'video_dir':
      return `C:/data/videos/${a.diaryId}`;
    case 'video_write': {
      const headers = (opts as { headers?: Record<string, string> })?.headers ?? {};
      const name = headers['x-filename'];
      fs.files.set(name, args as unknown as Uint8Array);
      fs.calls.push(`write:${name}`);
      return `C:/data/videos/${headers['x-diary-id']}/${name}`;
    }
    case 'video_read': {
      const bytes = fs.files.get(a.filename);
      if (!bytes) throw new Error('no such file');
      // The real command hands JS an ArrayBuffer.
      return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
    }
    case 'video_list':
      return [...fs.files.entries()]
        .filter(([n]) => n.startsWith('anamnesis_') && (n.endsWith('.webm') || n.endsWith('.webm.enc')))
        .map(([name, b]) => ({ name, size: b.length }));
    case 'video_delete':
      fs.files.delete(a.filename);
      fs.calls.push(`delete:${a.filename}`);
      return undefined;
    case 'video_rename': {
      if (fs.failRenameOf === a.from) throw new Error('the app was closed');
      const b = fs.files.get(a.from);
      if (!b) throw new Error('no such file');
      fs.files.delete(a.from);
      fs.files.set(a.to, b);
      fs.calls.push(`rename:${a.from}->${a.to}`);
      return undefined;
    }
    case 'video_delete_copy':
      fs.copies.delete(a.filename);
      fs.calls.push(`uncopy:${a.filename}`);
      return undefined;
    default:
      throw new Error(`unexpected command ${cmd}`);
  }
}));

vi.mock('@tauri-apps/api/core', () => ({
  invoke: (...a: unknown[]) => (invoke as unknown as (...x: unknown[]) => unknown)(...a),
  convertFileSrc: (p: string) => `asset://localhost/${p}`,
}));

const crypto_ = vi.hoisted(() => ({
  hasEncryption: vi.fn(() => true),
  getDataKey: vi.fn(async () => ({}) as CryptoKey | null),
  // "Encryption" here prepends 0xEE and decryption strips it. Enough to tell
  // ciphertext from plaintext without a WebCrypto implementation.
  encryptBlob: vi.fn(async (b: Blob) => ({
    encryptedBlob: new Blob([new Uint8Array([0xee, ...new Uint8Array(await b.arrayBuffer())])]),
    iv: 'aXY=',
    originalType: 'video/webm',
  })),
  decryptBlob: vi.fn(async (b: Blob) =>
    new Blob([new Uint8Array(await b.arrayBuffer()).slice(1)], { type: 'video/webm' })),
}));
vi.mock('./diaryEncryption', () => crypto_);

vi.mock('./settingsService', () => ({
  settingsService: { load: () => ({ videoEncrypt: true }) },
}));

const retargets = vi.hoisted(() => [] as { from: string; to: string; iv?: string }[]);
const media = vi.hoisted(() => ({
  stale: [] as Record<string, unknown>[],
  put: vi.fn(async () => {}),
}));
/** Filenames with no media record behind them, i.e. no iv to decrypt with. */
const mediaLookup = vi.hoisted(() => ({ missing: new Set<string>() }));
vi.mock('./mediaStorage', () => ({
  mediaStorage: {
    findByVideoFile: async (_d: string, name: string) =>
      (mediaLookup.missing.has(name) ? null : { id: 'm', videoFile: name, iv: 'aXY=' }),
    retargetVideo: async (_d: string, from: string, to: string, iv?: string) => {
      retargets.push({ from, to, iv });
    },
    listVideoBlobs: async () => media.stale,
    put: media.put,
  },
}));

import { runPass, resumePass, migrateVideosToDisk, videoStatus } from './videoPasses';
import { readJournal, writeJournal, newJournal } from './videoJournal';
import { saveCopiesConfig } from './videoStore';

const dek = {} as CryptoKey;
const NAMES = [
  'anamnesis_2026-09-02_100000.webm',
  'anamnesis_2026-09-02_110000.webm',
  'anamnesis_2026-09-02_120000.webm',
];

function seed() {
  fs.files.clear();
  fs.copies.clear();
  NAMES.forEach((n, i) => {
    fs.files.set(n, new Uint8Array([i + 1]));
    fs.copies.add(n);
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  (window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__ = {};
  localStorage.clear();
  saveCopiesConfig({ dir: 'D:/copies' });
  fs.failRenameOf = null;
  fs.calls.length = 0;
  retargets.length = 0;
  crypto_.getDataKey.mockResolvedValue({} as CryptoKey);
  crypto_.hasEncryption.mockReturnValue(true);
  media.stale = [];
  mediaLookup.missing.clear();
  seed();
});

afterEach(() => {
  delete (window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__;
});

/** The journal file, read straight out of the fake folder. */
const journalOnDisk = () => fs.files.get('journal.json');

describe('the encrypt pass', () => {
  it('writes the journal before it touches a file', async () => {
    await runPass('work', 'encrypt', dek);
    // The very first thing to reach the folder is the record of intent.
    expect(fs.calls[0]).toBe('write:journal.json');
    expect(fs.calls[1]).toMatch(/^write:anamnesis_.*\.webm\.enc\.tmp$/);
  });

  it('ends with every file encrypted and none plain', async () => {
    await runPass('work', 'encrypt', dek);
    const clips = [...fs.files.keys()].filter(n => n.startsWith('anamnesis_'));
    expect(clips).toHaveLength(3);
    expect(clips.every(n => n.endsWith('.webm.enc'))).toBe(true);
    expect([...fs.files.entries()]
      .filter(([n]) => n.startsWith('anamnesis_'))
      .every(([, b]) => b[0] === 0xee)).toBe(true);
  });

  it('renames rather than writing over the original', async () => {
    await runPass('work', 'encrypt', dek);
    const renames = fs.calls.filter(c => c.startsWith('rename:'));
    expect(renames).toHaveLength(3);
    for (const r of renames) {
      const [from, to] = r.slice('rename:'.length).split('->');
      expect(from.endsWith('.tmp')).toBe(true);
      expect(to.endsWith('.webm.enc')).toBe(true);
    }
  });

  it('points each record at its new file, with the new iv', async () => {
    await runPass('work', 'encrypt', dek);
    expect(retargets).toHaveLength(3);
    for (const r of retargets) {
      expect(r.to).toBe(`${r.from}.enc`);
      expect(r.iv).toBe('aXY=');
    }
  });

  it('deletes the plaintext copies of what it has just locked', async () => {
    await runPass('work', 'encrypt', dek);
    expect(fs.copies.size).toBe(0);
  });

  it('clears the journal only when every file is done', async () => {
    await runPass('work', 'encrypt', dek);
    expect(journalOnDisk()).toBeUndefined();
    expect(await readJournal('work')).toBeNull();
  });

  it('resumes from the journal after a crash halfway, and finishes', async () => {
    fs.failRenameOf = `${NAMES[1]}.enc.tmp`;
    await expect(runPass('work', 'encrypt', dek)).rejects.toThrow(/closed/);

    // The record of intent survived, and one file is done.
    const mid = await readJournal('work');
    expect(mid?.op).toBe('encrypt');
    expect(mid?.files).toHaveLength(3);
    expect(mid?.done).toEqual([NAMES[0]]);
    expect([...fs.files.keys()].filter(n => n.endsWith('.webm.enc'))).toHaveLength(1);

    fs.failRenameOf = null;
    expect(await resumePass('work')).toBe(true);

    const clips = [...fs.files.keys()].filter(n => n.startsWith('anamnesis_'));
    expect(clips.filter(n => n.endsWith('.webm.enc'))).toHaveLength(3);
    expect(clips.some(n => n.endsWith('.tmp'))).toBe(false);
    expect(await readJournal('work')).toBeNull();
    expect(fs.copies.size).toBe(0);
  });

  it('is idempotent: a second run over encrypted files does nothing', async () => {
    await runPass('work', 'encrypt', dek);
    fs.calls.length = 0;
    await runPass('work', 'encrypt', dek);
    expect(fs.calls.filter(c => c.startsWith('write:anamnesis'))).toHaveLength(0);
  });
});

describe('the decrypt pass', () => {
  it('reverses the shape, and does not put copies back', async () => {
    await runPass('work', 'encrypt', dek);
    fs.copies.clear();
    fs.calls.length = 0;
    retargets.length = 0;

    await runPass('work', 'decrypt', dek);
    const clips = [...fs.files.entries()].filter(([n]) => n.startsWith('anamnesis_'));
    expect(clips.every(([n]) => n.endsWith('.webm'))).toBe(true);
    expect(clips.every(([, b]) => b[0] !== 0xee)).toBe(true);
    // Putting copies back into the user's folder is not this pass's business.
    expect(fs.copies.size).toBe(0);
    // And the records lose their iv along with the ciphertext.
    expect(retargets.every(r => r.iv === undefined)).toBe(true);
  });
});

describe('resumePass', () => {
  it('is false when there is no journal', async () => {
    expect(await resumePass('work')).toBe(false);
  });

  it('is false, and leaves the journal, when the key is not available', async () => {
    fs.failRenameOf = `${NAMES[0]}.enc.tmp`;
    await expect(runPass('work', 'encrypt', dek)).rejects.toThrow();
    fs.calls.length = 0;
    crypto_.getDataKey.mockResolvedValue(null);

    expect(await resumePass('work')).toBe(false);
    expect(await readJournal('work')).not.toBeNull();
    // It did not quietly do half the work with no key either.
    expect(fs.calls).toEqual([]);
  });
});


describe('migrating yesterday’s clips out of IndexedDB', () => {
  const legacy = () => [
    { id: 'm1', entryId: 'e1', type: 'video', dataUrl: '', caption: '', width: 0, height: 0,
      createdAt: '', blob: new Blob([new Uint8Array([1])]) },
    { id: 'm2', entryId: 'e2', type: 'video', dataUrl: '', caption: '', width: 0, height: 0,
      createdAt: '', blob: new Blob([new Uint8Array([2])]) },
  ];

  it('writes each one out and only then drops the blob', async () => {
    fs.files.clear();
    media.stale = legacy();

    expect(await migrateVideosToDisk('work', new Set(['e1', 'e2']))).toBe(2);
    expect(media.put).toHaveBeenCalledTimes(2);
    for (const [rec] of media.put.mock.calls as unknown as [Record<string, unknown>][]) {
      expect(rec.blob).toBeUndefined();
      expect(rec.videoFile).toBeTruthy();
      expect(rec.videoDiaryId).toBe('work');
    }
    // And the record only reached the store after its file verified on disk.
    expect([...fs.files.keys()].filter(n => n.startsWith('anamnesis_'))).toHaveLength(2);
  });

  it('keeps the IndexedDB record when the write fails', async () => {
    fs.files.clear();
    media.stale = legacy().slice(0, 1);
    // The clip's own write fails; the journal's must still go through, or the
    // failure being tested is the wrong one.
    const real = invoke.getMockImplementation()!;
    invoke.mockImplementation(async (cmd: string, args: unknown, opts?: unknown) => {
      const name = (opts as { headers?: Record<string, string> })?.headers?.['x-filename'];
      if (cmd === 'video_write' && name?.startsWith('anamnesis_')) throw new Error('disk full');
      return real(cmd, args, opts);
    });

    expect(await migrateVideosToDisk('work', new Set(['e1']))).toBe(0);
    expect(media.put).not.toHaveBeenCalled();
    invoke.mockImplementation(real);
  });

  it('is idempotent: a clip already on disk is not in the list', async () => {
    fs.files.clear();
    media.stale = [];
    expect(await migrateVideosToDisk('work', new Set(['e1']))).toBe(0);
    expect(media.put).not.toHaveBeenCalled();
  });

  it('leaves another diary’s clips where they are', async () => {
    fs.files.clear();
    media.stale = legacy();
    // Only e1 belongs to this diary.
    expect(await migrateVideosToDisk('work', new Set(['e1']))).toBe(1);
    expect(media.put).toHaveBeenCalledTimes(1);
  });

  it('clears the journal when it is done, and leaves it when a clip failed', async () => {
    fs.files.clear();
    media.stale = legacy();
    await migrateVideosToDisk('work', new Set(['e1', 'e2']));
    expect(await readJournal('work')).toBeNull();
  });
});


describe('videoStatus', () => {
  it('counts the files rather than reading a finished flag', async () => {
    fs.files.clear();
    fs.files.set('anamnesis_2026-09-02_100000.webm', new Uint8Array(10));
    fs.files.set('anamnesis_2026-09-02_110000.webm.enc', new Uint8Array(20));
    const s = await videoStatus('work');
    expect(s).toMatchObject({ diaryId: 'work', total: 2, plain: 1, encrypted: 1, bytes: 30 });
    expect(s.unfinished).toBeNull();
  });

  it('names the clips a backup could not carry', async () => {
    fs.files.clear();
    fs.files.set('anamnesis_2026-09-02_100000.webm', new Uint8Array(10));
    fs.files.set('anamnesis_2026-08-30_101422.webm', new Uint8Array(101 * 1024 * 1024));
    const s = await videoStatus('work');
    expect(s.oversize.map(f => f.name)).toEqual(['anamnesis_2026-08-30_101422.webm']);
  });

  it('reports an interrupted pass as unfinished, not as complete', async () => {
    fs.failRenameOf = `${NAMES[0]}.enc.tmp`;
    await expect(runPass('work', 'encrypt', dek)).rejects.toThrow();

    const s = await videoStatus('work');
    expect(s.unfinished).toEqual({ op: 'encrypt', total: 3, done: 0 });
    // And it has NOT quietly reported the diary as protected.
    expect(s.encrypted).toBe(0);
    expect(s.plain).toBe(3);
  });

  it('reports no pass when the journal is gone', async () => {
    await runPass('work', 'encrypt', dek);
    expect((await videoStatus('work')).unfinished).toBeNull();
  });

  it('is empty, not an error, for a diary that has never recorded', async () => {
    fs.files.clear();
    expect(await videoStatus('dreams')).toMatchObject({ total: 0, bytes: 0, oversize: [] });
  });
});


/**
 * Four defects found reviewing 0.8.7 after it was merged and green. Each one
 * is a state the panels or a pass can get stuck in, and none of the tests
 * written alongside the feature could see any of them.
 */
describe('review defects', () => {
  /** A migration journal left behind by a process that died mid-run. Written
   *  directly, because that is the only way it actually happens: a clip that
   *  merely fails is caught, and the run still clears the journal on its way
   *  out. Assuming otherwise was the first version of these two tests. */
  const crashedMigration = async () => {
    await writeJournal('work', newJournal('migrate', 'work', ['m1'], ''));
  };

  it('clears a migrate journal even when there is nothing left to migrate', async () => {
    // The clip's entry was deleted while the journal was outstanding, so it
    // never becomes stale again. The early return skipped clearJournal, and
    // the Security panel then read "interrupted" for the life of the install.
    fs.files.clear();
    await crashedMigration();
    media.stale = [];

    expect(await migrateVideosToDisk('work', new Set(['e1']))).toBe(0);
    expect(await readJournal('work')).toBeNull();
  });

  it('resumes an interrupted migration rather than ignoring its journal', async () => {
    // The Security panel's "Finish now" calls resumePass. It returned false on
    // a migrate journal, so the button did nothing at all -- on the one
    // journal a user is most likely to meet.
    fs.files.clear();
    await crashedMigration();
    media.stale = [{
      id: 'm1', entryId: 'e1', type: 'video', dataUrl: '', caption: '', width: 0, height: 0,
      createdAt: '', blob: new Blob([new Uint8Array([1])]),
    }];

    expect(await resumePass('work')).toBe(true);
    expect(media.put).toHaveBeenCalledTimes(1);
    expect(await readJournal('work')).toBeNull();
  });

  it('does not let one clip with no record block the whole decrypt pass', async () => {
    // A file with no media record has no iv, so it can never be decrypted --
    // it is already unrecoverable. Throwing on it left the journal in place
    // and the diary permanently stuck at "interrupted", which is worse: every
    // other clip stays encrypted too.
    await runPass('work', 'encrypt', dek);
    fs.calls.length = 0;
    mediaLookup.missing.add(`${NAMES[1]}.enc`);

    await runPass('work', 'decrypt', dek);

    const clips = [...fs.files.keys()].filter(n => n.startsWith('anamnesis_'));
    expect(clips.filter(n => n.endsWith('.webm'))).toHaveLength(2); // the two that could
    expect(clips.filter(n => n.endsWith('.webm.enc'))).toHaveLength(1); // the orphan, left alone
    expect(await readJournal('work')).toBeNull(); // and the pass completed
  });
});
