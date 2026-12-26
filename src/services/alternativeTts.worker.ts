// Kitten TTS worker: model loading and ONNX inference stay off the UI thread.
// Audio streams back chunk-by-chunk so playback starts before generation ends.
//
// Pocket TTS was removed: its nested-worker architecture is unstable under
// WebView2 (the packaged Windows app) and crashed with opaque events.
import { resolveLocalInferenceThreads, type TtsResourceConfig } from './ttsResources';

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
  }, navigator.hardwareConcurrency || 2, self.crossOriginIsolated === true, navigator.userAgent);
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
    const ort = await import('kitten-ort');
    ort.env.wasm.wasmPaths = new URL('/ort/kitten/', self.location.origin).href;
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

function sendAudio(id: number, audio: Float32Array, sampleRate: number): void {
  const copy = new Float32Array(audio);
  post({ type: 'audio-chunk', id, audio: copy.buffer, sampleRate }, [copy.buffer]);
}

async function generate(id: number, text: string, voice: string, speed: number, config: Partial<TtsResourceConfig>): Promise<void> {
  const run = ++generationId;
  try {
    const model = await loadKitten(config);
    stage('kitten: generating');
    const iterator = model.stream(text, { voice: voice || 'Leo', speed, clean: true });
    let sent = 0;
    for await (const chunk of iterator) {
      if (run !== generationId) return;
      sent += 1;
      stage(`kitten: chunk ${sent} (${Math.round(chunk.audio.duration)}s)`);
      sendAudio(id, chunk.audio.data, chunk.audio.sampling_rate);
    }
    stage(`kitten: done (${sent} chunks)`);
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
        await loadKitten(msg);
        post({ type: 'ready', engine: msg.engine });
      }
      else if (msg.type === 'generate') await generate(msg.id, msg.text, msg.voice, msg.speed, msg);
      else if (msg.type === 'stop') generationId += 1;
    } catch (error) {
      post({ type: 'error', message: messageOf(error) });
    }
  })();
});
