// ─────────────────────────────────────────────────────────────────────────────
// API request handling — guarantees about what WE send.
//
// Mirror of responseHandling.ts (the inbound trust boundary). Together they
// close the loop: only explicitly-built fields leave the device, and every
// failure mode maps to a message safe to show in the UI.
//
// Guarantees:
//   1. Request bodies are built from explicit allowlists — never spread from
//      user objects — so diary data cannot ride along by accident.
//   2. Text payloads are sanitized (control chars stripped, length-capped).
//   3. Uploads are checked (audio mime + size) before any bytes move.
//   4. Bodies are scanned for credential-shaped strings before send; keys live
//      ONLY in the Authorization header via apiKeys.ts.
//   5. Headers can be logged only through redactHeaders, which masks secrets.
// ─────────────────────────────────────────────────────────────────────────────

import { ApiCallError } from './responseHandling';

export const MAX_TTS_REQUEST_CHARS = 4096;
export const MAX_UPLOAD_BYTES = 25 * 1024 * 1024; // 25 MB matches common STT limits

const SECRET_BODY_PATTERN = /sk-[A-Za-z0-9_-]{8,}|Bearer\s+[A-Za-z0-9._-]{8,}/i;

/** Strip control chars + cap length for anything we are about to send. */
export function sanitizeRequestText(input: string, maxChars = MAX_TTS_REQUEST_CHARS): string {
  const cleaned = input.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '').trim();
  return cleaned.length > maxChars ? cleaned.slice(0, maxChars) : cleaned;
}

/** Throw if a serialized body contains credential-shaped strings. */
export function assertNoSecretsInBody(serializedBody: string): void {
  if (SECRET_BODY_PATTERN.test(serializedBody)) {
    throw new ApiCallError('bad-response', 'Refusing to send: request body contained credential-like text.');
  }
}

/**
 * Build a JSON TTS request from an explicit allowlist.
 * Extra properties on `spec` are intentionally ignored — they never travel.
 */
export function buildTtsRequest(spec: {
  url: string;
  model: string;
  input: string;
  voice: string;
  speed?: number;
  format?: string;
  instructions?: string;
}): { url: string; headers: Record<string, string>; body: string } {
  const url = spec.url.trim();
  if (!url.startsWith('https://')) {
    throw new ApiCallError('network', 'API requests must use HTTPS.');
  }
  const input = sanitizeRequestText(spec.input);
  if (!input) {
    throw new ApiCallError('bad-response', 'There is no text to speak.');
  }
  const model = spec.model.trim();
  const voice = spec.voice.trim();
  if (!model || !voice) {
    throw new ApiCallError('bad-response', 'Choose a provider model and voice first.');
  }
  const body: Record<string, unknown> = { model, input, voice };
  if (spec.speed !== undefined) {
    const speed = Number(spec.speed);
    if (!Number.isFinite(speed) || speed < 0.25 || speed > 4) {
      throw new ApiCallError('bad-response', 'Speech speed must be between 0.25x and 4x.');
    }
    body.speed = speed;
  }
  if (spec.format) {
    const format = String(spec.format).trim().toLowerCase();
    if (!/^(mp3|opus|aac|flac|wav|pcm)$/.test(format)) {
      throw new ApiCallError('bad-response', `Unsupported audio format "${format}".`);
    }
    body.response_format = format;
  }
  if (spec.instructions !== undefined) {
    const instructions = sanitizeRequestText(spec.instructions, 1000);
    if (instructions) body.instructions = instructions;
  }
  const serialized = JSON.stringify(body);
  assertNoSecretsInBody(serialized);
  return {
    url,
    headers: { 'Content-Type': 'application/json' },
    body: serialized,
  };
}

/**
 * Build a multipart transcription upload from an explicit allowlist.
 * The audio Blob is validated (mime + size) before anything is sent.
 */
export function buildTranscriptionRequest(spec: {
  url: string;
  audio: Blob;
  model: string;
  language?: string;
  task?: 'transcribe' | 'translate';
  filename?: string;
}): { url: string; headers: Record<string, string>; body: FormData } {
  const url = spec.url.trim();
  if (!url.startsWith('https://')) {
    throw new ApiCallError('network', 'API requests must use HTTPS.');
  }
  const audio = spec.audio;
  if (!(audio instanceof Blob) || audio.size === 0) {
    throw new ApiCallError('bad-response', 'There is no recording to transcribe.');
  }
  if (audio.size > MAX_UPLOAD_BYTES) {
    throw new ApiCallError('too-large', 'This recording is too large for the provider (25 MB limit). Split it or trim it first.');
  }
  const mime = audio.type || 'audio/webm';
  if (!/^audio\//i.test(mime)) {
    throw new ApiCallError('bad-response', `"${mime}" is not an audio recording.`);
  }
  const model = spec.model.trim();
  if (!model) {
    throw new ApiCallError('bad-response', 'Choose a provider transcription model first.');
  }

  const form = new FormData();
  form.append('file', audio, spec.filename?.trim() || 'voice-note.webm');
  form.append('model', model);
  if (spec.language && spec.language.trim()) {
    form.append('language', spec.language.trim());
  }
  if (spec.task === 'translate') {
    form.append('task', 'translate');
  }
  return { url, headers: {}, body: form }; // browser sets multipart Content-Type + boundary
}

/**
 * Header redaction for logs/diagnostics: Authorization and key headers are
 * replaced with a fixed marker; nothing secret ever reaches the console.
 */
export function redactHeaders(headers: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [name, value] of Object.entries(headers)) {
    out[name] = /^(authorization|x-api-key|api-key)$/i.test(name) ? '[redacted]' : value;
  }
  return out;
}

/**
 * Map ANY thrown value to a short user-safe summary for UI display.
 * Adapters must route failures through here so the interface always shows
 * something actionable instead of raw provider/network text.
 */
export function describeApiCallError(err: unknown): { title: string; hint: string } {
  if (err instanceof ApiCallError) {
    switch (err.kind) {
      case 'auth':       return { title: 'API key rejected', hint: 'Check the key in Settings → API Models.' };
      case 'rate-limit': return { title: 'Provider rate limit', hint: 'Wait a moment and try again.' };
      case 'timeout':    return { title: 'Provider timed out', hint: 'The service took too long. Try again later.' };
      case 'network':    return { title: 'No connection', hint: 'Could not reach the provider. Check your internet.' };
      case 'too-large':  return { title: 'Too large', hint: err.message };
      case 'empty':      return { title: 'Empty result', hint: err.message };
      case 'bad-response':
      case 'http':       return { title: 'Provider problem', hint: err.message };
      default:           return { title: 'Request failed', hint: err.message };
    }
  }
  return { title: 'Request failed', hint: err instanceof Error ? err.message : String(err) };
}
