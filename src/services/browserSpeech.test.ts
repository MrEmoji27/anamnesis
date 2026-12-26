// @vitest-environment jsdom
/**
 * WebKitGTK ships no Web Speech API, so on Linux `window.speechSynthesis` is
 * undefined. The app called `.cancel()` on it from an effect that runs at
 * mount, so the very first Linux launch drew its window and went straight to
 * the crash screen. These tests are that platform.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { browserVoices, canSpeakBrowser, hasBrowserSpeech, stopBrowserSpeech } from './browserSpeech';

const original = Object.getOwnPropertyDescriptor(window, 'speechSynthesis');

function withSpeech(value: unknown) {
  Object.defineProperty(window, 'speechSynthesis', {
    value, configurable: true, writable: true,
  });
}

/** What Linux looks like: the property is not on window at all. */
function withoutSpeech() {
  delete (window as unknown as Record<string, unknown>).speechSynthesis;
}

afterEach(() => {
  if (original) Object.defineProperty(window, 'speechSynthesis', original);
  else withoutSpeech();
  vi.restoreAllMocks();
});

describe('on a platform with no speech synthesis', () => {
  it('reports that it has none', () => {
    withoutSpeech();
    expect(hasBrowserSpeech()).toBe(false);
    expect(canSpeakBrowser()).toBe(false);
  });

  it('stops without throwing, which is the whole bug', () => {
    // The crash was `undefined is not an object (evaluating
    // 'window.speechSynthesis.cancel')`, from an effect that runs at mount.
    withoutSpeech();
    expect(() => stopBrowserSpeech()).not.toThrow();
  });

  it('has no voices rather than failing to list them', () => {
    withoutSpeech();
    expect(browserVoices()).toEqual([]);
  });
});

describe('on a platform that has it', () => {
  it('cancels through to the real thing', () => {
    const cancel = vi.fn();
    withSpeech({ cancel, getVoices: () => [] });
    stopBrowserSpeech();
    expect(cancel).toHaveBeenCalledTimes(1);
  });

  it('passes the voices through', () => {
    const voices = [{ name: 'Daniel' }, { name: 'Karen' }];
    withSpeech({ cancel: vi.fn(), getVoices: () => voices });
    expect(browserVoices()).toEqual(voices);
  });

  it('survives an engine that throws on cancel', () => {
    // Some engines throw when asked to cancel while idle. The caller wanted
    // silence and silence is what it gets either way.
    withSpeech({ cancel: () => { throw new Error('nope'); }, getVoices: () => [] });
    expect(() => stopBrowserSpeech()).not.toThrow();
  });

  it('survives getVoices throwing', () => {
    withSpeech({ cancel: vi.fn(), getVoices: () => { throw new Error('nope'); } });
    expect(browserVoices()).toEqual([]);
  });

  it('treats a null voice list as no voices', () => {
    withSpeech({ cancel: vi.fn(), getVoices: () => null });
    expect(browserVoices()).toEqual([]);
  });
});
