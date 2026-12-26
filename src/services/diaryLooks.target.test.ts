// @vitest-environment jsdom
/**
 * Which look a diary is shown with, and which look the sliders are editing.
 *
 * The decided behaviour, and the one these tests exist to hold: a diary with no
 * look of its own is looking at the global one, so that is what an appearance
 * change edits -- and every other following diary changes with it. Quietly
 * minting a per-diary look the moment a slider moves would make state nobody
 * asked for, and after a while nothing would follow the global at all.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { applyResolvedLook, diaryLooksStorage, pruneOrphans, writeAppearance } from './diaryLooks';
import { captureLook } from './looks';
import { DEFAULTS, settingsService } from './settingsService';

const current = () => ({ settings: DEFAULTS, theme: 'Midnight', customThemes: [] });

beforeEach(() => {
  localStorage.clear();
  // The shared look now comes from storage rather than from the caller, so the
  // tests have to put it there.
  settingsService.save(DEFAULTS);
  localStorage.setItem('anamnesis.theme', 'Midnight');
});

describe('applyResolvedLook', () => {
  it('gives back the global theme for a following diary', () => {
    expect(applyResolvedLook('d1').theme).toBe('Midnight');
  });

  it('gives back the diary own theme when it has one', () => {
    diaryLooksStorage.set('d1', captureLook('own', DEFAULTS, 'Claret', []));
    expect(applyResolvedLook('d1').theme).toBe('Claret');
  });

  it('carries look fields and never behaviour', () => {
    // A diary's look must not be able to change the word goal or the reminder
    // settings. LOOK_FIELDS is the boundary captureLook applies.
    diaryLooksStorage.set('d1', captureLook('own', { ...DEFAULTS, dailyGoal: 500 }, 'Claret', []));
    const patch = applyResolvedLook('d1').settings;
    expect('dailyGoal' in patch).toBe(false);
    expect('bgDim' in patch).toBe(true);
  });
});

describe('writeAppearance', () => {
  it('edits the global look when the diary follows it', () => {
    expect(writeAppearance('d1', { bgDim: 40 }, current())).toBe('global');
    expect(diaryLooksStorage.get('d1')).toBeNull();
  });

  it('edits the diary own look when it has one', () => {
    diaryLooksStorage.set('d1', captureLook('own', DEFAULTS, 'Claret', []));
    expect(writeAppearance('d1', { bgDim: 40 }, current())).toBe('diary');
    expect(diaryLooksStorage.get('d1')?.settings.bgDim).toBe(40);
  });

  it('leaves the other diaries alone', () => {
    diaryLooksStorage.set('d1', captureLook('own', DEFAULTS, 'Claret', []));
    diaryLooksStorage.set('d2', captureLook('own', DEFAULTS, 'Moss', []));
    writeAppearance('d1', { bgDim: 40 }, current());
    expect(diaryLooksStorage.get('d2')?.settings.bgDim).toBe(DEFAULTS.bgDim);
  });

  it('ignores a patch that touches nothing appearance-related', () => {
    diaryLooksStorage.set('d1', captureLook('own', DEFAULTS, 'Claret', []));
    const before = diaryLooksStorage.get('d1');
    writeAppearance('d1', { dailyGoal: 500 }, current());
    expect(diaryLooksStorage.get('d1')).toEqual(before);
  });

  it('does not let behaviour reach the stored look, even alongside a look field', () => {
    // sanitizeLook would drop a stray field on the way back out, so this reads
    // the raw store: a word goal must never be written into a Look at all,
    // because a Look is a thing people hand to each other.
    diaryLooksStorage.set('d1', captureLook('own', DEFAULTS, 'Claret', []));
    writeAppearance('d1', { bgDim: 40, dailyGoal: 500 }, current());
    const raw = JSON.parse(localStorage.getItem('anamnesis.diaryLooks') ?? '{}');
    expect(raw.d1.settings.bgDim).toBe(40);
    expect('dailyGoal' in raw.d1.settings).toBe(false);
  });

  it('records a theme change on the diary own look', () => {
    diaryLooksStorage.set('d1', captureLook('own', DEFAULTS, 'Claret', []));
    writeAppearance('d1', {}, { ...current(), theme: 'Moss' }, 'Moss');
    expect(diaryLooksStorage.get('d1')?.theme).toBe('Moss');
  });

  it('leaves a following diary theme to the global look', () => {
    expect(writeAppearance('d1', {}, current(), 'Moss')).toBe('global');
    expect(diaryLooksStorage.get('d1')).toBeNull();
  });
});

describe('a deleted diary', () => {
  it('takes its look with it', () => {
    // Nothing else removes these, so without the prune the map grows for the
    // life of the install.
    diaryLooksStorage.set('gone', captureLook('own', DEFAULTS, 'Claret', []));
    diaryLooksStorage.set('here', captureLook('own', DEFAULTS, 'Moss', []));
    expect(pruneOrphans(['here'])).toEqual(['gone']);
    expect(diaryLooksStorage.get('gone')).toBeNull();
    expect(diaryLooksStorage.get('here')).toBeTruthy();
  });
});
