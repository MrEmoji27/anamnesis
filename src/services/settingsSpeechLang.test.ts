import { beforeEach, describe, expect, it } from 'vitest';
import { DEFAULTS, settingsService } from './settingsService';

const KEY = 'anamnesis.settings';
beforeEach(() => localStorage.clear());

describe('the recognition language, up to 0.9.2 always English', () => {
  it('is found out by default', () => {
    expect(settingsService.load().speechLang).toBe('auto');
  });

  it('moves off the old default once', () => {
    localStorage.setItem(KEY, JSON.stringify({ speechLang: 'en-US', dailyGoal: 200 }));
    const moved = settingsService.load();
    expect(moved.speechLang).toBe('auto');
    expect(moved.dailyGoal).toBe(200);
  });

  it('leaves English alone when it is picked afterwards', () => {
    localStorage.setItem(KEY, JSON.stringify({ speechLang: 'en-US' }));
    settingsService.save({ ...settingsService.load(), speechLang: 'en-US' });
    expect(settingsService.load().speechLang).toBe('en-US');
  });

  it('never touches a language somebody picked', () => {
    localStorage.setItem(KEY, JSON.stringify({ speechLang: 'fr-FR' }));
    expect(settingsService.load().speechLang).toBe('fr-FR');
    expect(DEFAULTS.speechLang).toBe('auto');
  });
});
