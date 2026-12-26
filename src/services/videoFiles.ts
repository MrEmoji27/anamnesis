// ─────────────────────────────────────────────────────────────────────────────
// v0.8.7 — the rules a video file follows, with none of the IO.
//
// Pure on purpose: the naming rule is a privacy rule and the encryption
// decision is a security one, and both have to be testable without a disk.
// ─────────────────────────────────────────────────────────────────────────────

export const VIDEO_PREFIX = 'anamnesis_';
export const PLAIN_EXT = '.webm';
export const ENC_EXT = '.webm.enc';

/**
 * Raw bytes above which a clip is not embedded in a backup.
 *
 * 100 MB raw is about 137 MB once base64'd, and a backup is one JSON string.
 * Past a few hundred megabytes `JSON.stringify` stops being reliable, and a
 * failure there does not lose the video -- the video is on disk -- it loses
 * the entire backup, every entry in it included.
 */
export const BACKUP_EMBED_LIMIT_BYTES = 100 * 1024 * 1024;

/** Shown in the recorder while recording, once a clip passes the limit. */
export const BACKUP_WARNING =
  'Past this length, backups will not include this clip. It stays on disk and in your video folder.';

const two = (n: number) => String(n).padStart(2, '0');

/**
 * `anamnesis_<YYYY-MM-DD>_<HHMMSS>.webm`, in local time.
 *
 * Date and time only. No entry title, no diary name: the name is visible to
 * anyone browsing the folder and stays visible for an encrypted clip whose
 * contents are safe, so it carries nothing the diary would not say aloud.
 *
 * Seconds rather than minutes, because two clips a minute apart is ordinary.
 * `taken` reports an existing name; a collision appends -2, -3 and so on rather
 * than overwriting a recording.
 */
export function videoFileName(when: Date, encrypted: boolean, taken?: (name: string) => boolean): string {
  const stamp = `${when.getFullYear()}-${two(when.getMonth() + 1)}-${two(when.getDate())}`
    + `_${two(when.getHours())}${two(when.getMinutes())}${two(when.getSeconds())}`;
  const ext = encrypted ? ENC_EXT : PLAIN_EXT;
  const base = `${VIDEO_PREFIX}${stamp}`;
  if (!taken) return `${base}${ext}`;
  let name = `${base}${ext}`;
  let n = 1;
  while (taken(name)) {
    n += 1;
    name = `${base}-${n}${ext}`;
  }
  return name;
}

export function isEncryptedFileName(name: string): boolean {
  return name.endsWith(ENC_EXT);
}

export function isVideoFileName(name: string): boolean {
  return name.startsWith(VIDEO_PREFIX) && (name.endsWith(PLAIN_EXT) || name.endsWith(ENC_EXT));
}

/** Idempotent, so a resumed pass cannot double a suffix. */
export function encryptedNameFor(name: string): string {
  return isEncryptedFileName(name) ? name : `${name}${'.enc'}`;
}

export function plainNameFor(name: string): string {
  return isEncryptedFileName(name) ? name.slice(0, -'.enc'.length) : name;
}

/**
 * Encrypted or not, decided by the diary at the moment of writing.
 *
 * No password means no key, so there is nothing to encrypt under and a plain
 * file is the honest outcome. A password means encrypt, unless the existing
 * `videoEncrypt` opt-out says otherwise -- the same choice the recorder has
 * always offered, in the same place, for the same reason.
 */
export function shouldEncryptVideo(o: { hasPassword: boolean; videoEncrypt: boolean }): boolean {
  return o.hasPassword && o.videoEncrypt;
}

export function embedsInBackup(sizeBytes: number): boolean {
  return sizeBytes <= BACKUP_EMBED_LIMIT_BYTES;
}

export function formatBytes(n: number): string {
  if (!Number.isFinite(n) || n <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let i = 0;
  let v = n;
  while (v >= 1024 && i < units.length - 1) { v /= 1024; i += 1; }
  const shown = v >= 100 || i === 0 ? Math.round(v) : Math.round(v * 10) / 10;
  return `${shown} ${units[i]}`;
}
