import { describe, expect, it, beforeEach } from 'vitest';
import {
  setApiKey,
  getApiKey,
  hasApiKey,
  deleteApiKey,
  clearAllApiKeys,
  redactKey,
} from './apiKeys';
import { stripCredentialFields } from './settingsService';

describe('apiKeys vault', () => {
  beforeEach(() => clearAllApiKeys());

  it('stores and returns keys in memory only', () => {
    setApiKey('openai', 'sk-test-1234567890');
    expect(getApiKey('openai')).toBe('sk-test-1234567890');
    expect(hasApiKey('openai')).toBe(true);
  });

  it('trims whitespace and treats empty as deletion', () => {
    setApiKey('groq', '   gsk_key   ');
    expect(getApiKey('groq')).toBe('gsk_key');
    setApiKey('groq', '   ');
    expect(hasApiKey('groq')).toBe(false);
  });

  it('deletes individual providers and clears all', () => {
    setApiKey('openai', 'a');
    setApiKey('elevenlabs', 'b');
    deleteApiKey('openai');
    expect(hasApiKey('openai')).toBe(false);
    expect(hasApiKey('elevenlabs')).toBe(true);
    clearAllApiKeys();
    expect(hasApiKey('elevenlabs')).toBe(false);
  });

  it('redacts keys for display and never returns the raw value', () => {
    const key = 'sk-verylongsecretvalue';
    const shown = redactKey(key);
    expect(shown).not.toContain('verylongsecret');
    expect(shown).not.toBe(key);
    expect(shown).toContain('…');
    expect(shown).toContain(`(${key.length} chars)`);
    expect(redactKey('')).toBe('(empty)');
  });
});

describe('stripCredentialFields (settings persistence guard)', () => {
  it('drops credential-like fields before persistence', () => {
    const input = {
      fontSize: 'md',
      apiKey: 'sk-leak',
      openai_api_key: 'sk-leak',
      apiSecret: 's',
      accessToken: 't',
      myPassword: 'p',
      providerCredential: 'c',
      privateKey: 'k',
      authorization: 'Bearer x',
      ttsEngine: 'kokoro',
    };
    const out = stripCredentialFields(input) as Record<string, unknown>;
    expect(Object.keys(out).sort()).toEqual(['fontSize', 'ttsEngine']);
  });

  it('keeps ordinary settings untouched', () => {
    const out = stripCredentialFields({ ttsRate: 1.5, kokoroVoice: 'af_heart' });
    expect(out).toEqual({ ttsRate: 1.5, kokoroVoice: 'af_heart' });
  });
});
