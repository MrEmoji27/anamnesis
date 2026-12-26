// Kokoro TTS worker: keeps model loading and ONNX inference off the UI thread
// so the app stays responsive while speech is being generated. Text is
// synthesized sentence-chunk by sentence-chunk and streamed back so playback
// can start long before the whole entry has finished generating.
import { env } from '@huggingface/transformers';
import { KokoroTTS } from 'kokoro-js';
import { resolveLocalInferenceThreads, type TtsResourceConfig } from './ttsResources';

const KOKORO_MODEL_ID = 'onnx-community/Kokoro-82M-v1.0-ONNX';

// Configure the ONNX runtime before any session is created. The WASM backend
// is served from the app bundle (/ort/) so no CDN round-trip is needed.
//
// This is the transformers.js `env`, on purpose. kokoro-js exports an `env` too,
// but that one has no `backends`. Settings written there went nowhere, and the
// runtime was quietly fetched from a CDN instead. The security policy does not
// catch that: Tauri sends it with the page, and a worker is not the page.
const wasmConfig = env.backends.onnx.wasm as any;
wasmConfig.wasmPaths = new URL('/ort/', self.location.origin).href;
// Multi-threaded WASM needs SharedArrayBuffer, which requires cross-origin
// isolation (the packaged Tauri app sends COOP/COEP headers). Fall back to a
// single thread everywhere else.
const isolated = (self as unknown as { crossOriginIsolated?: boolean }).crossOriginIsolated === true;
const cores = navigator.hardwareConcurrency || 2;

function applyResourceProfile(config: Partial<TtsResourceConfig> = {}): void {
  wasmConfig.numThreads = resolveLocalInferenceThreads({
    profile: config.profile ?? 'balanced',
    unlocked: config.unlocked ?? false,
    maxThreads: config.maxThreads ?? 4,
  }, cores, isolated, navigator.userAgent);
}

applyResourceProfile();

type ProgressInfo = { status?: string; progress?: number; file?: string };

let modelPromise: Promise<KokoroTTS> | null = null;

function loadModel(onProgress?: (info: ProgressInfo) => void): Promise<KokoroTTS> {
  if (!modelPromise) {
    modelPromise = KokoroTTS.from_pretrained(KOKORO_MODEL_ID, {
      dtype: 'q8',
      device: 'wasm',
      progress_callback: (info: ProgressInfo) => onProgress?.(info),
    }).catch(error => {
      modelPromise = null;
      throw error;
    });
  }
  return modelPromise;
}

function postMessage(message: unknown, transfer?: Transferable[]): void {
  if (transfer) (self as unknown as Worker).postMessage(message, transfer);
  else (self as unknown as Worker).postMessage(message);
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** Split text into speakable chunks so audio starts flowing quickly. */
export function splitIntoChunks(text: string): string[] {
  const normalized = text.replace(/\s+/g, ' ').trim();
  if (!normalized) return [];
  const sentences = normalized.match(/[^.!?…。！？]+[.!?…。！？]*\s*/g) ?? [normalized];
  const chunks: string[] = [];
  let current = '';

  // The first chunk is deliberately short: it gates time-to-first-audio.
  const limit = () => (chunks.length === 0 ? 130 : 300);

  const pushCurrent = () => {
    if (current.trim()) chunks.push(current.trim());
    current = '';
  };

  for (const sentence of sentences) {
    if (sentence.length > 400) {
      // Pathological run-on sentence: break it at clause boundaries.
      pushCurrent();
      let piece = '';
      const flushPiece = () => { if (piece.trim()) chunks.push(piece.trim()); piece = ''; };
      for (const part of sentence.split(/(?<=[,;:—])\s*/)) {
        if (piece && (piece + part).length > limit()) flushPiece();
        piece += part;
      }
      current = piece; // tail keeps accumulating with the following sentences
      continue;
    }
    if (current && (current + sentence).length > limit()) pushCurrent();
    current += sentence;
  }
  pushCurrent();

  // A single long sentence can bypass the normal sentence-group limit. Split
  // its first clause/word boundary so time-to-first-audio stays short too.
  if (chunks[0]?.length > 130) {
    const first = chunks[0];
    const boundary = Math.max(
      first.lastIndexOf(' ', 130),
      first.lastIndexOf(',', 130),
      first.lastIndexOf(';', 130),
      first.lastIndexOf(':', 130),
    );
    const cut = boundary > 40 ? boundary + 1 : 130;
    const head = first.slice(0, cut).trim();
    const tail = first.slice(cut).trim();
    if (head && tail) chunks.splice(0, 1, head, tail);
  }
  return chunks.filter(chunk => /[\p{L}\p{N}]/u.test(chunk));
}

let generationSeq = 0;
let queue: Promise<void> = Promise.resolve();

async function handle(msg: any): Promise<void> {
  if (msg.type === 'configure') {
    applyResourceProfile(msg);
    return;
  }
  if (msg.type === 'load') {
    applyResourceProfile(msg);
    try {
      await loadModel(info => postMessage({ type: 'progress', info }));
      postMessage({ type: 'ready' });
    } catch (error) {
      postMessage({ type: 'error', message: errorMessage(error) });
    }
    return;
  }

  if (msg.type === 'generate') {
    applyResourceProfile(msg.profile);
    const generation = ++generationSeq;
    try {
      const model = await loadModel(info => postMessage({ type: 'progress', id: msg.id, info }));
      if (generation !== generationSeq) return;
      const chunks = splitIntoChunks(String(msg.text ?? ''));
      for (let i = 0; i < chunks.length; i++) {
        const output = await model.generate(chunks[i], {
          voice: msg.voice,
          speed: msg.speed,
        });
        if (generation !== generationSeq) return;
        // Copy so exactly the audio bytes are transferred (and detachable).
        const audio = new Float32Array(output.audio as Float32Array);
        postMessage(
          {
            type: 'audio-chunk',
            id: msg.id,
            seq: i,
            total: chunks.length,
            audio: audio.buffer,
            samplingRate: output.sampling_rate,
          },
          [audio.buffer],
        );
      }
      if (generation !== generationSeq) return;
      postMessage({ type: 'done', id: msg.id });
    } catch (error) {
      if (generation === generationSeq) {
        postMessage({ type: 'error', id: msg.id, message: errorMessage(error) });
      }
    }
    return;
  }

  if (msg.type === 'stop') {
    generationSeq += 1; // discard any in-flight result
  }
}

self.addEventListener('message', (event: MessageEvent) => {
  const msg = event.data;
  // Serialize handling so concurrent requests never interleave inference.
  queue = queue.then(() => handle(msg)).catch(() => {});
});
