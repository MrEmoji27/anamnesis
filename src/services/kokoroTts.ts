import { isRecoverableWorkerError, type TtsResourceConfig } from './ttsResources';

export const KOKORO_MODEL_ID = 'onnx-community/Kokoro-82M-v1.0-ONNX';
const CACHE_NAME = 'transformers-cache';

export const KOKORO_VOICE_OPTIONS = [
  { id: 'af_heart', label: 'Heart (US, feminine)' },
  { id: 'af_bella', label: 'Bella (US, feminine)' },
  { id: 'af_nicole', label: 'Nicole (US, feminine)' },
  { id: 'af_sarah', label: 'Sarah (US, feminine)' },
  { id: 'af_sky', label: 'Sky (US, feminine)' },
  { id: 'am_michael', label: 'Michael (US, masculine)' },
  { id: 'am_fenrir', label: 'Fenrir (US, masculine)' },
  { id: 'am_puck', label: 'Puck (US, masculine)' },
  { id: 'am_onyx', label: 'Onyx (US, masculine)' },
  { id: 'bf_emma', label: 'Emma (UK, feminine)' },
  { id: 'bf_isabella', label: 'Isabella (UK, feminine)' },
  { id: 'bm_george', label: 'George (UK, masculine)' },
  { id: 'bm_fable', label: 'Fable (UK, masculine)' },
] as const;

type ProgressInfo = { status?: string; progress?: number; file?: string };
type ProgressHandler = (info: ProgressInfo) => void;

type LoadWaiter = {
  resolve: () => void;
  reject: (error: Error) => void;
  onProgress?: ProgressHandler;
};

// Streaming playback state. Audio chunks arrive from the worker while
// generation is still running and are scheduled back-to-back on one context.
type PlaybackSession = {
  run: number;
  requestId: number;
  context: AudioContext;
  gain: GainNode;
  nextStartTime: number;
  activeCount: number;
  generationDone: boolean;
  finished: boolean;
};

let worker: Worker | null = null;
let requestSeq = 0;
let pendingReject: ((error: Error) => void) | null = null;
let pendingOnProgress: ProgressHandler | null = null;
let loadWaiters: LoadWaiter[] = [];
let playbackFinisher: (() => void) | null = null;

// Playback state (main thread only).
let activeRun = 0;
let session: PlaybackSession | null = null;

function closeContext(context: AudioContext | null): void {
  if (!context) return;
  void context.close().catch(() => {});
}

function failPending(error: Error): void {
  const reject = pendingReject;
  pendingReject = null;
  pendingOnProgress = null;
  reject?.(error);
}

function finishPlayback(): void {
  const finisher = playbackFinisher;
  playbackFinisher = null;
  finisher?.();
}

function maybeFinish(target: PlaybackSession): void {
  if (target.finished) return;
  if (target.generationDone && target.activeCount <= 0) {
    target.finished = true;
    if (session === target) session = null;
    closeContext(target.context);
    finishPlayback();
  }
}

function scheduleChunk(target: PlaybackSession, pcm: Float32Array<ArrayBuffer>, samplingRate: number): void {
  if (target.finished || pcm.length === 0) return;
  const buffer = target.context.createBuffer(1, pcm.length, samplingRate);
  buffer.copyToChannel(pcm, 0);
  const source = target.context.createBufferSource();
  source.buffer = buffer;
  source.connect(target.gain);
  // Schedule seamlessly after whatever is already queued.
  const startAt = Math.max(target.context.currentTime + 0.08, target.nextStartTime);
  source.start(startAt);
  target.nextStartTime = startAt + buffer.duration;
  target.activeCount += 1;
  source.onended = () => {
    if (session !== target) return;
    target.activeCount -= 1;
    maybeFinish(target);
  };
}

function handleMessage(data: any): void {
  if (!data || typeof data !== 'object') return;

  if (data.type === 'progress') {
    const info: ProgressInfo = data.info;
    if (data.id !== undefined) {
      pendingOnProgress?.(info);
    } else {
      loadWaiters.forEach(waiter => waiter.onProgress?.(info));
    }
    return;
  }

  if (data.type === 'ready') {
    const waiters = loadWaiters;
    loadWaiters = [];
    waiters.forEach(waiter => waiter.resolve());
    return;
  }

  if (data.type === 'audio-chunk') {
    const target = session;
    if (!target || data.id !== target.requestId) return;
    scheduleChunk(target, new Float32Array(data.audio), data.samplingRate);
    return;
  }

  if (data.type === 'done') {
    const target = session;
    if (!target || data.id !== target.requestId) return;
    target.generationDone = true;
    // Generation finished cleanly; only playback drain remains.
    pendingReject = null;
    pendingOnProgress = null;
    maybeFinish(target);
    return;
  }

  if (data.type === 'error') {
    const error = new Error(data.message || 'Kokoro speech failed.');
    if (data.id !== undefined && session && data.id === session.requestId) {
      const target = session;
      target.finished = true;
      session = null;
      closeContext(target.context);
      failPending(error);
      finishPlayback();
    } else {
      const waiters = loadWaiters;
      loadWaiters = [];
      waiters.forEach(waiter => waiter.reject(error));
    }
  }
}

function ensureWorker(): Worker {
  if (!worker) {
    const target = new Worker(new URL('./kokoroTts.worker.ts', import.meta.url), { type: 'module' });
    worker = target;
    target.onmessage = (event: MessageEvent) => {
      if (worker !== target) return;
      handleMessage(event.data);
    };
    target.onerror = event => {
      if (worker !== target) return;
      const message =
        (event as ErrorEvent).message || 'Kokoro speech worker failed to start.';
      worker = null;
      const error = new Error(message);
      const waiters = loadWaiters;
      loadWaiters = [];
      waiters.forEach(waiter => waiter.reject(error));
      failPending(error);
      finishPlayback();
    };
  }
  return worker;
}

function terminateWorker(): void {
  if (!worker) return;
  worker.terminate();
  worker = null;
}

function isKokoroCacheUrl(url: string): boolean {
  const normalized = decodeURIComponent(url).toLowerCase();
  return normalized.includes('kokoro-82m-v1.0-onnx');
}

export async function getKokoroModelStatus(): Promise<{ cached: boolean; files: number }> {
  if (!('caches' in window)) return { cached: false, files: 0 };
  const cache = await caches.open(CACHE_NAME);
  const keys = await cache.keys();
  const files = keys.filter(key => isKokoroCacheUrl(key.url)).length;
  return { cached: files > 0, files };
}

/** Explicitly download and initialize Kokoro without starting playback. */
export async function downloadKokoroModel(onProgress?: ProgressHandler, resourceConfig: Partial<TtsResourceConfig> = {}): Promise<void> {
  const attempt = () => {
    const target = ensureWorker();
    return new Promise<void>((resolve, reject) => {
      loadWaiters.push({ resolve, reject, onProgress });
      target.postMessage({ type: 'load', ...resourceConfig });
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

export async function deleteKokoroModel(): Promise<void> {
  stopKokoroSpeech();
  terminateWorker();
  if (!('caches' in window)) return;
  const cache = await caches.open(CACHE_NAME);
  const keys = await cache.keys();
  await Promise.all(keys.filter(key => isKokoroCacheUrl(key.url)).map(key => cache.delete(key)));
}

export function stopKokoroSpeech(): void {
  activeRun += 1;

  const target = session;
  session = null;
  if (target) {
    target.finished = true;
    try { target.gain.disconnect(); } catch { /* already disconnected */ }
    closeContext(target.context); // closing stops every scheduled source
  }

  const hadPending = pendingReject !== null || loadWaiters.length > 0;
  finishPlayback();
  if (hadPending) {
    terminateWorker(); // free CPU immediately; respawn lazily on next use
    failPending(new DOMException('Speech stopped.', 'AbortError'));
    const waiters = loadWaiters;
    loadWaiters = [];
    waiters.forEach(waiter => waiter.reject(new DOMException('Speech stopped.', 'AbortError')));
  }
}

export function resetKokoroTts(): void {
  stopKokoroSpeech();
  terminateWorker();
}

/** Generate and play speech locally, streaming audio as chunks are synthesized. */
export async function speakWithKokoro(
  text: string,
  options: {
    voice?: string;
    speed?: number;
    volume?: number;
    resourceConfig?: Partial<TtsResourceConfig>;
    onProgress?: ProgressHandler;
    onEnd?: () => void;
  } = {},
): Promise<void> {
  try {
    await speakKokoroOnce(text, options);
  } catch (err) {
    // WebView2 occasionally kills the first worker spawn; retry once fresh.
    if (isRecoverableWorkerError(err)) {
      await speakKokoroOnce(text, options);
      return;
    }
    throw err;
  }
}

async function speakKokoroOnce(
  text: string,
  options: {
    voice?: string;
    speed?: number;
    volume?: number;
    resourceConfig?: Partial<TtsResourceConfig>;
    onProgress?: ProgressHandler;
    onEnd?: () => void;
  },
): Promise<void> {
  stopKokoroSpeech();
  const run = activeRun;
  const AudioContextCtor = window.AudioContext || (window as any).webkitAudioContext;
  if (!AudioContextCtor) throw new Error('Web Audio is unavailable for Kokoro playback.');
  const context = new AudioContextCtor() as AudioContext;
  void context.resume().catch(() => {});
  const gain = context.createGain();
  gain.gain.value = Math.min(1, Math.max(0, options.volume ?? 1));
  gain.connect(context.destination);
  let targetSession: PlaybackSession | null = null;

  try {
    const target = ensureWorker();
    const requestId = ++requestSeq;
    targetSession = {
      run,
      requestId,
      context,
      gain,
      nextStartTime: 0,
      activeCount: 0,
      generationDone: false,
      finished: false,
    };
    session = targetSession;

    await new Promise<void>((resolve, reject) => {
      pendingReject = reject;
      pendingOnProgress = options.onProgress ?? null;
      playbackFinisher = () => {
        options.onEnd?.();
        resolve();
      };
      target.postMessage({
        type: 'generate',
        id: requestId,
        text,
        voice: options.voice || 'af_heart',
        speed: options.speed ?? 1,
        ...options.resourceConfig,
      });
    });
  } catch (error) {
    if (targetSession && session === targetSession) {
      targetSession.finished = true;
      session = null;
      closeContext(targetSession.context);
      pendingReject = null;
      pendingOnProgress = null;
      playbackFinisher = null;
    } else if (!targetSession) {
      closeContext(context);
    }
    if (run !== activeRun) return; // stopped on purpose - stay quiet
    throw error;
  }
}
