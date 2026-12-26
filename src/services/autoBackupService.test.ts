import { describe, it, expect } from 'vitest';
import { isBackupDue, filesToDelete, autoBackupFilename, diaryFilePrefix, nextBackupAt, backupScheduleLabel } from './autoBackupService';

describe('isBackupDue', () => {
  const now = new Date('2026-06-12T12:00:00Z');

  it('is due when never run or timestamp is garbage', () => {
    expect(isBackupDue(null, 'daily', now)).toBe(true);
    expect(isBackupDue('not-a-date', 'daily', now)).toBe(true);
  });

  it('daily: due after >=24h, not before', () => {
    expect(isBackupDue('2026-06-11T11:59:00Z', 'daily', now)).toBe(true);
    expect(isBackupDue('2026-06-11T13:00:00Z', 'daily', now)).toBe(false);
  });

  it('weekly: due after >=7 days — a missed run is caught on next launch', () => {
    expect(isBackupDue('2026-06-01T12:00:00Z', 'weekly', now)).toBe(true); // 11 days ago
    expect(isBackupDue('2026-06-08T12:00:00Z', 'weekly', now)).toBe(false);
  });
});

describe('rotation', () => {
  it('keeps the newest N of an ascending list', () => {
    const files = ['a-2026-01-01.json', 'a-2026-01-02.json', 'a-2026-01-03.json', 'a-2026-01-04.json'];
    expect(filesToDelete(files, 2)).toEqual(['a-2026-01-01.json', 'a-2026-01-02.json']);
    expect(filesToDelete(files, 5)).toEqual([]);
    expect(filesToDelete(files, 0)).toEqual(files.slice(0, 3)); // floor of 1
  });
});

describe('filenames', () => {
  it('are prefix-scoped per diary and sortable by timestamp', () => {
    const now = new Date('2026-06-12T09:30:15Z');
    const name = autoBackupFilename('my diary!', now);
    expect(name).toBe('anamnesis-auto-my_diary_-2026-06-12-09-30-15.json');
    expect(name.startsWith(diaryFilePrefix('my diary!'))).toBe(true);
  });
});

describe('nextBackupAt', () => {
  it('is one period after the last run', () => {
    const next = nextBackupAt('2026-06-12T00:00:00Z', 'daily');
    expect(next?.toISOString()).toBe('2026-06-13T00:00:00.000Z');
  });
  it('returns null when never run', () => {
    expect(nextBackupAt(null, 'daily')).toBeNull();
  });
});

describe('backupScheduleLabel', () => {
  const now = new Date('2026-06-12T12:00:00Z');
  it('reports due-now when a full period has elapsed', () => {
    expect(backupScheduleLabel('2026-06-11T00:00:00Z', 'daily', now)).toMatch(/due now/);
  });
  it('reports a launch run when never backed up', () => {
    expect(backupScheduleLabel(null, 'daily', now)).toMatch(/at next launch/);
  });
  it('counts down in hours within a day', () => {
    // last run 6h ago, daily → ~18h to go
    expect(backupScheduleLabel('2026-06-12T06:00:00Z', 'daily', now)).toBe('Next backup: in ~18 hours');
  });
  it('counts down in days for weekly', () => {
    expect(backupScheduleLabel('2026-06-11T12:00:00Z', 'weekly', now)).toBe('Next backup: in ~6 days');
  });
});
