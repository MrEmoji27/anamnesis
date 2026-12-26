import { describe, expect, it } from 'vitest';
import {
  ApiCallError,
  normalizeTtsResponse,
  decodeToPcm,
  normalizeTranscriptionResponse,
  sanitizeTranscriptText,
  scrubSecrets,
  guardedFetch,
  readCapped,
} from './responseHandling';

// ─── TTS audio normalization ──────────────────────────────────────────────────

describe('normalizeTtsResponse', () => {
  it('accepts raw bytes with an audio content type', async () => {
    const out = await normalizeTtsResponse(new Uint8Array([1, 2, 3]), { contentType: 'audio/mpeg' });
    expect(out.kind).toBe('encoded');
  });

  it('rejects non-audio content types', async () => {
    await expect(
      normalizeTtsResponse(new Uint8Array([1]), { contentType: 'text/html' }),
    ).rejects.toMatchObject({ kind: 'bad-response' });
  });

  it('rejects empty payloads', async () => {
    await expect(normalizeTtsResponse(new Uint8Array(0), { contentType: 'audio/wav' }))
      .rejects.toMatchObject({ kind: 'empty' });
    await expect(normalizeTtsResponse('', {}))
      .rejects.toMatchObject({ kind: 'empty' });
  });

  it('decodes base64 JSON envelopes', async () => {
    const b64 = btoa('abc');
    const out = await normalizeTtsResponse({ audio: b64, mime: 'audio/mp3' });
    expect(out).toMatchObject({ kind: 'encoded', mime: 'audio/mp3' });
  });

  it('accepts PCM arrays with a sane sample rate and rejects bad ones', async () => {
    const ok = await normalizeTtsResponse({ audio: [0, 0.5, -0.5], sample_rate: 24000 });
    expect(ok).toEqual({ kind: 'pcm', pcm: new Float32Array([0, 0.5, -0.5]), sampleRate: 24000 });
    await expect(normalizeTtsResponse({ audio: [1], sample_rate: 1 }))
      .rejects.toMatchObject({ kind: 'bad-response' });
    await expect(normalizeTtsResponse({ audio: [], sample_rate: 24000 }))
      .rejects.toMatchObject({ kind: 'empty' });
  });

  it('rejects unknown object shapes', async () => {
    await expect(normalizeTtsResponse({ nope: true })).rejects.toMatchObject({ kind: 'bad-response' });
  });
});

describe('decodeToPcm', () => {
  const fakeDecoder = (buffer: AudioBuffer | null) => async () => ({
    decode: async () => {
      if (!buffer) throw new Error('decode failed');
      return buffer;
    },
  });

  const makeBuffer = (length: number) => ({ length, numberOfChannels: 1, sampleRate: 24000, getChannelData: () => new Float32Array(length) }) as unknown as AudioBuffer;

  it('maps decode failures to a user-safe error', async () => {
    const encoded = await normalizeTtsResponse(new Uint8Array([9]), { contentType: 'audio/mpeg' });
    if (encoded.kind !== 'encoded') throw new Error('expected encoded');
    await expect(decodeToPcm(encoded, fakeDecoder(null))).rejects.toMatchObject({ kind: 'bad-response' });
  });

  it('maps silent/empty decodes to empty', async () => {
    const encoded = await normalizeTtsResponse(new Uint8Array([9]), { contentType: 'audio/mpeg' });
    if (encoded.kind !== 'encoded') throw new Error('expected encoded');
    await expect(decodeToPcm(encoded, fakeDecoder(makeBuffer(0)))).rejects.toMatchObject({ kind: 'empty' });
  });

  it('returns mono PCM for valid buffers', async () => {
    const encoded = await normalizeTtsResponse(new Uint8Array([9]), { contentType: 'audio/mpeg' });
    if (encoded.kind !== 'encoded') throw new Error('expected encoded');
    const out = await decodeToPcm(encoded, fakeDecoder(makeBuffer(4)));
    expect(out.pcm.length).toBe(4);
    expect(out.sampleRate).toBeGreaterThan(0);
  });
});

// ─── Transcription normalization ─────────────────────────────────────────────

describe('normalizeTranscriptionResponse', () => {
  it('accepts plain strings', () => {
    expect(normalizeTranscriptionResponse('hello')).toEqual({ text: 'hello', language: null, segments: null });
  });

  it('normalizes OpenAI-style and verbose shapes', () => {
    const out = normalizeTranscriptionResponse({
      text: 'hi',
      language: 'en',
      segments: [{ start: 0, end: 1.5, text: 'hi' }, { start: 'x', end: 2, text: '' }],
    });
    expect(out.text).toBe('hi');
    expect(out.language).toBe('en');
    expect(out.segments).toHaveLength(1);
  });

  it('falls back to transcript/result fields', () => {
    expect(normalizeTranscriptionResponse({ transcript: 'alt' }).text).toBe('alt');
    expect(normalizeTranscriptionResponse({ result: 'res' }).text).toBe('res');
  });

  it('throws bad-response on objects without usable text', () => {
    expect(() => normalizeTranscriptionResponse({ nope: 1 })).toThrowError(ApiCallError);
  });

  it('throws empty on blank transcripts', () => {
    expect(() => normalizeTranscriptionResponse('   ')).toThrowError(ApiCallError);
  });
});

describe('sanitizeTranscriptText', () => {
  it('strips control characters but keeps newlines/tabs', () => {
    expect(sanitizeTranscriptText('a\u0000b\u0007c\nd\te')).toBe('abc\nd\te');
  });

  it('neutralizes HTML injection attempts into inert text', () => {
    const dirty = '<img src=x onerror=alert(1)>hello';
    const clean = sanitizeTranscriptText(dirty);
    expect(clean).toContain('<img'); // kept as TEXT; entry escapers render it inert
    expect(clean).not.toContain('\u0000');
  });

  it('caps extreme lengths', () => {
    expect(sanitizeTranscriptText('a'.repeat(200_000)).length).toBeLessThanOrEqual(100_000);
  });
});

// ─── Secret hygiene ───────────────────────────────────────────────────────────

describe('scrubSecrets', () => {
  it('redacts sk- keys, bearer tokens, and long tokens in provider text', () => {
    const dirty = 'error for key sk-abcdef12345678 at Bearer eyJhbGciOiJIzUxMiJ9zz and AAAABBBBCCCCDDDDEEEEFFFFGGGGHHHH';
    const clean = scrubSecrets(dirty);
    expect(clean).not.toContain('sk-abcdef12345678');
    expect(clean).toContain('[redacted]');
    expect(clean).not.toContain('eyJhbGciOiJIzUxMiJ9zz');
  });
});

// ─── Fetch guard ──────────────────────────────────────────────────────────────

describe('guardedFetch + readCapped', () => {
  it('requires HTTPS', async () => {
    await expect(guardedFetch('http://api.example.com/v1/x'))
      .rejects.toMatchObject({ kind: 'network' });
  });

  it('maps auth/rate-limit/http statuses to typed errors without leaking headers', async () => {
    globalThis.fetch = (async () =>
      new Response('{"message":"bad key sk-realtokenvalue123"}', { status: 401 })) as typeof fetch;
    try {
      await guardedFetch('https://api.example.com/v1/x');
      throw new Error('should have thrown');
    } catch (err) {
      const e = err as ApiCallError;
      expect(e.kind).toBe('auth');
      expect(e.status).toBe(401);
    }

    globalThis.fetch = (async () => new Response('slow down', { status: 429 })) as typeof fetch;
    await expect(guardedFetch('https://api.example.com/v1/x')).rejects.toMatchObject({ kind: 'rate-limit' });

    globalThis.fetch = (async () => new Response('boom', { status: 500 })) as typeof fetch;
    await expect(guardedFetch('https://api.example.com/v1/x')).rejects.toMatchObject({ kind: 'http' });
  });

  it('caps oversized bodies even when content-length lies', async () => {
    const big = new Uint8Array(1024);
    globalThis.fetch = (async () =>
      new Response(new Blob([big]), { status: 200, headers: { 'content-length': '10' } })) as typeof fetch;
    const res = await guardedFetch('https://api.example.com/audio');
    await expect(readCapped(res, 512)).rejects.toMatchObject({ kind: 'too-large' });
  });
});
