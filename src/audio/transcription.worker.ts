import { pipeline, env, Tensor } from '@huggingface/transformers';
import { resolveLocalInferenceThreads, type TtsResourceConfig } from '../services/ttsResources';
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
  const englishOnly = modelName.toLowerCase().endsWith('.en');
  if (!englishOnly) return modelName;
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
      progress_callback: onProgress as any,
    });
    // A failed download must not be remembered, or every retry fails with it.
    loading.catch(() => transcriberPromises.delete(modelName));
    transcriberPromises.set(modelName, loading);
    promise = loading;
  }
  return promise;
}

const SAMPLE_RATE = 16_000;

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

self.addEventListener('message', async (event: MessageEvent) => {
  const { audio, language, modelName, task, noteId, requestId, resourceProfile, resourceUnlocked, maxThreads } = event.data;
  configureRuntime({ profile: resourceProfile, unlocked: resourceUnlocked, maxThreads });

  const requestedModel = modelName || 'Xenova/whisper-base';
  const activeModel = resolveModelForLanguage(requestedModel, language || null);
  const activeTask = task || 'transcribe';

  if (activeModel !== requestedModel) {
    self.postMessage({ status: 'model-fallback', requestedModel, modelName: activeModel, noteId, requestId });
  }

  if (activeTask === 'warmup' || activeTask === 'download') {
    try {
      self.postMessage({ status: 'loading', modelName: activeModel, noteId, requestId });
      await getTranscriber(activeModel, (data: any) => {
        if (data.status === 'progress') {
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
  let sum = 0;
  for (let i = 0; i < audio.length; i++) {
    sum += audio[i] * audio[i];
  }
  const rms = Math.sqrt(sum / audio.length);
  if (rms < 0.005) {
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

    const pipe = await getTranscriber(activeModel, (data: any) => {
      if (data.status === 'progress') {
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
    const multilingual = !activeModel.toLowerCase().endsWith('.en');
    const spoken = language || (multilingual ? await detectLanguage(pipe, audio) : null);
    const result = await pipe(audio, {
      chunk_length_s: 30,
      stride_length_s: 5,
      ...whisperOptions(multilingual, spoken, activeTask),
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
