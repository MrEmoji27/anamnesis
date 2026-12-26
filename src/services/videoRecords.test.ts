// @vitest-environment jsdom
/**
 * Turning a recorded blob into a file, and the two things that must not happen
 * while doing it: plaintext written into a locked diary, and an IndexedDB
 * record pointing at a file that is not there or is the wrong size.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import type { MediaItem } from '../types';

const files = vi.hoisted(() => new Map<string, number>());

const store = vi.hoisted(() => ({
  isVideoFileStore: vi.fn(() => true),
  listVideos: vi.fn(async () => [...files.entries()].map(([name, size]) => ({ name, size }))),
  writeVideo: vi.fn(async (_d: string, name: string, bytes: Uint8Array) => {
    files.set(name, bytes.length);
    return `C:/data/videos/work/${name}`;
  }),
  deleteVideo: vi.fn(async (_d: string, name: string) => { files.delete(name); }),
  renameVideo: vi.fn(async () => {}),
  deleteVideoDir: vi.fn(async () => {}),
  loadCopiesConfig: vi.fn(() => ({ dir: '' })),
  saveCopiesConfig: vi.fn(() => {}),
  copyOut: vi.fn(async () => ''),
  deleteCopy: vi.fn(async () => {}),
  playbackUrl: vi.fn(async () => 'asset://localhost/C:/data/videos/work/a.webm'),
  readVideo: vi.fn(async () => new Uint8Array([5, 5, 5])),
}));
vi.mock('./videoStore', () => store);

const crypto_ = vi.hoisted(() => ({
  hasEncryption: vi.fn(() => false),
  getDataKey: vi.fn(async () => null as CryptoKey | null),
  encryptBlob: vi.fn(async (b: Blob) => ({
    encryptedBlob: new Blob([new Uint8Array([9, 9, 9, 9])]),
    iv: 'aXY=', originalType: b.type,
  })),
  decryptBlob: vi.fn(async () => new Blob([new Uint8Array([1, 2, 3])], { type: 'video/webm' })),
}));
vi.mock('./diaryEncryption', () => crypto_);

vi.mock('./settingsService', () => ({
  settingsService: { load: () => ({ videoEncrypt: true }) },
}));

import {
  writeVideoRecord, isFileBackedVideo, videoDisplayUrl, deleteVideoRecord, videoForBackup,
  describeSkippedVideos,
} from './videoRecords';
import { BACKUP_EMBED_LIMIT_BYTES } from './videoFiles';

const clip = (): MediaItem => ({
  id: 'm1', entryId: 'e1', type: 'video', dataUrl: '',
  blob: new Blob([new Uint8Array([1, 2, 3])], { type: 'video/webm' }),
  caption: '', width: 1280, height: 720, createdAt: '2026-09-02T14:32:07.000Z',
});

/** The recorder stamps the name from the clock, so it has to be pinned or the
 *  expected filename is whenever the suite happened to run. */
const RECORDED_AT = new Date(2026, 8, 2, 14, 32, 7);
const PLAIN = 'anamnesis_2026-09-02_143207.webm';
const ENC = 'anamnesis_2026-09-02_143207.webm.enc';

beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(RECORDED_AT);
  files.clear();
  store.isVideoFileStore.mockReturnValue(true);
  store.loadCopiesConfig.mockReturnValue({ dir: '' });
  store.playbackUrl.mockResolvedValue('asset://localhost/C:/data/videos/work/a.webm');
  store.readVideo.mockResolvedValue(new Uint8Array([5, 5, 5]));
  store.copyOut.mockResolvedValue('');
  crypto_.hasEncryption.mockReturnValue(false);
  crypto_.getDataKey.mockResolvedValue(null);
});

afterEach(() => { vi.useRealTimers(); });

describe('writeVideoRecord', () => {
  it('writes a plain file for a diary with no password', async () => {
    const rec = await writeVideoRecord(clip(), 'journal');

    const [diaryId, filename, bytes] = store.writeVideo.mock.calls[0] as unknown as [string, string, Uint8Array];
    expect(diaryId).toBe('journal');
    expect(filename).toBe(PLAIN);
    expect(Array.from(bytes)).toEqual([1, 2, 3]);

    expect(rec.blob).toBeUndefined();
    expect(rec.videoFile).toBe(filename);
    expect(rec.videoDiaryId).toBe('journal');
    expect(rec.fileSize).toBe(3);
    expect(rec.iv).toBeUndefined();
    expect(crypto_.encryptBlob).not.toHaveBeenCalled();
  });

  it('encrypts for a diary with a password, and the extension says so', async () => {
    crypto_.hasEncryption.mockReturnValue(true);
    crypto_.getDataKey.mockResolvedValue({} as CryptoKey);

    const rec = await writeVideoRecord(clip(), 'work');
    expect(rec.videoFile).toBe(ENC);
    expect(rec.fileSize).toBe(4);
    expect(rec.iv).toBe('aXY=');
    expect(rec.originalType).toBe('video/webm');
    expect(crypto_.encryptBlob).toHaveBeenCalled();
  });

  it('refuses to write plaintext into a locked diary it cannot get the key for', async () => {
    crypto_.hasEncryption.mockReturnValue(true);
    crypto_.getDataKey.mockResolvedValue(null);
    await expect(writeVideoRecord(clip(), 'work')).rejects.toThrow(/locked|key/i);
    expect(store.writeVideo).not.toHaveBeenCalled();
  });

  it('deletes the file and throws when it does not read back at the right size', async () => {
    // A short write: the bytes reached disk truncated.
    store.writeVideo.mockImplementationOnce(async (_d: string, name: string) => {
      files.set(name, 1);
      return '';
    });
    await expect(writeVideoRecord(clip(), 'journal')).rejects.toThrow(/size|verify/i);
    expect(store.deleteVideo).toHaveBeenCalledWith('journal', PLAIN);
    expect(files.has(PLAIN)).toBe(false);
  });

  it('never overwrites a clip already in the folder', async () => {
    files.set(PLAIN, 3); // a clip already recorded in this same second
    const rec = await writeVideoRecord(clip(), 'journal');
    expect(rec.videoFile).toBe('anamnesis_2026-09-02_143207-2.webm');
    expect(files.get(PLAIN)).toBe(3); // and the first one is untouched
  });

  it('copies a plain clip to the copies folder, and an encrypted one never', async () => {
    store.loadCopiesConfig.mockReturnValue({ dir: 'D:/copies' });
    await writeVideoRecord(clip(), 'journal');
    expect(store.copyOut).toHaveBeenCalledWith('journal', PLAIN, 'D:/copies');

    store.copyOut.mockClear();
    files.clear();
    crypto_.hasEncryption.mockReturnValue(true);
    crypto_.getDataKey.mockResolvedValue({} as CryptoKey);
    await writeVideoRecord(clip(), 'work');
    expect(store.copyOut).not.toHaveBeenCalled();
  });

  it('keeps the recording when only the copy fails', async () => {
    store.loadCopiesConfig.mockReturnValue({ dir: 'D:/copies' });
    store.copyOut.mockRejectedValue(new Error('the drive is gone'));
    const rec = await writeVideoRecord(clip(), 'journal');
    expect(rec.videoFile).toBe(PLAIN);
  });

  it('hands the blob back untouched in the browser build', async () => {
    store.isVideoFileStore.mockReturnValue(false);
    const item = clip();
    const rec = await writeVideoRecord(item, 'journal');
    expect(rec).toBe(item);
    expect(store.writeVideo).not.toHaveBeenCalled();
  });
});

describe('isFileBackedVideo', () => {
  it('is true only for a video record that names a file', () => {
    expect(isFileBackedVideo({ ...clip(), videoFile: 'a.webm', videoDiaryId: 'j' })).toBe(true);
    expect(isFileBackedVideo(clip())).toBe(false);
    expect(isFileBackedVideo({ ...clip(), type: 'image', videoFile: 'a.webm', videoDiaryId: 'j' })).toBe(false);
    expect(isFileBackedVideo({ ...clip(), videoFile: 'a.webm' })).toBe(false); // no diary: unusable
  });
});

describe('videoDisplayUrl', () => {
  const onDisk = (over: Partial<MediaItem> = {}): MediaItem => ({
    ...clip(), blob: undefined,
    videoFile: 'anamnesis_2026-09-02_143207.webm', videoDiaryId: 'work', fileSize: 3,
    ...over,
  });

  beforeEach(() => {
    // Pinned so the assertion names a URL rather than a random object id.
    (URL as unknown as { createObjectURL: (b: Blob) => string }).createObjectURL = () => 'blob:fake';
  });

  it('streams a plain clip from disk and never reads its bytes', async () => {
    const url = await videoDisplayUrl(onDisk());
    expect(url).toBe('asset://localhost/C:/data/videos/work/a.webm');
    expect(store.readVideo).not.toHaveBeenCalled();
  });

  it('decrypts an encrypted clip to a blob URL', async () => {
    crypto_.getDataKey.mockResolvedValue({} as CryptoKey);
    const url = await videoDisplayUrl(onDisk({
      videoFile: 'anamnesis_2026-09-02_143207.webm.enc', iv: 'aXY=', originalType: 'video/webm',
    }));
    expect(url).toBe('blob:fake');
    expect(store.readVideo).toHaveBeenCalledWith('work', 'anamnesis_2026-09-02_143207.webm.enc');
    expect(crypto_.decryptBlob).toHaveBeenCalled();
  });

  it('returns null rather than a broken player when the key is not there', async () => {
    crypto_.getDataKey.mockResolvedValue(null);
    const url = await videoDisplayUrl(onDisk({
      videoFile: 'anamnesis_2026-09-02_143207.webm.enc', iv: 'aXY=', originalType: 'video/webm',
    }));
    expect(url).toBeNull();
  });

  it('returns null for a file that is gone, rather than throwing into the reader', async () => {
    store.playbackUrl.mockRejectedValue(new Error('no such file'));
    expect(await videoDisplayUrl(onDisk())).toBeNull();
  });

  it('leaves a record that is not file-backed alone', async () => {
    expect(await videoDisplayUrl(clip())).toBeNull();
    expect(store.playbackUrl).not.toHaveBeenCalled();
  });
});

describe('deleteVideoRecord', () => {
  const onDisk = (): MediaItem => ({
    ...clip(), blob: undefined,
    videoFile: 'anamnesis_2026-09-02_143207.webm', videoDiaryId: 'work',
  });

  it('removes the file the record points at', async () => {
    await deleteVideoRecord(onDisk());
    expect(store.deleteVideo).toHaveBeenCalledWith('work', 'anamnesis_2026-09-02_143207.webm');
  });

  it('leaves the external copy alone', async () => {
    store.loadCopiesConfig.mockReturnValue({ dir: 'D:/copies' });
    await deleteVideoRecord(onDisk());
    // The copies folder is the user's. Silently deleting out of it is not
    // something a backup folder should do.
    expect(store.deleteCopy).not.toHaveBeenCalled();
  });

  it('does nothing for a record that is not file-backed', async () => {
    await deleteVideoRecord(clip());
    expect(store.deleteVideo).not.toHaveBeenCalled();
  });

  it('does not throw when the file is already gone', async () => {
    store.deleteVideo.mockRejectedValueOnce(new Error('no such file'));
    await expect(deleteVideoRecord(onDisk())).resolves.toBeUndefined();
  });
});


describe('videoForBackup', () => {
  const onDisk = (over: Partial<MediaItem> = {}): MediaItem => ({
    ...clip(), blob: undefined,
    videoFile: PLAIN, videoDiaryId: 'work', fileSize: 3,
    ...over,
  });

  it('reads a clip under the limit and hands back a data URL', async () => {
    const out = await videoForBackup(onDisk());
    expect('dataUrl' in out).toBe(true);
    expect(store.readVideo).toHaveBeenCalledWith('work', PLAIN);
  });

  it('does not even read a clip over the limit', async () => {
    const out = await videoForBackup(onDisk({
      fileSize: BACKUP_EMBED_LIMIT_BYTES + 1, duration: 1800,
    }));
    // Not "reads it and then discards it" -- the read is what would cost
    // hundreds of megabytes of memory before failing.
    expect(store.readVideo).not.toHaveBeenCalled();
    expect(out).toEqual({
      skipped: {
        id: 'm1', entryId: 'e1', filename: PLAIN,
        size: BACKUP_EMBED_LIMIT_BYTES + 1, duration: 1800,
      },
    });
  });

  it('embeds a clip exactly at the limit', async () => {
    const out = await videoForBackup(onDisk({ fileSize: BACKUP_EMBED_LIMIT_BYTES }));
    expect('dataUrl' in out).toBe(true);
  });

  it('decrypts an encrypted clip before embedding it', async () => {
    crypto_.getDataKey.mockResolvedValue({} as CryptoKey);
    const out = await videoForBackup(onDisk({ videoFile: ENC, iv: 'aXY=', originalType: 'video/webm' }));
    expect('dataUrl' in out).toBe(true);
    expect(crypto_.decryptBlob).toHaveBeenCalled();
  });

  it('skips an encrypted clip whose key is not available, rather than embedding ciphertext', async () => {
    crypto_.getDataKey.mockResolvedValue(null);
    const out = await videoForBackup(onDisk({ videoFile: ENC, iv: 'aXY=' }));
    expect('skipped' in out).toBe(true);
    expect(crypto_.decryptBlob).not.toHaveBeenCalled();
  });

  it('skips a clip whose file has gone, rather than failing the whole backup', async () => {
    store.readVideo.mockRejectedValue(new Error('no such file'));
    const out = await videoForBackup(onDisk());
    expect('skipped' in out).toBe(true);
  });
});


describe('describeSkippedVideos', () => {
  it('says nothing at all when the backup carried everything', () => {
    expect(describeSkippedVideos([])).toBeNull();
  });

  it('names each clip and its size, so the gap is not a mystery', () => {
    const line = describeSkippedVideos([
      { id: 'a', entryId: 'e1', filename: 'anamnesis_2026-08-30_101422.webm', size: 820 * 1024 * 1024 },
      { id: 'b', entryId: 'e2', filename: 'anamnesis_2026-09-01_193044.webm', size: 612 * 1024 * 1024 },
    ]);
    expect(line).toContain('anamnesis_2026-08-30_101422.webm');
    expect(line).toContain('820 MB');
    expect(line).toContain('anamnesis_2026-09-01_193044.webm');
    expect(line).toContain('612 MB');
    // And it says where they are, which is what makes the skip acceptable.
    expect(line).toMatch(/on disk, in your video folder/);
  });

  it('reads correctly for a single clip', () => {
    const line = describeSkippedVideos([
      { id: 'a', entryId: 'e1', filename: 'one.webm', size: 200 * 1024 * 1024 },
    ]);
    expect(line).toContain('1 clip was too large');
    expect(line).toContain('It stays on disk');
  });
});
