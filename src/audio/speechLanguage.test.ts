import { describe, expect, it } from 'vitest';
import { endSentence, modelFor, systemLocale, whisperName } from './speechLanguage';

describe('the recognition language', () => {
  it('is never passed on as "auto"', () => {
    expect(systemLocale('auto', 'fr-FR')).toBe('fr-FR');
    expect(systemLocale('auto', undefined)).toBe('en-US');
    expect(systemLocale(undefined, undefined)).toBe('en-US');
    expect(systemLocale('hi-en', 'fr-FR')).toBe('en-IN');
    expect(systemLocale('de-DE', 'fr-FR')).toBe('de-DE');
  });

  it('leaves Whisper to find out when nothing was picked', () => {
    expect(whisperName('auto')).toBeNull();
    expect(whisperName(undefined)).toBeNull();
    expect(whisperName('hi-en')).toBeNull();
    expect(whisperName('pt-BR')).toBe('portuguese');
    expect(whisperName('zh-TW')).toBe('chinese');
  });
});

describe('modelFor', () => {
  const english = { id: 'small.en', englishOnly: true };
  it('keeps the English model for English, and when nothing was said', () => {
    expect(modelFor(english, 'english', 'base')).toBe('small.en');
    expect(modelFor(english, null, 'base')).toBe('small.en');
  });
  it('does not give French to an English-only model', () => {
    expect(modelFor(english, 'french', 'base')).toBe('base');
    expect(modelFor({ id: 'small' }, 'french', 'base')).toBe('small');
  });
});

describe('endSentence', () => {
  it.each([
    ['Call home', 'Call home.'], ['Call home?', 'Call home?'], ['He said "go."', 'He said "go."'],
    ['मैं घर गया', 'मैं घर गया।'], ['मैं घर गया।', 'मैं घर गया।'], ['我回家了', '我回家了。'],
    ['家に帰った。', '家に帰った。'], ['ذهبت إلى البيت؟', 'ذهبت إلى البيت؟'], ['  ', ''],
  ])('%s', (said, written) => expect(endSentence(said)).toBe(written));
});
