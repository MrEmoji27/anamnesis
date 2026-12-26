import { pipeline, env, Tensor } from '@huggingface/transformers';
import { resolveLocalInferenceThreads, type TtsResourceConfig } from '../services/ttsResources';
import { loudness, splitAtQuiet } from '../services/speechText';
import { isModelCached, transcriptionModel } from '../services/speechModels';
import { pickLanguage, whisperOptions } from './whisperLanguage';

// Disable checking for local files on disk; load models directly from HuggingFace CDN/cache.
env.allowLocalModels = false;

const onnxBackend = (env as any).backends?.onnx;
if (!onnxBackend?.wasm) {
  throw new Error('ONNX wasm backend env is unavailable in the transcription worker.');
}

function configureRuntime(config: Partial<TtsResourceConfig> = {}): void {
  onnxBackend.wasm.wasmPaths = new URL('/ort/', self.location.origin).href;
  onnxBackend.wasm.numThreads = resolveLocalInferenceThreads({
    profile: config.profile ?? 'balanced',
    unlocked: config.unlocked ?? false,
    maxThreads: config.maxThreads ?? 4,
  }, navigator.hardwareConcurrency || 2, self.crossOriginIsolated === true, navigator.userAgent);
}

// Serve the ONNX WASM runtime from the app bundle instead of the jsDelivr CDN.
configureRuntime();

interface ProgressData {
  status: string;
  progress?: number;
  file?: string;
}

const transcriberPromises = new Map<string, Promise<any>>();
const MULTILINGUAL_FALLBACK_MODEL = 'Xenova/whisper-tiny';

function resolveModelForLanguage(modelName: string, language: string | null): string {
  if (!transcriptionModel(modelName).englishOnly) return modelName;
  const normalized = language?.toLowerCase() ?? null;
  const isEnglish = normalized === 'en' || normalized === 'english';
  // Never force a larger model: if an English-only model is selected for a
  // non-English or auto-detected recording, use the small multilingual model.
  return isEnglish ? modelName : MULTILINGUAL_FALLBACK_MODEL;
}

function getTranscriber(modelName: string, onProgress: (data: ProgressData) => void) {
  let promise = transcriberPromises.get(modelName);
  if (!promise) {
    const loading: Promise<any> = pipeline('automatic-speech-recognition', modelName, {
      dtype: 'q8',
      device: 'wasm',
      revision: transcriptionModel(modelName).revision ?? 'main',
      progress_callback: onProgress as any,
    });
    // A failed download must not be remembered, or every retry fails with it.
    loading.catch(() => transcriberPromises.delete(modelName));
    transcriberPromises.set(modelName, loading);
    promise = loading;
  }
  return promise;
}

/** transformers.js counts progress for a file it reads from its cache as well.
 *  Passed on, that says "Downloading" about a model that is already here. */
async function isDownloaded(modelName: string): Promise<boolean> {
  try {
    const files = await (await caches.open('transformers-cache')).keys();
    return isModelCached(modelName, files.map(file => file.url));
  } catch {
    return false;
  }
}

const SAMPLE_RATE = 16_000;
const SILENCE = 0.005;

/** One decoder step over the first thirty seconds. See whisperLanguage.ts. */
async function detectLanguage(pipe: any, audio: Float32Array): Promise<string | null> {
  const { lang_to_id: langToId, decoder_start_token_id: start } = pipe.model.generation_config;
  if (!langToId) return null;
  const { input_features } = await pipe.processor(audio.subarray(0, 30 * SAMPLE_RATE));
  const { logits } = await pipe.model({
    input_features,
    decoder_input_ids: new Tensor('int64', BigInt64Array.from([BigInt(start)]), [1, 1]),
  });
  return pickLanguage(logits.data, langToId);
}

/** Moonshine takes a short clip and returns words. The times come from the cuts. */
async function runMoonshine(pipe: any, audio: Float32Array) {
  const segments = [];
  for (const { start, end } of splitAtQuiet(audio, SAMPLE_RATE)) {
    // On silence it makes words up.
    if (loudness(audio, start, end) < SILENCE) continue;
    const text = (await pipe(audio.subarray(start, end))).text.trim();
    if (text) segments.push({ start: start / SAMPLE_RATE, end: end / SAMPLE_RATE, text });
  }
  return { text: segments.map(s => s.text).join(' '), segments };
}

self.addEventListener('message', async (event: MessageEvent) => {
  const { audio, language, modelName, task, noteId, requestId, resourceProfile, resourceUnlocked, maxThreads } = event.data;
  configureRuntime({ profile: resourceProfile, unlocked: resourceUnlocked, maxThreads });

  const requestedModel = modelName || 'Xenova/whisper-base';
  const activeTask = task || 'transcribe';
  // A download has no recording and so no language. Swapping the model then
  // fetched Whisper Tiny whenever somebody asked for an English-only one.
  const activeModel = activeTask === 'download'
    ? requestedModel
    : resolveModelForLanguage(requestedModel, language || null);

  if (activeModel !== requestedModel) {
    self.postMessage({ status: 'model-fallback', requestedModel, modelName: activeModel, noteId, requestId });
  }

  if (activeTask === 'warmup' || activeTask === 'download') {
    try {
      self.postMessage({ status: 'loading', modelName: activeModel, noteId, requestId });
      const downloaded = await isDownloaded(activeModel);
      await getTranscriber(activeModel, (data: any) => {
        if (data.status === 'progress' && !downloaded) {
          self.postMessage({
            status: 'progress',
            progress: data.progress,
            file: data.file,
            modelName: activeModel,
            noteId,
            requestId,
          });
        }
      });
      self.postMessage({ status: 'completed', text: 'Model loaded successfully.', noteId, requestId });
    } catch (error: any) {
      console.error('[Transcription Worker Error]', error);
      self.postMessage({ status: 'error', error: error.message || String(error), noteId, requestId });
    }
    return;
  }

  if (!audio) return;

  // Silence detection: calculate RMS (Root Mean Square) amplitude
  if (loudness(audio) < SILENCE) {
    self.postMessage({
      status: 'completed',
      text: '',
      segments: [],
      noteId,
      requestId,
    });
    return;
  }

  try {
    self.postMessage({ status: 'loading', modelName: activeModel, noteId, requestId });

    const downloaded = await isDownloaded(activeModel);
    const pipe = await getTranscriber(activeModel, (data: any) => {
      if (data.status === 'progress' && !downloaded) {
        self.postMessage({
          status: 'progress',
          progress: data.progress,
          file: data.file,
          modelName: activeModel,
          noteId,
          requestId,
        });
      }
    });

    self.postMessage({ status: 'analyzing', noteId, requestId });

    // Whisper expectations: raw 16kHz mono audio float32 buffer
    const model = transcriptionModel(activeModel);
    if (model.family === 'moonshine') {
      self.postMessage({ status: 'completed', ...await runMoonshine(pipe, audio), noteId, requestId });
      return;
    }

    const multilingual = !model.englishOnly;
    const spoken = model.language || language || (multilingual ? await detectLanguage(pipe, audio) : null);
    const result = await pipe(audio, {
      chunk_length_s: 30,
      stride_length_s: 5,
      ...whisperOptions(multilingual, spoken, model.language ? 'transcribe' : activeTask),
      return_timestamps: true,
      temperature: 0.0,
      do_sample: false,
    });

    const chunks = result.chunks || [];
    const segments = chunks.map((c: any) => ({
      start: (c.timestamp && typeof c.timestamp[0] === 'number') ? c.timestamp[0] : 0,
      end: (c.timestamp && typeof c.timestamp[1] === 'number') ? c.timestamp[1] : 0,
      text: c.text
    }));

    self.postMessage({
      status: 'completed',
      text: result.text,
      segments: segments,
      noteId,
      requestId,
    });
  } catch (error: any) {
    console.error('[Transcription Worker Error]', error);
    self.postMessage({ status: 'error', error: error.message || String(error), noteId, requestId });
  }
});
