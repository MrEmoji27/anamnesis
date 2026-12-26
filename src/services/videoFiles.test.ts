/**
 * The naming rule is a privacy rule, not a formatting one.
 *
 * A filename stays visible to anyone browsing the folder even when the clip's
 * contents are safely encrypted, so a name carrying an entry title would
 * announce what a locked diary is about while the lock worked perfectly. These
 * tests exist to make that impossible to reintroduce.
 */
import { describe, it, expect } from 'vitest';
import {
  videoFileName, isVideoFileName, isEncryptedFileName, plainNameFor, encryptedNameFor,
  shouldEncryptVideo, embedsInBackup, formatBytes, BACKUP_EMBED_LIMIT_BYTES,
} from './videoFiles';

// 2026-09-02 14:32:07 local time, whatever zone the runner is in.
const at = (h: number, m: number, s: number) => new Date(2026, 8, 2, h, m, s);

describe('videoFileName', () => {
  it('is the date and the time, and nothing else', () => {
    expect(videoFileName(at(14, 32, 7), false)).toBe('anamnesis_2026-09-02_143207.webm');
  });

  it('marks an encrypted clip with the extension, not with the name', () => {
    expect(videoFileName(at(9, 5, 3), true)).toBe('anamnesis_2026-09-02_090503.webm.enc');
  });

  it('carries no title and no diary name, whatever it is handed', () => {
    // The builder takes neither. This asserts the shape rather than the
    // absence of an argument, so a later signature change fails here.
    const name = videoFileName(at(23, 59, 59), false);
    expect(name).toMatch(/^anamnesis_\d{4}-\d{2}-\d{2}_\d{6}\.webm$/);
  });

  it('never overwrites a clip recorded in the same second', () => {
    const existing = new Set(['anamnesis_2026-09-02_143207.webm']);
    const second = videoFileName(at(14, 32, 7), false, n => existing.has(n));
    expect(second).toBe('anamnesis_2026-09-02_143207-2.webm');

    existing.add(second);
    expect(videoFileName(at(14, 32, 7), false, n => existing.has(n)))
      .toBe('anamnesis_2026-09-02_143207-3.webm');
  });

  it('puts the collision suffix before the extension on an encrypted clip too', () => {
    const existing = new Set(['anamnesis_2026-09-02_143207.webm.enc']);
    expect(videoFileName(at(14, 32, 7), true, n => existing.has(n)))
      .toBe('anamnesis_2026-09-02_143207-2.webm.enc');
  });
});

describe('name predicates', () => {
  it('recognizes ours and refuses everything else', () => {
    expect(isVideoFileName('anamnesis_2026-09-02_143207.webm')).toBe(true);
    expect(isVideoFileName('anamnesis_2026-09-02_143207.webm.enc')).toBe(true);
    expect(isVideoFileName('journal.json')).toBe(false);
    expect(isVideoFileName('anamnesis_2026-09-02_143207.webm.part')).toBe(false);
    expect(isVideoFileName('holiday.webm')).toBe(false);
  });

  it('tells encrypted from plain by the extension alone', () => {
    expect(isEncryptedFileName('anamnesis_2026-09-02_143207.webm.enc')).toBe(true);
    expect(isEncryptedFileName('anamnesis_2026-09-02_143207.webm')).toBe(false);
  });

  it('converts between the two names without touching the timestamp', () => {
    expect(encryptedNameFor('anamnesis_2026-09-02_143207.webm')).toBe('anamnesis_2026-09-02_143207.webm.enc');
    expect(plainNameFor('anamnesis_2026-09-02_143207.webm.enc')).toBe('anamnesis_2026-09-02_143207.webm');
    // Idempotent, so a resumed pass cannot double a suffix.
    expect(encryptedNameFor('anamnesis_2026-09-02_143207.webm.enc')).toBe('anamnesis_2026-09-02_143207.webm.enc');
    expect(plainNameFor('anamnesis_2026-09-02_143207.webm')).toBe('anamnesis_2026-09-02_143207.webm');
  });
});

describe('shouldEncryptVideo', () => {
  it('leaves a diary with no password alone', () => {
    expect(shouldEncryptVideo({ hasPassword: false, videoEncrypt: true })).toBe(false);
    expect(shouldEncryptVideo({ hasPassword: false, videoEncrypt: false })).toBe(false);
  });

  it('encrypts a locked diary unless the opt-out is explicit', () => {
    expect(shouldEncryptVideo({ hasPassword: true, videoEncrypt: true })).toBe(true);
    expect(shouldEncryptVideo({ hasPassword: true, videoEncrypt: false })).toBe(false);
  });
});

describe('embedsInBackup', () => {
  it('embeds at the limit and skips past it', () => {
    expect(embedsInBackup(BACKUP_EMBED_LIMIT_BYTES)).toBe(true);
    expect(embedsInBackup(BACKUP_EMBED_LIMIT_BYTES + 1)).toBe(false);
    expect(embedsInBackup(0)).toBe(true);
  });
});

describe('formatBytes', () => {
  it('reads the way the panel has to print it', () => {
    expect(formatBytes(0)).toBe('0 B');
    expect(formatBytes(820 * 1024 * 1024)).toBe('820 MB');
    expect(formatBytes(2.1 * 1024 * 1024 * 1024)).toBe('2.1 GB');
  });
});
