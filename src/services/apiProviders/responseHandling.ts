// ─────────────────────────────────────────────────────────────────────────────
// API response handling — the trust boundary for future cloud TTS/transcription.
//
// Everything a provider returns is UNTRUSTED INPUT. This module is the only
// place that turns raw provider payloads into the app's internal shapes:
//
//   TTS audio      → NormalizedAudio  → existing AudioContext playback queue
//   Transcription  → TranscriptResult → existing transcript UI/entry paths
//
// Design rules:
//   • Validate shape, size, and content before anything reaches the player or
//     an entry (providers change formats; HTML must never pass through).
//   • Fail with typed errors and user-safe messages; never leak the API key
//     (scrubbed even from provider error bodies).
//   • Never throw raw provider text at the UI.
// ─────────────────────────────────────────────────────────────────────────────

export const MAX_AUDIO_BYTES = 50 * 1024 * 1024; // 50 MB of encoded audio is generous
export const MAX_TEXT_CHARS = 100_000;
const DEFAULT_TIMEOUT_MS = 60_000;

export type ApiErrorKind =
  | 'auth'          // 401/403 — bad or missing key
  | 'rate-limit'    // 429
  | 'timeout'
  | 'network'       // connection-level failure
  | 'http'          // other non-2xx
  | 'bad-response'  // 2xx but unusable body
  | 'too-large'
  | 'empty';

export class ApiCallError extends Error {
  readonly kind: ApiErrorKind;
  readonly status?: number;
  constructor(kind: ApiErrorKind, message: string, status?: number) {
    super(message);
    this.name = 'ApiCallError';
    this.kind = kind;
    this.status = status;
  }
}

/** Remove anything secret-looking from provider text before it reaches logs/UI. */
export function scrubSecrets(text: string): string {
  return text
    .replace(/sk-[A-Za-z0-9_-]{8,}/g, '[redacted]')
    .replace(/Bearer\s+[A-Za-z0-9._-]{8,}/gi, 'Bearer [redacted]')
    .replace(/\b[A-Za-z0-9_-]{40,}\b/g, '[redacted]');
}

function safeBodySnippet(body: string): string {
  return scrubSecrets(body).slice(0, 200);
}

// ─── Fetch guard ─────────────────────────────────────────────────────────────

/**
 * Fetch with timeout + response-size cap + typed error mapping.
 * `headers` may contain Authorization; it is never echoed in errors.
 */
export async function guardedFetch(
  url: string,
  init: RequestInit & { timeoutMs?: number } = {},
): Promise<Response> {
  const { timeoutMs = DEFAULT_TIMEOUT_MS, ...rest } = init;
  if (!url.startsWith('https://')) {
    throw new ApiCallError('network', 'API requests must use HTTPS.');
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { ...rest, signal: controller.signal });
    if (!res.ok) {
      let snippet = '';
      try { snippet = safeBodySnippet(await res.text()); } catch { /* body unreadable */ }
      if (res.status === 401 || res.status === 403) {
        throw new ApiCallError('auth', 'The API key was rejected by the provider.', res.status);
      }
      if (res.status === 429) {
        throw new ApiCallError('rate-limit', 'Provider rate limit reached — try again later.', res.status);
      }
      throw new ApiCallError('http', `Provider error ${res.status}.${snippet ? ` ${snippet}` : ''}`, res.status);
    }
    return res;
  } catch (err) {
    if (err instanceof ApiCallError) throw err;
    if (controller.signal.aborted) {
      throw new ApiCallError('timeout', 'The provider took too long to respond.');
    }
    throw new ApiCallError('network', 'Could not reach the provider.');
  } finally {
    clearTimeout(timer);
  }
}

/** Read a response body enforcing the size cap while streaming. */
export async function readCapped(res: Response, capBytes = MAX_AUDIO_BYTES): Promise<Uint8Array> {
  const declared = Number(res.headers.get('content-length') ?? 0);
  if (declared > capBytes) {
    throw new ApiCallError('too-large', `Audio response exceeds the ${Math.round(capBytes / 1024 / 1024)} MB safety limit.`);
  }
  const reader = res.body?.getReader();
  if (!reader) throw new ApiCallError('bad-response', 'Provider returned an unreadable body.');
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > capBytes) {
      reader.cancel().catch(() => {});
      throw new ApiCallError('too-large', `Audio response exceeds the ${Math.round(capBytes / 1024 / 1024)} MB safety limit.`);
    }
    chunks.push(value);
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) { out.set(chunk, offset); offset += chunk.byteLength; }
  return out;
}

// ─── TTS audio normalization ─────────────────────────────────────────────────

export type NormalizedAudio =
  | { kind: 'encoded'; data: Uint8Array; mime: string } // mp3/wav/ogg… → decode next
  | { kind: 'pcm'; pcm: Float32Array; sampleRate: number };

const AUDIO_MIME_PATTERN = /^audio\//i;

/** Accept the shapes providers actually return: bytes, Blob, base64 JSON field. */
export async function normalizeTtsResponse(
  payload: ArrayBuffer | Uint8Array | Blob | string | Record<string, unknown>,
  opts: { contentType?: string; sampleRate?: number } = {},
): Promise<NormalizedAudio> {
  // Raw PCM JSON envelope: { audio: base64 | number[], sample_rate }
  if (payload && typeof payload === 'object' && !(payload instanceof Blob) && !ArrayBuffer.isView(payload) && !(payload instanceof ArrayBuffer)) {
    const obj = payload as Record<string, unknown>;
    const rate = Number(obj.sample_rate ?? obj.sampleRate ?? opts.sampleRate ?? 24000);
    if (typeof obj.audio === 'string') {
      const bytes = base64ToBytes(obj.audio);
      return { kind: 'encoded', data: bytes, mime: String(obj.mime ?? 'audio/mpeg') };
    }
    if (Array.isArray(obj.audio)) {
      const pcm = float32FromArray(obj.audio as unknown[]);
      if (!pcm.length) throw new ApiCallError('empty', 'The provider returned no audible speech.');
      if (!Number.isFinite(rate) || rate < 8000 || rate > 192000) {
        throw new ApiCallError('bad-response', 'Provider returned an unsupported sample rate.');
      }
      return { kind: 'pcm', pcm, sampleRate: rate };
    }
    throw new ApiCallError('bad-response', 'Provider returned an unrecognized audio format.');
  }

  if (typeof payload === 'string') {
    const bytes = base64ToBytes(payload); // plain base64 body
    return { kind: 'encoded', data: bytes, mime: opts.contentType ?? 'audio/mpeg' };
  }

  if (payload instanceof Blob) {
    if (payload.size > MAX_AUDIO_BYTES) throw new ApiCallError('too-large', 'Audio response is too large.');
    const mime = payload.type || opts.contentType || 'audio/mpeg';
    if (!AUDIO_MIME_PATTERN.test(mime)) {
      throw new ApiCallError('bad-response', `Provider returned "${mime}" instead of audio.`);
    }
    return { kind: 'encoded', data: new Uint8Array(await payload.arrayBuffer()), mime };
  }

  const bytes = payload instanceof ArrayBuffer ? new Uint8Array(payload)
    : ArrayBuffer.isView(payload) ? new Uint8Array((payload as Uint8Array).buffer.slice((payload as Uint8Array).byteOffset, (payload as Uint8Array).byteOffset + (payload as Uint8Array).byteLength))
    : null;
  if (!bytes) throw new ApiCallError('bad-response', 'Provider returned an unrecognized audio format.');
  if (bytes.byteLength === 0) throw new ApiCallError('empty', 'The provider returned no audible speech.');
  if (bytes.byteLength > MAX_AUDIO_BYTES) throw new ApiCallError('too-large', 'Audio response is too large.');
  const mime = opts.contentType ?? 'audio/mpeg';
  if (!AUDIO_MIME_PATTERN.test(mime)) {
    throw new ApiCallError('bad-response', `Provider returned "${mime}" instead of audio.`);
  }
  return { kind: 'encoded', data: bytes, mime };
}

/** Decode any browser-supported encoded audio to mono PCM via WebAudio. */
export async function decodeToPcm(
  audio: NormalizedAudio & { kind: 'encoded' },
  decoderFactory: () => Promise<{ decode: (b: ArrayBuffer) => Promise<AudioBuffer> }> = defaultDecoder,
): Promise<{ pcm: Float32Array; sampleRate: number }> {
  const copy = new Uint8Array(audio.data.byteLength);
  copy.set(audio.data);
  let buffer: AudioBuffer;
  try {
    buffer = await (await decoderFactory()).decode(copy.buffer);
  } catch {
    throw new ApiCallError('bad-response', 'The provider returned audio this device cannot play.');
  }
  if (!buffer.length || !buffer.numberOfChannels) {
    throw new ApiCallError('empty', 'The provider returned no audible speech.');
  }
  const pcm = buffer.getChannelData(0).slice();
  return { pcm, sampleRate: buffer.sampleRate };
}

async function defaultDecoder(): Promise<{ decode: (b: ArrayBuffer) => Promise<AudioBuffer> }> {
  const Ctx = window.OfflineAudioContext || (window as any).webkitOfflineAudioContext;
  if (!Ctx) throw new Error('WebAudio unavailable');
  const ctx = new Ctx(1, 1, 48000);
  return {
    decode: (buf: ArrayBuffer) =>
      // Callback form avoids Safari's promise quirks; both are handled.
      new Promise<AudioBuffer>((resolve, reject) => {
        const p = ctx.decodeAudioData(buf, resolve, reject);
        if (p && typeof p.then === 'function') p.then(resolve, reject);
      }),
  };
}

// ─── Transcription normalization ─────────────────────────────────────────────

export type TranscriptSegment = { start: number; end: number; text: string };
export type TranscriptResult = {
  text: string;
  language: string | null;
  segments: TranscriptSegment[] | null;
};

/** Accept OpenAI-style `{text}`, verbose `{segments}`, `{transcript}`, or plain strings. */
export function normalizeTranscriptionResponse(payload: unknown): TranscriptResult {
  let text = '';
  let language: string | null = null;
  let segments: TranscriptSegment[] | null = null;

  if (typeof payload === 'string') {
    text = payload;
  } else if (payload && typeof payload === 'object') {
    const obj = payload as Record<string, unknown>;
    const rawText = obj.text ?? obj.transcript ?? obj.result;
    if (typeof rawText !== 'string') {
      throw new ApiCallError('bad-response', 'Provider returned a transcript without text.');
    }
    text = rawText;
    language = typeof obj.language === 'string' ? obj.language : typeof obj.lang === 'string' ? obj.lang : null;
    const rawSegments = (obj.segments ?? obj.words) as unknown;
    if (Array.isArray(rawSegments)) {
      segments = rawSegments
        .map(seg => {
          const s = (seg ?? {}) as Record<string, unknown>;
          const start = Number(s.start ?? s.from ?? 0);
          const end = Number(s.end ?? s.to ?? start);
          const segText = typeof s.text === 'string' ? s.text : '';
          if (!Number.isFinite(start) || !Number.isFinite(end) || !segText) return null;
          return { start, end, text: sanitizeTranscriptText(segText) };
        })
        .filter((s): s is TranscriptSegment => s !== null);
      if (!segments.length) segments = null;
    }
  } else {
    throw new ApiCallError('bad-response', 'Provider returned an unrecognized transcript format.');
  }

  text = sanitizeTranscriptText(text);
  if (!text && !segments) {
    throw new ApiCallError('empty', 'The provider returned an empty transcript.');
  }
  return { text, language, segments };
}

/** Strip control characters (HTML injection can't survive this + our escapers), cap length. */
export function sanitizeTranscriptText(input: string): string {
  const cleaned = input.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '').trim();
  return cleaned.length > MAX_TEXT_CHARS ? cleaned.slice(0, MAX_TEXT_CHARS) : cleaned;
}

// ─── helpers ──────────────────────────────────────────────────────────────────

function base64ToBytes(b64: string): Uint8Array {
  const clean = b64.trim();
  if (!clean) throw new ApiCallError('empty', 'The provider returned no audible speech.');
  try {
    const bin = atob(clean);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    if (!bytes.byteLength) throw new Error('empty');
    return bytes;
  } catch {
    throw new ApiCallError('bad-response', 'Provider returned malformed base64 audio.');
  }
}

function float32FromArray(values: unknown[]): Float32Array {
  const out = new Float32Array(values.length);
  for (let i = 0; i < values.length; i++) {
    const n = Number(values[i]);
    out[i] = Number.isFinite(n) ? n : 0;
  }
  return out;
}
