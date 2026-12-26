import { SUPERTONIC, isModelUrl } from './speechModels';
import { isRecoverableWorkerError, type TtsResourceConfig } from './ttsResources';

export type AlternativeTtsEngine = 'kitten' | 'supertonic';

export const KITTEN_VOICE_OPTIONS = [
  'Bella', 'Jasper', 'Luna', 'Bruno', 'Rosie', 'Hugo', 'Kiki', 'Leo',
] as const;

type ProgressInfo = {
  progress?: number;
  loaded?: number;
  total?: number;
  file?: string;
  label?: string;
  status?: string;
};
type ProgressHandler = (info: ProgressInfo) => void;

type Session = {
  id: number;
  context: AudioContext;
  gain: GainNode;
  nextStart: number;
  activeSources: number;
  done: boolean;
  finished: boolean;
};

const CACHE_NAMES: Record<AlternativeTtsEngine, string> = {
  kitten: 'kitten-tts',
  supertonic: 'transformers-cache',
};

// A cache with only some files present (an interrupted download) must NOT
// count as "downloaded" — otherwise the Download button disappears forever.
const COMPLETE_CACHE_FRAGMENTS: Record<AlternativeTtsEngine, string[]> = {
  // config + voices + the model itself
  kitten: ['config.json', 'voices.npz', '.onnx'],
  supertonic: ['text_encoder', 'latent_denoiser', 'voice_decoder', 'f1.bin'],
};

/** An engine's own files. Supertonic shares its cache with Whisper and Kokoro. */
async function cachedKeys(engine: AlternativeTtsEngine): Promise<{ cache: Cache; keys: readonly Request[] }> {
  const cache = await caches.open(CACHE_NAMES[engine]);
  const keys = await cache.keys();
  return { cache, keys: engine === 'supertonic' ? keys.filter(key => isModelUrl(SUPERTONIC.id, key.url)) : keys };
}

function cacheUrlsComplete(engine: AlternativeTtsEngine, urls: string[]): boolean {
  const needles = COMPLETE_CACHE_FRAGMENTS[engine];
  return needles.every(frag => urls.some(url => url.toLowerCase().includes(frag)));
}

async function purgeIncompleteCache(engine: AlternativeTtsEngine): Promise<void> {
  if (!('caches' in window)) return;
  try {
    const { cache, keys } = await cachedKeys(engine);
    if (!keys.length) return;
    const urls = keys.map(k => k.url);
    if (!cacheUrlsComplete(engine, urls)) {
      await Promise.all(keys.map(key => cache.delete(key)));
    }
  } catch { /* best effort */ }
}

let worker: Worker | null = null;
let requestId = 0;
let loadWaiters: Array<{ engine: AlternativeTtsEngine; resolve: () => void; reject: (error: Error) => void; onProgress?: ProgressHandler }> = [];
let pendingReject: ((error: Error) => void) | null = null;
let session: Session | null = null;
let finishPlayback: (() => void) | null = null;
let run = 0;

function errorOf(error: unknown): Error {
  return error instanceof Error ? error : new Error(String(error));
}

function closeContext(context: AudioContext | null): void {
  if (context) void context.close().catch(() => {});
}

function finishIfReady(target: Session): void {
  if (target.finished || !target.done || target.activeSources > 0) return;
  target.finished = true;
  if (session === target) session = null;
  closeContext(target.context);
  const resolve = finishPlayback;
  finishPlayback = null;
  resolve?.();
}

function handleMessage(data: any): void {
  if (data.type === 'progress') {
    loadWaiters.forEach(waiter => waiter.onProgress?.(data.info));
    return;
  }
  if (data.type === 'stage') {
    console.info('[tts-stage]', data.stage);
    return;
  }
  if (data.type === 'ready') {
    const waiting = loadWaiters.filter(item => item.engine === data.engine);
    loadWaiters = loadWaiters.filter(item => item.engine !== data.engine);
    waiting.forEach(item => item.resolve());
    return;
  }
  if (data.type === 'audio-chunk') {
    const target = session;
    if (!target || target.id !== data.id || target.finished) return;
    const pcm = new Float32Array(data.audio);
    if (!pcm.length) return;
    const buffer = target.context.createBuffer(1, pcm.length, data.sampleRate);
    buffer.copyToChannel(pcm, 0);
    const source = target.context.createBufferSource();
    source.buffer = buffer;
    source.connect(target.gain);
    const start = Math.max(target.context.currentTime + 0.06, target.nextStart);
    source.start(start);
    target.nextStart = start + buffer.duration;
    target.activeSources += 1;
    source.onended = () => {
      if (session !== target) return;
      target.activeSources -= 1;
      finishIfReady(target);
    };
    return;
  }
  if (data.type === 'done') {
    const target = session;
    if (!target || target.id !== data.id) return;
    target.done = true;
    pendingReject = null;
    finishIfReady(target);
    return;
  }
  if (data.type === 'error') {
    const error = new Error(data.message || 'Alternative TTS failed.');
    if (data.id !== undefined && session?.id === data.id) {
      const target = session;
      if (!target) return;
      target.finished = true;
      session = null;
      closeContext(target.context);
      pendingReject?.(error);
      pendingReject = null;
      finishPlayback?.();
      finishPlayback = null;
    } else {
      const waiting = loadWaiters;
      loadWaiters = [];
      waiting.forEach(item => item.reject(error));
    }
  }
}

function ensureWorker(): Worker {
  if (!worker) {
    const target = new Worker(new URL('./alternativeTts.worker.ts', import.meta.url), { type: 'module' });
    worker = target;
    target.onmessage = event => {
      if (worker !== target) return;
      handleMessage(event.data);
    };
    target.onerror = event => {
      if (worker !== target) return;
      const error = new Error((event as ErrorEvent).message || 'TTS worker failed.');
      worker = null;
      pendingReject?.(error);
      pendingReject = null;
      const waiting = loadWaiters;
      loadWaiters = [];
      waiting.forEach(item => item.reject(error));
      finishPlayback?.();
      finishPlayback = null;
    };
  }
  return worker;
}

function terminateWorker(): void {
  worker?.terminate();
  worker = null;
}

export async function getAlternativeModelStatus(engine: AlternativeTtsEngine): Promise<{ cached: boolean; files: number }> {
  if (!('caches' in window)) return { cached: false, files: 0 };
  const { keys } = await cachedKeys(engine);
  const complete = keys.length > 0 && cacheUrlsComplete(engine, keys.map(key => key.url));
  return { cached: complete, files: keys.length };
}

export async function downloadAlternativeModel(engine: AlternativeTtsEngine, onProgress?: ProgressHandler, resourceConfig: Partial<TtsResourceConfig> = {}): Promise<void> {
  // An interrupted earlier download leaves junk that must not count as cached.
  await purgeIncompleteCache(engine);
  const attempt = () => {
    const target = ensureWorker();
    return new Promise<void>((resolve, reject) => {
      loadWaiters.push({ engine, resolve, reject, onProgress });
      target.postMessage({ type: 'load', engine, ...resourceConfig });
    });
  };
  try {
    await attempt();
  } catch (err) {
    // WebView2 occasionally kills the first worker spawn; a fresh one works.
    if (isRecoverableWorkerError(err)) {
      terminateWorker();
      await attempt();
      return;
    }
    throw err;
  }
}

export async function deleteAlternativeModel(engine: AlternativeTtsEngine): Promise<void> {
  stopAlternativeTts();
  terminateWorker();
  if (!('caches' in window)) return;
  const { cache, keys } = await cachedKeys(engine);
  await Promise.all(keys.map(key => cache.delete(key)));
}

export function stopAlternativeTts(): void {
  run += 1;
  const target = session;
  session = null;
  if (target) {
    target.finished = true;
    closeContext(target.context);
  }
  const hadWork = pendingReject !== null || loadWaiters.length > 0;
  const resolve = finishPlayback;
  finishPlayback = null;
  resolve?.();
  if (hadWork) {
    terminateWorker();
    pendingReject?.(new DOMException('Speech stopped.', 'AbortError'));
    pendingReject = null;
    const waiting = loadWaiters;
    loadWaiters = [];
    waiting.forEach(item => item.reject(new DOMException('Speech stopped.', 'AbortError')));
  }
}

export function resetAlternativeTts(): void {
  stopAlternativeTts();
  terminateWorker();
}

export async function speakWithAlternative(
  engine: AlternativeTtsEngine,
  text: string,
  options: { voice?: string; speed?: number; volume?: number; resourceConfig?: Partial<TtsResourceConfig>; onProgress?: ProgressHandler; onEnd?: () => void } = {},
): Promise<void> {
  try {
    await speakAlternativeOnce(engine, text, options);
  } catch (err) {
    // WebView2 occasionally kills the first worker spawn; retry once fresh.
    if (isRecoverableWorkerError(err)) {
      await speakAlternativeOnce(engine, text, options);
      return;
    }
    throw err;
  }
}

async function speakAlternativeOnce(
  engine: AlternativeTtsEngine,
  text: string,
  options: { voice?: string; speed?: number; volume?: number; resourceConfig?: Partial<TtsResourceConfig>; onProgress?: ProgressHandler; onEnd?: () => void },
): Promise<void> {
  stopAlternativeTts();
  const currentRun = run;
  const AudioContextCtor = window.AudioContext || (window as any).webkitAudioContext;
  if (!AudioContextCtor) throw new Error('Web Audio is unavailable for this TTS engine.');
  const context = new AudioContextCtor() as AudioContext;
  void context.resume().catch(() => {});
  const gain = context.createGain();
  gain.gain.value = Math.min(1, Math.max(0, options.volume ?? 1));
  gain.connect(context.destination);
  const id = ++requestId;
  const targetSession: Session = { id, context, gain, nextStart: 0, activeSources: 0, done: false, finished: false };
  session = targetSession;

  try {
    ensureWorker().postMessage({ type: 'generate', id, engine, text, voice: options.voice, speed: options.speed ?? 1, ...options.resourceConfig });
    await new Promise<void>((resolve, reject) => {
      pendingReject = reject;
      finishPlayback = () => { options.onEnd?.(); resolve(); };
    });
  } catch (error) {
    if (session === targetSession) {
      targetSession.finished = true;
      session = null;
      closeContext(targetSession.context);
      pendingReject = null;
      finishPlayback = null;
    }
    if (currentRun !== run) return;
    throw errorOf(error);
  } finally {
    if (!session && !targetSession.finished) closeContext(context);
  }
}
