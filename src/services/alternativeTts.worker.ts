// Kitten and Supertonic worker: model loading and ONNX inference stay off the UI thread.
// Audio streams back chunk-by-chunk so playback starts before generation ends.
//
// Pocket TTS was removed: its nested-worker architecture is unstable under
// WebView2 (the packaged Windows app) and crashed with opaque events.
import { SUPERTONIC, SUPERTONIC_VOICE_OPTIONS, supertonicVoiceUrl } from './speechModels';
import { capChunks, splitIntoChunks } from './speechText';
import { resolveLocalInferenceThreads, type TtsResourceConfig } from './ttsResources';

/** Read before Kitten pins it to 1. */
const CORES = navigator.hardwareConcurrency || 2;

let kittenModel: any = null;
let generationId = 0;
let kittenOrtConfigured = false;

/**
 * kitten-tts-js force-overwrites `ort.env.wasm.numThreads` with
 * navigator.hardwareConcurrency, ignoring every external setting. Pinning the
 * value to 1 before the library loads keeps inference single-threaded under
 * WebView2, where ONNX pthread workers crash the whole pipeline.
 */
function pinHardwareConcurrencyForKitten(): void {
  try {
    Object.defineProperty(navigator, 'hardwareConcurrency', { configurable: true, value: 1 });
  } catch { /* non-configurable environment */ }
}

function maxThreads(config: Partial<TtsResourceConfig> = {}): number {
  return resolveLocalInferenceThreads({
    profile: config.profile ?? 'balanced',
    unlocked: config.unlocked ?? false,
    maxThreads: config.maxThreads ?? 4,
  }, CORES, self.crossOriginIsolated === true, navigator.userAgent);
}

function post(message: unknown, transfer?: Transferable[]): void {
  if (transfer) (self as unknown as Worker).postMessage(message, transfer);
  else (self as unknown as Worker).postMessage(message);
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** Breadcrumb for diagnosing packaged-app stalls (relayed to page console). */
function stage(stage: string): void {
  post({ type: 'stage', stage });
}

async function loadKitten(config: Partial<TtsResourceConfig> = {}): Promise<any> {
  if (kittenModel) return kittenModel;
  if (!kittenOrtConfigured) {
    pinHardwareConcurrencyForKitten();
    stage('kitten: importing ort');
    const ort = await import('onnxruntime-web');
    ort.env.wasm.wasmPaths = new URL('/ort/', self.location.origin).href;
    ort.env.wasm.simd = true;
    ort.env.wasm.numThreads = maxThreads(config);
    kittenOrtConfigured = true;
  }
  stage('kitten: importing library');
  const { KittenTTS } = await import('kitten-tts-js');
  stage('kitten: loading model');
  kittenModel = await KittenTTS.from_pretrained('KittenML/kitten-tts-nano-0.8');
  stage('kitten: model ready');
  return kittenModel;
}

let supertonic: Promise<any> | null = null;

function loadSupertonic(config: Partial<TtsResourceConfig> = {}): Promise<any> {
  supertonic ??= (async () => {
    const { env, pipeline } = await import('@huggingface/transformers');
    env.allowLocalModels = false;
    const wasm = env.backends.onnx.wasm as any;
    wasm.wasmPaths = new URL('/ort/', self.location.origin).href;
    wasm.numThreads = maxThreads(config);
    // Three files arrive side by side, so progress is counted over all of them.
    // The small ones beside them finish at once and would start the bar at 100.
    const files = new Map<string, { loaded: number; total: number }>();
    let shown = 0;
    return pipeline('text-to-speech', SUPERTONIC.id, {
      revision: SUPERTONIC.revision,
      dtype: SUPERTONIC.dtype,
      device: 'wasm',
      progress_callback: (info: any) => {
        if (info.status !== 'progress' || !info.total || !info.file.endsWith('.onnx')) return;
        files.set(info.file, { loaded: info.loaded, total: info.total });
        const sum = (key: 'loaded' | 'total') => [...files.values()].reduce((n, f) => n + f[key], 0);
        shown = Math.max(shown, (sum('loaded') / sum('total')) * 100);
        post({ type: 'progress', info: { progress: shown } });
      },
    });
  })();
  supertonic.catch(() => { supertonic = null; });
  return supertonic;
}

/** A voice is a small file. Kept beside the model, so it works offline too. */
async function supertonicVoice(voice: string): Promise<Float32Array> {
  const url = supertonicVoiceUrl(voice);
  const cache = 'caches' in self ? await caches.open('transformers-cache') : null;
  let response = await cache?.match(url);
  if (!response) {
    response = await fetch(url);
    if (!response.ok) throw new Error(`The voice could not be downloaded (${response.status}).`);
    await cache?.put(url, response.clone());
  }
  return new Float32Array(await response.arrayBuffer());
}

async function* streamSupertonic(text: string, voice: string, speed: number, config: Partial<TtsResourceConfig>) {
  const pipe = await loadSupertonic(config);
  const speaker_embeddings = await supertonicVoice(voice);
  const limit = /[\u3040-\u30ff\uac00-\ud7af]/.test(text) ? 120 : 300;
  for (const chunk of capChunks(splitIntoChunks(text), limit)) {
    // `na` lets the model work out the language of each piece.
    const { audio, sampling_rate } = await pipe(`<na>${chunk}</na>`, {
      speaker_embeddings, num_inference_steps: SUPERTONIC.steps, speed: 1.05 * speed,
    });
    yield { audio: { data: audio as Float32Array, sampling_rate: sampling_rate as number } };
  }
}

async function* streamKitten(text: string, voice: string, speed: number, config: Partial<TtsResourceConfig>) {
  const model = await loadKitten(config);
  stage('kitten: generating');
  yield* model.stream(text, { voice: voice || 'Leo', speed, clean: true });
}

async function load(engine: string, config: Partial<TtsResourceConfig>): Promise<void> {
  if (engine !== 'supertonic') { await loadKitten(config); return; }
  await loadSupertonic(config);
  await Promise.all(SUPERTONIC_VOICE_OPTIONS.map(v => supertonicVoice(v.id)));
}

function sendAudio(id: number, audio: Float32Array, sampleRate: number): void {
  const copy = new Float32Array(audio);
  post({ type: 'audio-chunk', id, audio: copy.buffer, sampleRate }, [copy.buffer]);
}

async function generate(id: number, engine: string, text: string, voice: string, speed: number, config: Partial<TtsResourceConfig>): Promise<void> {
  const run = ++generationId;
  try {
    const iterator = (engine === 'supertonic' ? streamSupertonic : streamKitten)(text, voice, speed, config);
    let sent = 0;
    for await (const chunk of iterator) {
      if (run !== generationId) return;
      sent += 1;
      stage(`${engine}: chunk ${sent}`);
      sendAudio(id, chunk.audio.data, chunk.audio.sampling_rate);
    }
    stage(`${engine}: done (${sent} chunks)`);
    if (run === generationId) post({ type: 'done', id });
  } catch (error) {
    if (run === generationId) post({ type: 'error', id, message: messageOf(error) });
  }
}

self.addEventListener('message', event => {
  const msg = event.data;
  void (async () => {
    try {
      if (msg.type === 'load') {
        await load(msg.engine, msg);
        post({ type: 'ready', engine: msg.engine });
      }
      else if (msg.type === 'generate') await generate(msg.id, msg.engine, msg.text, msg.voice, msg.speed, msg);
      else if (msg.type === 'stop') generationId += 1;
    } catch (error) {
      post({ type: 'error', message: messageOf(error) });
    }
  })();
});
