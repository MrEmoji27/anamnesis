import { describe, expect, it } from 'vitest';
import {
  buildTtsRequest,
  buildTranscriptionRequest,
  sanitizeRequestText,
  assertNoSecretsInBody,
  redactHeaders,
  describeApiCallError,
} from './requestHandling';
import { ApiCallError } from './responseHandling';

describe('sanitizeRequestText', () => {
  it('strips control characters and trims', () => {
    expect(sanitizeRequestText('  a\u0000b\u0007c ')).toBe('abc');
  });

  it('caps length to the TTS provider limit', () => {
    const out = sanitizeRequestText('x'.repeat(10_000));
    expect(out.length).toBe(4096);
  });
});

describe('buildTtsRequest', () => {
  const base = { url: 'https://api.example.com/v1/tts', model: 'tts-1', input: 'Hello diary.', voice: 'alloy' };

  it('builds a JSON body with exactly the allowlisted fields', () => {
    const req = buildTtsRequest({ ...base, speed: 1.2, format: 'mp3' });
    expect(req.url).toBe(base.url);
    expect(req.headers['Content-Type']).toBe('application/json');
    expect(JSON.parse(req.body)).toEqual({
      model: 'tts-1',
      input: 'Hello diary.',
      voice: 'alloy',
      speed: 1.2,
      response_format: 'mp3',
    });
  });

  it('ignores extra properties — diary data cannot ride along', () => {
    const req = buildTtsRequest({ ...base, entries: 'ALL MY SECRETS', apiKey: 'sk-shouldnottravel' } as never);
    expect(req.body).not.toContain('SECRETS');
    expect(req.body).not.toContain('shouldnottravel');
  });

  it('rejects empty text, missing model/voice, and bad speeds', () => {
    expect(() => buildTtsRequest({ ...base, input: '   ' })).toThrowError(ApiCallError);
    expect(() => buildTtsRequest({ ...base, model: '' })).toThrowError(ApiCallError);
    expect(() => buildTtsRequest({ ...base, voice: '' })).toThrowError(ApiCallError);
    expect(() => buildTtsRequest({ ...base, speed: 99 })).toThrowError(/0.25x and 4x/);
  });

  it('rejects non-HTTPS urls and unsupported formats', () => {
    expect(() => buildTtsRequest({ ...base, url: 'http://api.example.com' })).toThrowError(/HTTPS/);
    expect(() => buildTtsRequest({ ...base, format: 'exe' })).toThrowError(/Unsupported audio format/);
  });

  it('refuses to send credential-shaped text inside the body', () => {
    expect(() => buildTtsRequest({ ...base, input: 'read this sk-abcdef123456789 aloud' }))
      .toThrowError(/credential-like/);
  });
});

describe('assertNoSecretsInBody', () => {
  it('detects sk- keys and bearer tokens', () => {
    expect(() => assertNoSecretsInBody('{"a":"sk-abcdef123456"}')).toThrowError(ApiCallError);
    expect(() => assertNoSecretsInBody('{"a":"Bearer abcdefgh123"}')).toThrowError(ApiCallError);
    expect(() => assertNoSecretsInBody('{"a":"hello world"}')).not.toThrow();
  });
});

describe('buildTranscriptionRequest', () => {
  const audio = new Blob(['RIFF....'], { type: 'audio/webm' });
  const base = { url: 'https://api.example.com/v1/stt', audio, model: 'whisper-1' };

  it('attaches the file with name/type plus allowlisted fields only', () => {
    const req = buildTranscriptionRequest({ ...base, language: 'en', task: 'translate' });
    expect(req.body.get('model')).toBe('whisper-1');
    expect(req.body.get('language')).toBe('en');
    expect(req.body.get('task')).toBe('translate');
    const file = req.body.get('file') as File;
    expect(file).toBeInstanceOf(File);
    expect(file.type).toBe('audio/webm');
    expect(file.name).toBe('voice-note.webm');
  });

  it('rejects empty, oversized, and non-audio uploads', () => {
    expect(() => buildTranscriptionRequest({ ...base, audio: new Blob([], { type: 'audio/webm' }) }))
      .toThrowError(/no recording/);
    const big = new Blob([new Uint8Array(26 * 1024 * 1024)], { type: 'audio/webm' });
    expect(() => buildTranscriptionRequest({ ...base, audio: big })).toThrowError(/25 MB/);
    expect(() => buildTranscriptionRequest({ ...base, audio: new Blob(['x'], { type: 'text/html' }) }))
      .toThrowError(/not an audio recording/);
  });

  it('requires HTTPS and a model', () => {
    expect(() => buildTranscriptionRequest({ ...base, url: 'http://api.example.com' })).toThrowError(/HTTPS/);
    expect(() => buildTranscriptionRequest({ ...base, model: '' })).toThrowError(/model/);
  });
});

describe('redactHeaders', () => {
  it('masks auth headers but leaves safe ones readable', () => {
    const out = redactHeaders({
      Authorization: 'Bearer supersecrettoken',
      'X-Api-Key': 'sk-secret',
      'Content-Type': 'application/json',
    });
    expect(out.Authorization).toBe('[redacted]');
    expect(out['X-Api-Key']).toBe('[redacted]');
    expect(out['Content-Type']).toBe('application/json');
  });
});

describe('describeApiCallError', () => {
  it('maps every ApiCallError kind to a UI-safe title + hint', () => {
    const kinds = ['auth', 'rate-limit', 'timeout', 'network', 'too-large', 'empty', 'bad-response', 'http'] as const;
    for (const kind of kinds) {
      const out = describeApiCallError(new ApiCallError(kind, 'detail'));
      expect(out.title.length).toBeGreaterThan(0);
      expect(out.hint.length).toBeGreaterThan(0);
    }
    expect(describeApiCallError(new ApiCallError('auth', 'x')).title).toBe('API key rejected');
  });

  it('never leaks raw provider text into titles for known kinds', () => {
    const out = describeApiCallError(new ApiCallError('http', 'Provider error 500. sk-realtoken123 leaked?'));
    expect(out.title).toBe('Provider problem');
    expect(out.title).not.toContain('sk-realtoken123');
  });

  it('falls back safely for unknown throwables', () => {
    expect(describeApiCallError(new Error('boom')).hint).toBe('boom');
    expect(describeApiCallError('weird').title).toBe('Request failed');
  });
});
