// @vitest-environment jsdom
/**
 * Defects found by reading the merged code, each written down before being
 * fixed so the fix is proved rather than asserted.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { applyResolvedLook, diaryLooksStorage, globalLook, writeAppearance } from './diaryLooks';
import { captureLook } from './looks';
import { DEFAULTS, settingsService } from './settingsService';

beforeEach(() => localStorage.clear());

describe('the shared look is what was saved, not what is on screen', () => {
  it('does not hand one diary the look of the diary before it', () => {
    // The bug: applyResolvedLook built the "global" look from whatever settings
    // were in memory. After viewing a diary with its own look, those settings
    // ARE that diary's look -- so the next diary, which follows the shared
    // look, inherited the previous one's instead.
    settingsService.save({ ...DEFAULTS, bgDim: 10 });          // the shared look
    diaryLooksStorage.set('a', captureLook('a', { ...DEFAULTS, bgDim: 90 }, 'Claret', []));

    // Nothing about what is on screen is passed in any more, which is the fix:
    // there is no way for the previous diary's look to leak through this call.
    const resolved = applyResolvedLook('b');

    expect(resolved.settings.bgDim).toBe(10);
    expect(resolved.theme).toBe('parchment');
  });

  it('reads the shared look from storage', () => {
    settingsService.save({ ...DEFAULTS, bgDim: 33 });
    expect(globalLook().settings.bgDim).toBe(33);
  });
});

describe('a diary with its own look does not rewrite the shared one', () => {
  it('keeps look fields out of the shared settings', () => {
    // The bug: every appearance change was saved to the global settings file as
    // well, so editing one diary's own wallpaper changed the wallpaper of every
    // diary that follows the shared look.
    settingsService.save({ ...DEFAULTS, bgDim: 10 });
    diaryLooksStorage.set('a', captureLook('a', DEFAULTS, 'Claret', []));

    writeAppearance('a', { bgDim: 90 }, { settings: DEFAULTS, theme: 'Claret', customThemes: [] });

    expect(settingsService.load().bgDim).toBe(10);
    expect(diaryLooksStorage.get('a')?.settings.bgDim).toBe(90);
  });

  it('still lets behaviour settings through to the shared file', () => {
    // Behaviour is global by design. Only the look fields belong to the diary.
    settingsService.save({ ...DEFAULTS, dailyGoal: 0 });
    diaryLooksStorage.set('a', captureLook('a', DEFAULTS, 'Claret', []));

    writeAppearance('a', { dailyGoal: 500 }, { settings: DEFAULTS, theme: 'Claret', customThemes: [] });

    expect(settingsService.load().dailyGoal).toBe(0);
  });
});
