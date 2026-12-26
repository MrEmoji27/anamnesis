// @vitest-environment jsdom
//
// What the scheduled backup actually hands to the disk. Only the Tauri file
// command and the snapshot loader are stood in for; the backup is built,
// serialized and sealed by the real code.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const written: Array<{ filename: string; contents: string }> = [];

vi.mock('@tauri-apps/api/core', () => ({
  invoke: vi.fn(async (cmd: string, args: { filename: string; contents: string }) => {
    if (cmd === 'backup_write') { written.push({ filename: args.filename, contents: args.contents }); return 'ok'; }
    if (cmd === 'backup_list') return [];
    return null;
  }),
}));

vi.mock('./db', async importOriginal => ({
  ...(await importOriginal<typeof import('./db')>()),
  upsertDiary: vi.fn(async () => {}),
  loadSnapshot: vi.fn(async () => ({
    entries: [{
      id: 'e1', date: '2026-09-27', title: 'Private', content: 'the letter I never sent',
      tags: [], bookmarked: false, createdAt: '2026-09-27T00:00:00.000Z', updatedAt: '2026-09-27T00:00:00.000Z',
    }],
    audioNotes: [],
  })),
}));

// Planner and expenses are not what this test is about; keep them out of SQLite.
vi.mock('./todoService', () => ({ todosForBackup: vi.fn(async () => []) }));
vi.mock('./expenseService', () => ({ expensesForBackup: vi.fn(async () => ({})) }));

import { runAutoBackupNow, saveAutoBackupConfig } from './autoBackupService';
import { diaryService } from './diaryService';
import { clearAllDataKeys, clearDataKey } from './diaryEncryption';
import { decryptBackup, isEncryptedBackup, parseAny } from './backup';

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  clearAllDataKeys();
  written.length = 0;
  (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = {};
  saveAutoBackupConfig({ enabled: true, dir: 'C:/backups' });
});

afterEach(() => {
  delete (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__;
});

describe('scheduled backup on disk', () => {
  it('seals a password-protected diary with its own key', async () => {
    const d = await diaryService.create('Journal', '#3e7d6a');
    await diaryService.setPassword(d.id, 'correct horse');

    const run = await runAutoBackupNow();

    const file = written.find(w => w.filename.includes(d.id.replace(/[^a-zA-Z0-9_-]/g, '_')))!;
    expect(run.errors).toEqual(expect.not.arrayContaining([expect.stringContaining('Journal')]));
    expect(file.contents).not.toContain('the letter I never sent');
    expect(isEncryptedBackup(file.contents)).toBe(true);
    expect(parseAny(await decryptBackup(file.contents, 'correct horse'))!.entries[0].content)
      .toBe('the letter I never sent');
  });

  it('writes nothing for a locked diary, and says why', async () => {
    const d = await diaryService.create('Journal', '#3e7d6a');
    await diaryService.setPassword(d.id, 'correct horse');
    clearDataKey(d.id);

    const run = await runAutoBackupNow();

    expect(written.some(w => w.filename.includes(d.id.replace(/[^a-zA-Z0-9_-]/g, '_')))).toBe(false);
    expect(run.errors.some(e => e.startsWith('Journal:') && /locked/i.test(e))).toBe(true);
  });
});
