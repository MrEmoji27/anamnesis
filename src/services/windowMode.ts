/**
 * v0.8.5 - fullscreen.
 *
 * The window's own frame, not the app's chrome. Zen mode already hides the
 * sidebar and the panes; this hides the title bar and the borders, so the diary
 * is the whole screen and nothing around it says "application".
 *
 * Everything here is safe to call in a browser, where there is no window to
 * command: `npm run dev` and every Playwright probe run outside Tauri, and a
 * feature that throws there would take the app down with it.
 */

/** Whether this is running inside the desktop shell rather than a browser. */
export function inDesktopShell(): boolean {
  return typeof window !== 'undefined'
    && (window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__ !== undefined;
}

/**
 * Ask the window to go fullscreen, or to come back.
 *
 * Resolves to what the window actually is afterwards, which is not always what
 * was asked: outside the desktop shell nothing happens and the answer is
 * false, and a refused request should not leave a setting claiming otherwise.
 */
export async function applyFullscreen(on: boolean): Promise<boolean> {
  if (!inDesktopShell()) return false;
  try {
    const { getCurrentWindow } = await import('@tauri-apps/api/window');
    const win = getCurrentWindow();
    await win.setFullscreen(on);
    return await win.isFullscreen();
  } catch {
    // A window that will not take the instruction is not a reason to stop.
    return false;
  }
}

/** What the window currently is, or false where there is no window. */
export async function isFullscreen(): Promise<boolean> {
  if (!inDesktopShell()) return false;
  try {
    const { getCurrentWindow } = await import('@tauri-apps/api/window');
    return await getCurrentWindow().isFullscreen();
  } catch {
    return false;
  }
}

/** Flip it, and report where it ended up. */
export async function toggleFullscreen(): Promise<boolean> {
  return applyFullscreen(!(await isFullscreen()));
}

/**
 * Whether a keypress means "fullscreen".
 *
 * F11 is the convention everywhere, and it is deliberately not bound to Escape:
 * Escape already closes the modals, the reader and the pickers, and a key that
 * both dismisses a dialog and resizes the window is a key nobody trusts.
 */
export function isFullscreenKey(event: Pick<KeyboardEvent, 'key' | 'ctrlKey' | 'metaKey' | 'altKey'>): boolean {
  return event.key === 'F11' && !event.ctrlKey && !event.metaKey && !event.altKey;
}

/* ── v0.8.9 - hiding to the tray ──────────────────────────────────────────
 *
 * The same rule as the fullscreen calls above: nothing here may throw outside
 * the desktop shell. `npm run dev` and every Playwright probe run in a plain
 * browser, and a window command that took the app down there would cost more
 * than the feature is worth.
 *
 * There is deliberately no show-the-window helper. Bringing the window back is
 * only ever a tray click, and Rust owns those, so a twin here would be an
 * export with no caller.
 */

/** Hide the window without closing it. False where there is no window. */
export async function hideWindow(): Promise<boolean> {
  if (!inDesktopShell()) return false;
  try {
    const { getCurrentWindow } = await import('@tauri-apps/api/window');
    await getCurrentWindow().hide();
    return true;
  } catch {
    return false;
  }
}

/**
 * Intercept the close button.
 *
 * Always prevents the default close, so the handler is responsible for
 * quitting when that is what was wanted — there is one path out of the window
 * and it is the handler's.
 *
 * Resolves to an unlisten function, or a no-op outside the desktop shell so
 * callers can clean up unconditionally.
 */
export async function onCloseRequested(
  handler: () => void | Promise<void>,
): Promise<() => void> {
  if (!inDesktopShell()) return () => {};
  try {
    const { getCurrentWindow } = await import('@tauri-apps/api/window');
    return await getCurrentWindow().onCloseRequested(async event => {
      event.preventDefault();
      await handler();
    });
  } catch {
    return () => {};
  }
}

/**
 * v0.8.9 - is the window actually on screen?
 *
 * Measured, not assumed: a window hidden to the tray still reports
 * `document.visibilityState === 'visible'`, `document.hidden === false` and
 * `document.hasFocus() === true`. Every DOM signal says the window is up. Only
 * the window itself knows better.
 *
 * This matters because reminder delivery branches on it: a "focused" window
 * gets an in-app toast, and a toast rendered into a hidden window is a
 * notification nobody receives.
 *
 * True outside the desktop shell — a browser tab is as visible as it gets, and
 * the reminder tests run there.
 */
export async function isWindowVisible(): Promise<boolean> {
  if (!inDesktopShell()) return true;
  try {
    const { getCurrentWindow } = await import('@tauri-apps/api/window');
    return await getCurrentWindow().isVisible();
  } catch {
    return true;
  }
}
