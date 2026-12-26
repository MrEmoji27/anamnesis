// Single source of truth for the app version used in backups/exports.
// scripts/build.cjs rewrites this line during versioned builds.
export const APP_VERSION = '0.9.2';

export type PlatformTag = 'windows' | 'linux' | 'macos' | '';

/**
 * v0.8.5 - which build of the app this is.
 *
 * There are four artifacts of every version now -- a Windows installer, a
 * Windows alpha, a .deb and an AppImage -- and once one is installed there is
 * nothing on screen to say which. About says so.
 *
 * Read from the user agent rather than a build-time constant, because the same
 * bundle is what runs: Tauri ships the web assets unchanged and only the shell
 * differs, so a constant would have to be threaded through the build for
 * something the runtime already knows.
 *
 * Deliberately *not* added to APP_VERSION, which is stamped into backups and
 * .look files. Those record what wrote them, and a restore should not care
 * which operating system it happened on.
 */
export function platformFrom(userAgent: string): PlatformTag {
  const ua = (userAgent || '').toLowerCase();
  // Order matters: a Windows user agent contains neither of the others, but
  // "X11; Linux" and "Macintosh" are both distinctive enough to test first.
  if (ua.includes('windows')) return 'windows';
  if (ua.includes('mac os') || ua.includes('macintosh')) return 'macos';
  if (ua.includes('linux') || ua.includes('x11')) return 'linux';
  return '';
}

/** The platform this copy is running on, or '' when it cannot be told. */
export function platformTag(): PlatformTag {
  if (typeof navigator === 'undefined') return '';
  return platformFrom(navigator.userAgent ?? '');
}

/**
 * Version as shown in the UI, e.g. "0.8.5_linux" or "0.8.5-Alpha_windows".
 *
 * The platform is omitted rather than guessed when the user agent says nothing
 * useful, so the line degrades to what it always was.
 */
export function formatVersion(version: string, userAgent: string): string {
  const shown = version.replace('-alpha', '-Alpha');
  const platform = platformFrom(userAgent);
  return platform ? `${shown}_${platform}` : shown;
}

export function displayVersion(userAgent?: string): string {
  return formatVersion(
    APP_VERSION,
    userAgent ?? (typeof navigator === 'undefined' ? '' : navigator.userAgent ?? ''),
  );
}
