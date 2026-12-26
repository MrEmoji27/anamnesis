import type { Settings } from './settingsService';

/**
 * v0.8.9 - what the window's close button should do.
 *
 * A function rather than a branch inside the close handler, because the
 * handler cannot run outside Tauri and this is the part worth testing. The
 * handler is then three lines that do as they are told.
 */
export type CloseBehaviour = 'quit' | 'hide' | 'hide-and-lock';

/**
 * `currentDiaryHasPassword` is false when the open diary has none. Locking is
 * then a no-op dressed up as a decision: there is no key to clear, and sending
 * the app to a lock screen with no password to accept would be worse than
 * doing nothing.
 *
 * Only the current diary is considered, which is what lockDiary does and what
 * blur and idle auto-lock already do. Hiding does not invent a
 * lock-everything path that no other trigger has.
 */
export function closeBehaviour(
  s: Pick<Settings, 'closeAction' | 'lockOnHide'>,
  currentDiaryHasPassword: boolean,
): CloseBehaviour {
  if (s.closeAction !== 'tray') return 'quit';
  return s.lockOnHide && currentDiaryHasPassword ? 'hide-and-lock' : 'hide';
}
