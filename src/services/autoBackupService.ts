// ─────────────────────────────────────────────────────────────────────────────
// v0.7.0 — scheduled auto-backup (daily/weekly to a user-chosen
// folder with rotation, catch-up on launch, no background daemon).
//
// Backs up EVERY diary (one file each) so it is a real safety net, not just
// the active diary. File IO goes through the prefix-restricted Rust commands
// backup_write / backup_list / backup_delete.
// ─────────────────────────────────────────────────────────────────────────────

import { buildFullBackup, serializeScheduledBackup } from './backup';
import { loadSnapshot } from './db';
import { diaryService } from './diaryService';

const KEY = 'anamnesis.autoBackup';
const FILE_PREFIX = 'anamnesis-auto-';

export type AutoBackupFrequency = 'daily' | 'weekly';

export type AutoBackupConfig = {
  enabled: boolean;
  frequency: AutoBackupFrequency;
  dir: string;
  keepLast: number;
  lastRunAt: string | null; // ISO
};

export const AUTO_BACKUP_DEFAULTS: AutoBackupConfig = {
  enabled: false,
  frequency: 'daily',
  dir: '',
  keepLast: 5,
  lastRunAt: null,
};

// ── pure helpers (unit-tested) ───────────────────────────────────────────────

const PERIOD_MS: Record<AutoBackupFrequency, number> = {
  daily: 24 * 3_600_000,
  weekly: 7 * 24 * 3_600_000,
};

/** Due when never run, or when at least one full period has elapsed (covers missed runs). */
export function isBackupDue(lastRunAt: string | null, frequency: AutoBackupFrequency, now: Date): boolean {
  if (!lastRunAt) return true;
  const last = Date.parse(lastRunAt);
  if (Number.isNaN(last)) return true;
  return now.getTime() - last >= PERIOD_MS[frequency];
}

/**
 * v0.7.5 (R2): when the next scheduled backup is due. null = never run yet (due
 * immediately). A time in the past means it's overdue (e.g. app was closed).
 */
export function nextBackupAt(lastRunAt: string | null, frequency: AutoBackupFrequency): Date | null {
  if (!lastRunAt) return null;
  const last = Date.parse(lastRunAt);
  if (Number.isNaN(last)) return null;
  return new Date(last + PERIOD_MS[frequency]);
}

/** Human-friendly schedule status for the settings UI. */
export function backupScheduleLabel(
  lastRunAt: string | null,
  frequency: AutoBackupFrequency,
  now = new Date(),
): string {
  if (isBackupDue(lastRunAt, frequency, now)) {
    return lastRunAt ? 'Next backup: due now (runs shortly)' : 'Next backup: at next launch';
  }
  const next = nextBackupAt(lastRunAt, frequency)!;
  const diffMs = next.getTime() - now.getTime();
  const hours = Math.round(diffMs / 3_600_000);
  if (hours < 1) return 'Next backup: within the hour';
  if (hours < 24) return `Next backup: in ~${hours} ${hours === 1 ? 'hour' : 'hours'}`;
  const days = Math.round(hours / 24);
  return `Next backup: in ~${days} ${days === 1 ? 'day' : 'days'}`;
}

/** Given an ASCENDING-sorted file list for one diary, pick rotation victims. */
export function filesToDelete(sortedFiles: string[], keepLast: number): string[] {
  if (keepLast < 1) keepLast = 1;
  return sortedFiles.slice(0, Math.max(0, sortedFiles.length - keepLast));
}

export function autoBackupFilename(diaryId: string, now: Date): string {
  const stamp = now.toISOString().slice(0, 19).replace(/[T:]/g, '-');
  const safeId = diaryId.replace(/[^a-zA-Z0-9_-]/g, '_');
  return `${FILE_PREFIX}${safeId}-${stamp}.json`;
}

export const diaryFilePrefix = (diaryId: string): string =>
  `${FILE_PREFIX}${diaryId.replace(/[^a-zA-Z0-9_-]/g, '_')}-`;

// ── config ───────────────────────────────────────────────────────────────────

export function loadAutoBackupConfig(): AutoBackupConfig {
  try {
    const raw = localStorage.getItem(KEY);
    return raw ? { ...AUTO_BACKUP_DEFAULTS, ...JSON.parse(raw) } : { ...AUTO_BACKUP_DEFAULTS };
  } catch {
    return { ...AUTO_BACKUP_DEFAULTS };
  }
}

export function saveAutoBackupConfig(patch: Partial<AutoBackupConfig>): AutoBackupConfig {
  const next = { ...loadAutoBackupConfig(), ...patch };
  localStorage.setItem(KEY, JSON.stringify(next));
  return next;
}

// ── runner ───────────────────────────────────────────────────────────────────

const isTauri = (): boolean =>
  typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;

export type AutoBackupRun = { ran: boolean; diaries: number; errors: string[] };

/**
 * Run a backup of all diaries if one is due. Called on app launch and from a
 * coarse in-app timer; safe to call repeatedly.
 */
export async function runAutoBackupIfDue(now = new Date()): Promise<AutoBackupRun> {
  const cfg = loadAutoBackupConfig();
  if (!cfg.enabled || !cfg.dir || !isTauri()) return { ran: false, diaries: 0, errors: [] };
  if (!isBackupDue(cfg.lastRunAt, cfg.frequency, now)) return { ran: false, diaries: 0, errors: [] };
  return runAutoBackupNow(now);
}

/** Unconditional run (also used by the "Back up now" button). */
export async function runAutoBackupNow(now = new Date()): Promise<AutoBackupRun> {
  const cfg = loadAutoBackupConfig();
  const errors: string[] = [];
  let count = 0;
  if (!cfg.dir || !isTauri()) return { ran: false, diaries: 0, errors: ['No backup folder configured.'] };

  const { invoke } = await import('@tauri-apps/api/core');
  const diaries = diaryService.loadList().diaries;

  for (const diary of diaries) {
    try {
      const snap = await loadSnapshot(diary.id);
      const backup = await buildFullBackup(diary.id, diary.name, snap.entries, snap.audioNotes);
      // v0.9.0 - sealed with the diary's own key when it has a password;
      // a locked diary throws here, before anything reaches the disk.
      const payload = await serializeScheduledBackup(backup);
      await invoke<string>('backup_write', {
        dir: cfg.dir,
        filename: autoBackupFilename(diary.id, now),
        contents: payload,
      });
      // Rotate old files for this diary.
      const files = await invoke<string[]>('backup_list', { dir: cfg.dir, prefix: diaryFilePrefix(diary.id) });
      for (const victim of filesToDelete(files, cfg.keepLast)) {
        await invoke('backup_delete', { dir: cfg.dir, filename: victim }).catch(() => {});
      }
      count++;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      errors.push(`${diary.name}: ${msg}`);
      console.error('[anamnesis/auto-backup] failed for diary', diary.id, err);
    }
  }

  if (count > 0) saveAutoBackupConfig({ lastRunAt: now.toISOString() });
  return { ran: count > 0, diaries: count, errors };
}

/** Coarse re-check while the app stays open (no background daemon). */
export function startAutoBackupTimer(): () => void {
  const id = setInterval(() => { void runAutoBackupIfDue(); }, 6 * 3_600_000);
  return () => clearInterval(id);
}

/** Folder picker via the dialog plugin; returns the chosen dir or null. */
export async function pickBackupFolder(): Promise<string | null> {
  if (!isTauri()) return null;
  const { open } = await import('@tauri-apps/plugin-dialog');
  const dir = await open({ directory: true, multiple: false, title: 'Choose backup folder' });
  return typeof dir === 'string' ? dir : null;
}
