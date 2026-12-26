// @vitest-environment jsdom
/**
 * Fullscreen has to be safe where there is no window to command. `npm run dev`
 * and every Playwright probe run in a browser, and a feature that throws there
 * would take the app down on startup -- which is exactly how the Linux build
 * died on `window.speechSynthesis`.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { applyFullscreen, inDesktopShell, isFullscreen, isFullscreenKey } from './windowMode';

const shell = () => (window as unknown as Record<string, unknown>);

function asDesktop() {
  shell().__TAURI_INTERNALS__ = {};
}
function asBrowser() {
  delete shell().__TAURI_INTERNALS__;
}

afterEach(() => {
  asBrowser();
  vi.resetModules();
  vi.restoreAllMocks();
});

describe('outside the desktop shell', () => {
  it('knows it is not there', () => {
    asBrowser();
    expect(inDesktopShell()).toBe(false);
  });

  it('reports not fullscreen rather than throwing', async () => {
    asBrowser();
    await expect(isFullscreen()).resolves.toBe(false);
  });

  it('refuses the request quietly and says so', async () => {
    // The answer is what the window *is*, not what was asked, so a setting
    // never ends up claiming a fullscreen that never happened.
    asBrowser();
    await expect(applyFullscreen(true)).resolves.toBe(false);
  });
});

describe('inside the desktop shell', () => {
  it('does not throw when the window module cannot be loaded', async () => {
    // Which is what happens in jsdom: the import exists but there is no real
    // window behind it. A window that will not take the instruction is not a
    // reason to stop.
    asDesktop();
    await expect(applyFullscreen(true)).resolves.toBe(false);
    await expect(isFullscreen()).resolves.toBe(false);
  });
});

describe('the key', () => {
  const press = (key: string, mods: Partial<KeyboardEvent> = {}) =>
    ({ key, ctrlKey: false, metaKey: false, altKey: false, ...mods }) as KeyboardEvent;

  it('is F11', () => {
    expect(isFullscreenKey(press('F11'))).toBe(true);
  });

  it('is not F11 with a modifier held', () => {
    // Ctrl+F11 and friends belong to the window manager and the browser.
    expect(isFullscreenKey(press('F11', { ctrlKey: true }))).toBe(false);
    expect(isFullscreenKey(press('F11', { altKey: true }))).toBe(false);
    expect(isFullscreenKey(press('F11', { metaKey: true }))).toBe(false);
  });

  it.each(['Escape', 'F12', 'f11', 'Enter'])('is not %s', key => {
    // Escape especially: it already closes the modals, the reader and the
    // pickers, and a key that both dismisses a dialog and resizes the window
    // is a key nobody trusts.
    expect(isFullscreenKey(press(key))).toBe(false);
  });
});
