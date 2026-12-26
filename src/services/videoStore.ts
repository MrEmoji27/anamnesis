// ─────────────────────────────────────────────────────────────────────────────
// v0.8.7 — the file half of video storage.
//
// Every function here is desktop-only. The browser build has no asset protocol
// and no path to hand out, so callers check `isVideoFileStore()` and fall back
// to the IndexedDB blob path that predates this release. That is not a
// courtesy: test:fit, test:reach, test:themes and the Playwright suite all run
// in a browser.
// ─────────────────────────────────────────────────────────────────────────────

import { isEncryptedFileName } from './videoFiles';

export type VideoFileInfo = { name: string; size: number };
export type CopiesConfig = { dir: string };

const COPIES_KEY = 'anamnesis.videoCopies';

export function isVideoFileStore(): boolean {
  return typeof window !== 'undefined'
    && (window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__ !== undefined;
}

async function core() {
  return import('@tauri-apps/api/core');
}

/** Creates the folder, widens the asset scope to it, and returns its path.
 *  The runtime scope is not persisted, so this runs again every launch. */
export async function videoDir(diaryId: string): Promise<string> {
  const { invoke } = await core();
  return invoke<string>('video_dir', { diaryId });
}

/** The bytes go as a raw IPC body: a clip serialized as a JSON array of
 *  numbers would be several times its own size crossing the boundary. */
export async function writeVideo(diaryId: string, filename: string, bytes: Uint8Array): Promise<string> {
  const { invoke } = await core();
  return invoke<string>('video_write', bytes, {
    headers: { 'x-diary-id': diaryId, 'x-filename': filename },
  });
}

export async function readVideo(diaryId: string, filename: string): Promise<Uint8Array> {
  const { invoke } = await core();
  const buf = await invoke<ArrayBuffer>('video_read', { diaryId, filename });
  return new Uint8Array(buf);
}

export async function listVideos(diaryId: string): Promise<VideoFileInfo[]> {
  const { invoke } = await core();
  return invoke<VideoFileInfo[]>('video_list', { diaryId });
}

export async function deleteVideo(diaryId: string, filename: string): Promise<void> {
  const { invoke } = await core();
  await invoke('video_delete', { diaryId, filename });
}

export async function renameVideo(diaryId: string, from: string, to: string): Promise<void> {
  const { invoke } = await core();
  await invoke('video_rename', { diaryId, from, to });
}

export async function deleteVideoDir(diaryId: string): Promise<void> {
  const { invoke } = await core();
  await invoke('video_delete_dir', { diaryId });
}

/**
 * A URL a <video> element can stream from, for a **plain** file only.
 *
 * The player reads from disk and nothing is held in memory. An encrypted file
 * cannot take this route -- it has to be decrypted to a blob URL first, which
 * is the price of the lock, and mediaStorage is where that happens.
 */
export async function playbackUrl(diaryId: string, filename: string): Promise<string> {
  if (isEncryptedFileName(filename)) {
    throw new Error('An encrypted clip has to be decrypted before it can be played.');
  }
  const { invoke, convertFileSrc } = await core();
  const dir = await invoke<string>('video_dir', { diaryId });
  // The folder comes back as a native path, so on Windows it is
  // backslash-separated. Appending "/name" made a mixed path that the asset
  // scope has to canonicalise before it matches the directory it just allowed;
  // match the separator the folder already uses instead.
  const sep = dir.includes('\\') && !dir.includes('/') ? '\\' : '/';
  return convertFileSrc(`${dir}${sep}${filename}`);
}

// ── the optional copies folder ───────────────────────────────────────────────

/** A failure to read it means "no folder", never a throw: this is on the boot
 *  path, and a folder nobody configured is the ordinary case anyway. */
export function loadCopiesConfig(): CopiesConfig {
  try {
    const raw = localStorage.getItem(COPIES_KEY);
    if (!raw) return { dir: '' };
    const parsed = JSON.parse(raw) as Partial<CopiesConfig>;
    return { dir: typeof parsed?.dir === 'string' ? parsed.dir : '' };
  } catch {
    return { dir: '' };
  }
}

export function saveCopiesConfig(cfg: CopiesConfig): void {
  try { localStorage.setItem(COPIES_KEY, JSON.stringify({ dir: cfg.dir })); }
  catch { /* private mode: the folder is a convenience, not the store */ }
}

/** The same picker the auto-backup folder uses; `dialog:default` already
 *  covers it, so this release adds no permission. */
export async function pickCopiesFolder(): Promise<string | null> {
  if (!isVideoFileStore()) return null;
  const { open } = await import('@tauri-apps/plugin-dialog');
  const dir = await open({ directory: true, multiple: false, title: 'Choose a folder for video copies' });
  return typeof dir === 'string' ? dir : null;
}

/** Encrypted clips are never copied out. A copy outside the app would be an
 *  encrypted file nobody can open, which is litter rather than a backup. */
export async function copyOut(diaryId: string, filename: string, destDir: string): Promise<string> {
  if (isEncryptedFileName(filename)) {
    throw new Error('An encrypted clip is never copied out of the app.');
  }
  if (!destDir) return '';
  const { invoke } = await core();
  return invoke<string>('video_copy_out', { diaryId, filename, destDir });
}

export async function deleteCopy(destDir: string, filename: string): Promise<void> {
  if (!destDir) return;
  const { invoke } = await core();
  await invoke('video_delete_copy', { destDir, filename });
}
