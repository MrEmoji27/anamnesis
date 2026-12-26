// @vitest-environment jsdom
//
// Scheduled backups of a password-protected diary are sealed with that
// diary's own data key. Before this, every scheduled backup was written as
// plain JSON -- the whole diary, readable -- however locked the diary was.
import { beforeEach, describe, expect, it } from 'vitest';
import {
  backupUnlockKind,
  restorePromptCopy,
  decryptBackup,
  decryptBackupWithUnlockedDiary,
  DiaryKeyUnavailableError,
  isEncryptedBackup,
  parseAny,
  serializeBackup,
  serializeScheduledBackup,
  type FullBackup,
} from './backup';
import { diaryService } from './diaryService';
import { clearAllDataKeys, clearDataKey } from './diaryEncryption';
import { DecryptError } from './cryptoService';
import { DOCUMENT_VERSION } from '../document/model';
import type { Entry } from '../types';

const SECRET_WORDS = 'the letter I never sent';

const entry = (id: string, date: string, content: string): Entry => ({
  id,
  date,
  title: 'Private',
  content,
  tags: ['private'],
  bookmarked: false,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
});

const backupOf = (diaryId: string): FullBackup => ({
  version: 4,
  documentVersion: DOCUMENT_VERSION,
  appVersion: '0.9.0-test',
  exportedAt: '2026-09-27T00:00:00.000Z',
  diaryId,
  diaryName: 'Journal',
  entries: [entry('e1', '2026-09-27', SECRET_WORDS)],
  audioNotes: [],
  media: [],
  audioBlobs: {},
});

/** A diary with a password, unlocked (its data key is in memory). */
async function unlockedDiary(password = 'correct horse') {
  const d = await diaryService.create('Journal', '#3e7d6a');
  const recoveryKey = await diaryService.setPassword(d.id, password);
  return { id: d.id, password, recoveryKey: recoveryKey! };
}

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  clearAllDataKeys();
});

describe('scheduled backup of a diary with a password', () => {
  it('does not contain the words in readable form', async () => {
    const { id } = await unlockedDiary();
    const out = await serializeScheduledBackup(backupOf(id));
    expect(out).not.toContain(SECRET_WORDS);
    expect(out).not.toContain('Private');
    expect(isEncryptedBackup(out)).toBe(true);
  });

  it('opens with the diary password', async () => {
    const { id, password } = await unlockedDiary();
    const out = await serializeScheduledBackup(backupOf(id));
    const parsed = parseAny(await decryptBackup(out, password))!;
    expect(parsed.entries[0].content).toBe(SECRET_WORDS);
  });

  it('opens with the recovery key, for someone who forgot the password', async () => {
    const { id, recoveryKey } = await unlockedDiary();
    const out = await serializeScheduledBackup(backupOf(id));
    const parsed = parseAny(await decryptBackup(out, recoveryKey))!;
    expect(parsed.entries[0].content).toBe(SECRET_WORDS);
  });

  it('refuses a wrong password', async () => {
    const { id } = await unlockedDiary();
    const out = await serializeScheduledBackup(backupOf(id));
    await expect(decryptBackup(out, 'not the password')).rejects.toBeInstanceOf(DecryptError);
  });

  it('still opens with the old password after the diary password changes', async () => {
    // The backup carries the key wrapped as it was on the day it was made.
    const { id, password } = await unlockedDiary();
    const out = await serializeScheduledBackup(backupOf(id));
    await diaryService.setPassword(id, 'a new password', password);
    const parsed = parseAny(await decryptBackup(out, password))!;
    expect(parsed.entries[0].content).toBe(SECRET_WORDS);
  });

  it('is never written in the clear when the diary is locked', async () => {
    const { id } = await unlockedDiary();
    clearDataKey(id); // locked: the key is no longer in memory
    await expect(serializeScheduledBackup(backupOf(id))).rejects.toBeInstanceOf(DiaryKeyUnavailableError);
  });

  it('asks for the diary password, not a backup passphrase', async () => {
    const { id } = await unlockedDiary();
    const out = await serializeScheduledBackup(backupOf(id));
    expect(backupUnlockKind(out)).toBe('diary-password');
  });

  it('opens without asking while the same diary is unlocked', async () => {
    const { id } = await unlockedDiary();
    const out = await serializeScheduledBackup(backupOf(id));
    const json = await decryptBackupWithUnlockedDiary(out);
    expect(parseAny(json!)!.entries[0].content).toBe(SECRET_WORDS);
  });

  it('needs the password once that diary is locked again', async () => {
    const { id } = await unlockedDiary();
    const out = await serializeScheduledBackup(backupOf(id));
    clearDataKey(id);
    expect(await decryptBackupWithUnlockedDiary(out)).toBeNull();
  });
});

describe('scheduled backup of a diary without a password', () => {
  it('stays plain JSON, because there is no key to seal it with', async () => {
    const d = await diaryService.create('Open book', '#3e7d6a');
    const out = await serializeScheduledBackup(backupOf(d.id));
    expect(isEncryptedBackup(out)).toBe(false);
    expect(parseAny(out)!.entries[0].content).toBe(SECRET_WORDS);
  });
});

describe('manual passphrase backups are unchanged', () => {
  it('still ask for a passphrase', async () => {
    const out = await serializeBackup(backupOf('any'), 'my passphrase');
    expect(backupUnlockKind(out)).toBe('passphrase');
    expect(parseAny(await decryptBackup(out, 'my passphrase'))!.entries[0].content).toBe(SECRET_WORDS);
  });

  it('report nothing to unlock for a plain file', async () => {
    const out = await serializeBackup(backupOf('any'));
    expect(backupUnlockKind(out)).toBeNull();
  });
});

describe('the restore prompt', () => {
  it('asks for the diary password or recovery key for a scheduled backup', () => {
    const copy = restorePromptCopy('diary-password');
    expect(copy.message).toMatch(/password/i);
    expect(copy.message).toMatch(/recovery key/i);
    expect(copy.placeholder).not.toMatch(/passphrase/i);
    expect(copy.wrong).toMatch(/password or recovery key/i);
  });

  it('keeps asking for the passphrase for a manual encrypted backup', () => {
    const copy = restorePromptCopy('passphrase');
    expect(copy.message).toBe('This backup is encrypted. Enter its passphrase to continue.');
    expect(copy.placeholder).toBe('Backup passphrase');
    expect(copy.wrong).toBe('Wrong passphrase, try again.');
  });
});
