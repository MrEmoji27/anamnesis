import { describe, expect, it } from 'vitest';
import { pickLanguage, whisperOptions } from './whisperLanguage';

const LANGS = { '<|en|>': 2, '<|fr|>': 4, '<|hi|>': 5 };

describe('pickLanguage', () => {
  it('takes the best scoring language', () => {
    expect(pickLanguage([0, 0, 1.5, 0, 7.2, 3], LANGS)).toBe('fr');
  });

  it('ignores a higher score on a token that is not a language', () => {
    expect(pickLanguage([99, 99, 1, 99, 0.5, 2], LANGS)).toBe('hi');
  });

  it('works when every score is negative, as log probabilities are', () => {
    expect(pickLanguage([0, 0, -3, 0, -9, -5], LANGS)).toBe('en');
  });

  it('gives nothing rather than a guess when no language was scored', () => {
    expect(pickLanguage([], LANGS)).toBeNull();
    expect(pickLanguage([1, 2, 3], {})).toBeNull();
  });
});

describe('whisperOptions', () => {
  it('passes nothing to an English-only model, which throws otherwise', () => {
    expect(whisperOptions(false, 'english', 'transcribe')).toEqual({});
  });

  it('passes the language and the task to a multilingual one', () => {
    expect(whisperOptions(true, 'fr', 'translate')).toEqual({ language: 'fr', task: 'translate' });
  });

  it('leaves the language out when there is none', () => {
    expect(whisperOptions(true, null, 'transcribe')).toEqual({ task: 'transcribe' });
  });
});
