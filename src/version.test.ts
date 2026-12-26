/**
 * There are four artifacts of every version now, and once one is installed
 * nothing on screen said which. About says so.
 */
import { describe, expect, it } from 'vitest';
import { APP_VERSION, displayVersion, formatVersion, platformFrom } from './version';

// The real thing, from each of the three shells this app runs in.
const WEBVIEW2 = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36 Edg/130.0.0.0';
const WEBKITGTK = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15';
const WKWEBVIEW = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15';

describe('platformFrom', () => {
  it.each([
    ['WebView2 on Windows', WEBVIEW2, 'windows'],
    ['WebKitGTK on Linux', WEBKITGTK, 'linux'],
    ['WKWebView on macOS', WKWEBVIEW, 'macos'],
  ])('reads %s', (_label, ua, expected) => {
    expect(platformFrom(ua)).toBe(expected);
  });

  it('does not mistake a Mac for Linux', () => {
    // Both Safari-family agents mention AppleWebKit, and the macOS one has no
    // "linux" in it -- but the ordering is what keeps this honest.
    expect(platformFrom(WKWEBVIEW)).not.toBe('linux');
  });

  it.each([['', ''], ['nonsense', ''], ['Mozilla/5.0', '']])(
    'says nothing rather than guessing for %p', (ua, expected) => {
      expect(platformFrom(ua)).toBe(expected);
    });
});

describe('displayVersion', () => {
  it('names the platform beside the version', () => {
    expect(displayVersion(WEBKITGTK)).toBe(`${APP_VERSION}_linux`);
    expect(displayVersion(WEBVIEW2)).toBe(`${APP_VERSION}_windows`);
  });

  it('falls back to the bare version when the platform is unknown', () => {
    expect(displayVersion('nonsense')).toBe(APP_VERSION);
  });

  it('leaves APP_VERSION itself alone', () => {
    // It is stamped into backups and .look files, which record what wrote them.
    // A restore has no business caring which operating system it happened on.
    expect(APP_VERSION).not.toContain('_');
    expect(APP_VERSION).toMatch(/^\d+\.\d+\.\d+(-alpha)?$/);
  });
});

describe('formatVersion', () => {
  const WEBKITGTK_UA = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15';
  const WEBVIEW2_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36';

  it('is what the four builds actually show', () => {
    // The alpha cases cannot be read off APP_VERSION, which is 0.8.6 in the
    // tree: scripts/build.cjs rewrites it inside the build. This is the check
    // that the alpha line reads correctly without cutting one to look at it.
    expect(formatVersion('0.8.5', WEBVIEW2_UA)).toBe('0.8.5_windows');
    expect(formatVersion('0.8.5', WEBKITGTK_UA)).toBe('0.8.5_linux');
    expect(formatVersion('0.8.5-alpha', WEBVIEW2_UA)).toBe('0.8.5-Alpha_windows');
    expect(formatVersion('0.8.5-alpha', WEBKITGTK_UA)).toBe('0.8.5-Alpha_linux');
  });

  it('capitalises the alpha suffix even with no platform to add', () => {
    expect(formatVersion('0.8.5-alpha', '')).toBe('0.8.5-Alpha');
  });
});
