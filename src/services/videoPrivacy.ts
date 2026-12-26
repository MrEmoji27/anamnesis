import { diaryService } from './diaryService';
import { hasEncryption } from './diaryEncryption';

/* ── Where recorded video lives, and who can read it ─────────────────────────
 *
 * A camera recording is the most private thing this app holds, so the app has
 * to be able to answer three questions plainly rather than making someone guess
 * from a settings label:
 *
 *   where is it kept, is it encrypted, and can anything outside the app open it.
 *
 * The honest answers depend on state (a diary only has a key once it has a
 * password), so they are computed rather than written into the copy.
 */

export type VideoPrivacy = {
  /** Human-readable location of the recordings. */
  where: string;
  /** True when this diary has a password, which is what gives it a key. */
  encrypted: boolean;
  /** One line explaining the encryption state, including how to change it. */
  encryptionNote: string;
  /** True in the desktop build, where the store is a file in the app folder. */
  isDesktop: boolean;
};

const isTauri = () =>
  typeof window !== 'undefined'
  && (window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__ !== undefined;

/**
 * Describe the current diary's video storage.
 *
 * `folder` is the app data directory, which only the desktop build can look up,
 * so it is passed in rather than fetched here; that keeps this function pure
 * and testable.
 */
export function describeVideoPrivacy(diaryId: string | null, folder?: string): VideoPrivacy {
  const desktop = isTauri();
  const encrypted = diaryId ? hasEncryption(diaryId) : false;

  const where = desktop
    ? `As a file in ${folder || 'the app data folder'}, one folder per diary.`
    : 'Inside the browser storage this app uses. Recordings are never written out as video files.';

  const encryptionNote = encrypted
    ? 'Encrypted with this diary’s key, as a .webm.enc file. Without the password it is unreadable, even to someone holding the file.'
    : 'Not encrypted, because this diary has no password: the file is an ordinary .webm that plays in any player. Set a password in Diaries and every recording, old and new, is encrypted in place.';

  return { where, encrypted, encryptionNote, isDesktop: desktop };
}

/** The app data folder, or null in the browser build. Best effort: a failure
 *  here should degrade the explanation, never break the recorder. */
export async function appDataFolder(): Promise<string | null> {
  if (!isTauri()) return null;
  try {
    const { appDataDir } = await import('@tauri-apps/api/path');
    return await appDataDir();
  } catch {
    return null;
  }
}

/** Convenience for callers that only have the store handy. */
export function currentDiaryId(): string | null {
  try {
    return diaryService.getActiveDiaryId();
  } catch {
    return null;
  }
}
