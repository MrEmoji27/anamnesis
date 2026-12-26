// @vitest-environment jsdom
/**
 * applySurface already publishes the alpha tokens, so the scrim rides the same
 * path: a slider drag writes both in one pass and stays cheap. It also means
 * the scrim can never drift out of step with the alpha it is derived from.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { DEFAULTS, settingsService } from './settingsService';
import { scrimAlpha, scrimTargetFor } from './scrim';

const root = () => document.documentElement;
const read = (name: string) => root().style.getPropertyValue(name).trim();

describe('applySurface scrim tokens', () => {
  beforeEach(() => {
    root().removeAttribute('style');
    delete root().dataset.scrim;
    delete root().dataset.theme;
  });

  it('writes no scrim for fully solid surfaces', () => {
    settingsService.applySurface({ ...DEFAULTS, alphaEditor: 100, alphaSidebar: 100, alphaPanel: 100 });
    expect(read('--scrim-editor')).toBe('0');
    expect(root().dataset.scrim).toBeUndefined();
  });

  it('writes a scrim per surface when see-through', () => {
    settingsService.applySurface({ ...DEFAULTS, alphaEditor: 45, alphaSidebar: 45, alphaPanel: 45 });
    // Derived from the shipped default rather than hardcoded, so tuning the
    // target from audit output does not break a test that is really about
    // applySurface wiring the maths up at all.
    // DEFAULTS.background is a preset, which is sized against the theme's own
    // palette rather than against an unknown photograph, so the expectation is
    // derived with the same kind the code will use.
    expect(Number(read('--scrim-editor')))
      .toBeCloseTo(scrimAlpha(0.45, scrimTargetFor(undefined, 'preset')), 2);
    expect(root().dataset.scrim).toBe('on');
  });

  it('scrims each surface independently', () => {
    // The editor is deliberately kept more solid than the chrome, so its scrim
    // has to be weaker rather than shared.
    settingsService.applySurface({ ...DEFAULTS, alphaEditor: 75, alphaSidebar: 40, alphaPanel: 40 });
    expect(Number(read('--scrim-editor'))).toBeLessThan(Number(read('--scrim-sidebar')));
  });

  it('never emits a non-numeric token', () => {
    settingsService.applySurface({ ...DEFAULTS, alphaEditor: Number.NaN as unknown as number });
    expect(Number.isNaN(Number(read('--scrim-editor')))).toBe(false);
  });

  it('clears the flag when the user goes back to solid', () => {
    settingsService.applySurface({ ...DEFAULTS, alphaEditor: 45, alphaSidebar: 45, alphaPanel: 45 });
    expect(root().dataset.scrim).toBe('on');
    settingsService.applySurface({ ...DEFAULTS, alphaEditor: 100, alphaSidebar: 100, alphaPanel: 100 });
    // A stale data-scrim would keep painting pads behind text on a fully
    // opaque surface, which looks like banding for no reason.
    expect(root().dataset.scrim).toBeUndefined();
  });
});

describe('when the scrim fires at all', () => {
  it('stays off with no wallpaper, whatever the transparency', () => {
    // Nothing can bleed through a plain paper background, so pads would be a
    // visible change for no benefit. This matters because every theme bakes an
    // alpha into --card-bg, which would otherwise scrim every surface always.
    settingsService.applySurface({
      ...DEFAULTS, background: 'none', alphaEditor: 20, alphaSidebar: 20, alphaPanel: 20,
    });
    expect(read('--scrim-editor')).toBe('0');
    expect(root().dataset.scrim).toBeUndefined();
  });

  it('fires once a wallpaper is set', () => {
    settingsService.applySurface({
      ...DEFAULTS, background: 'preset:aurora', alphaEditor: 45, alphaSidebar: 45, alphaPanel: 45,
    });
    expect(Number(read('--scrim-editor'))).toBeGreaterThan(0);
    expect(root().dataset.scrim).toBe('on');
  });
});

describe('what the wallpaper is decides how hard the scrim works', () => {
  it('goes lighter for a built-in preset than for a photograph', () => {
    // A preset is a gradient mixed from the theme's own ink and accent, so its
    // luminance cannot get further from paper than ink does. Sizing it for a
    // possible solid-black photograph put text on a 0.925 pad and erased the
    // wallpaper exactly where you look most.
    settingsService.applySurface({
      ...DEFAULTS, background: 'preset:aurora',
      alphaEditor: 45, alphaSidebar: 45, alphaPanel: 45,
    });
    const preset = Number(read('--scrim-editor'));

    settingsService.applySurface({
      ...DEFAULTS, background: 'custom:some-photo',
      alphaEditor: 45, alphaSidebar: 45, alphaPanel: 45,
    });
    const photo = Number(read('--scrim-editor'));

    expect(preset).toBeGreaterThan(0);
    expect(photo).toBeGreaterThan(preset);
  });

  it('treats a linked file or a slideshow as a photograph', () => {
    // Anything the user supplied can be any colour at all.
    for (const bg of ['custom:x', 'linked:x', 'slideshow']) {
      settingsService.applySurface({
        ...DEFAULTS, background: bg, alphaEditor: 45, alphaSidebar: 45, alphaPanel: 45,
      });
      const supplied = Number(read('--scrim-editor'));
      settingsService.applySurface({
        ...DEFAULTS, background: 'preset:aurora', alphaEditor: 45, alphaSidebar: 45, alphaPanel: 45,
      });
      expect(supplied, bg).toBeGreaterThan(Number(read('--scrim-editor')));
    }
  });
});

describe('the text backdrop can be turned off', () => {
  it('stops scrimming when the user opts out', () => {
    // Readability is a default, not a requirement. Someone who can read their
    // own wallpaper should be able to have the text column back.
    settingsService.applySurface({
      ...DEFAULTS, background: 'preset:aurora', textBackdrop: false,
      alphaEditor: 45, alphaSidebar: 45, alphaPanel: 45,
    });
    expect(read('--scrim-editor')).toBe('0');
    expect(root().dataset.scrim).toBeUndefined();
  });

  it('scrims again when it is turned back on', () => {
    settingsService.applySurface({
      ...DEFAULTS, background: 'preset:aurora', textBackdrop: true,
      alphaEditor: 45, alphaSidebar: 45, alphaPanel: 45,
    });
    expect(Number(read('--scrim-editor'))).toBeGreaterThan(0);
    expect(root().dataset.scrim).toBe('on');
  });

  it('is on by default', () => {
    expect(DEFAULTS.textBackdrop).toBe(true);
  });
});
