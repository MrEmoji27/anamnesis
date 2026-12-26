/**
 * Does speech work in the app people install?
 *
 *   npm run build
 *   npm run preview -- --port 4173      (in another terminal)
 *   npm run test:speech                 (every voice, two transcription models)
 *   npm run test:speech -- --all        (every transcription model as well)
 *
 * Each voice says a sentence, a transcription model listens, and the words have
 * to come back. Nothing is mocked. The first run downloads about 450 MB of
 * models from Hugging Face, and about 1 GB more with --all. They are kept in
 * node_modules/.cache after that. Needs Node 22.18 or newer.
 *
 * It also fails if anything talks to a host other than Hugging Face, and that is
 * the point. Kokoro used to fetch its runtime from a CDN. It worked, so nobody
 * noticed, and the README said it could not happen. The security policy did not
 * stop it: Tauri sends that with the page, and workers are not the page.
 */
import { chromium } from '@playwright/test';
import { readdirSync } from 'node:fs';
import { TRANSCRIPTION_MODELS } from '../src/services/speechModels.ts';

const args = process.argv.slice(2);
const option = (name, fallback) => {
  const at = args.indexOf(name);
  return at >= 0 ? args[at + 1] : fallback;
};
const url = option('--url', 'http://127.0.0.1:4173/');
const dist = option('--dist', 'dist');
const profile = option('--profile', 'node_modules/.cache/speech-check');

const files = readdirSync(`${dist}/assets`);
const asset = name => `/assets/${files.find(f => f.startsWith(name) && f.endsWith('.js'))}`;

const ENGLISH = {
  line: 'The rain stopped around four and I walked the long way home.',
  // "four" may come back as "4", so it is not here.
  words: ['rain', 'stopped', 'walked', 'long', 'way', 'home'],
};
const SPANISH = { line: 'Mi hermana llega el domingo y vamos a cenar en casa.', words: ['hermana', 'domingo', 'cenar', 'casa'] };
const HINDI = { line: 'आज बारिश चार बजे रुक गई और मैं लंबे रास्ते से घर गया।', words: ['baarish', 'chaar', 'raaste', 'ghar'] };

const TINY = 'Xenova/whisper-tiny';
const MOONSHINE = 'onnx-community/moonshine-base-ONNX';
const checks = [
  { voice: 'kokoro', ...ENGLISH, model: TINY },
  { voice: 'kitten', ...ENGLISH, model: TINY },
  { voice: 'supertonic', ...ENGLISH, model: MOONSHINE },
  { voice: 'supertonic', ...SPANISH, model: 'Xenova/whisper-base' },
  ...(!args.includes('--all') ? [] : TRANSCRIPTION_MODELS
    .filter(m => ![TINY, MOONSHINE, 'Xenova/whisper-base'].includes(m.id))
    .map(m => ({ voice: 'supertonic', ...(m.label === 'Hinglish' ? HINDI : ENGLISH), model: m.id }))),
];

const context = await chromium.launchPersistentContext(profile);
const strangers = new Set();
await context.route(/^https?:/, route => {
  const { origin, hostname } = new URL(route.request().url());
  const allowed = origin === new URL(url).origin || /(^|\.)(huggingface\.co|hf\.co)$/.test(hostname);
  if (allowed) return route.continue();
  strangers.add(hostname);
  return route.abort();
});
const page = await context.newPage();
await page.goto(url, { waitUntil: 'domcontentloaded' });

const results = await page.evaluate(async ({ workers, checks }) => {
  const LIMIT_MS = 240_000;

  /** Start a worker, send it one message, and wait for `settle` to return a value. */
  const ask = (script, message, settle) => new Promise((resolve, reject) => {
    const worker = new Worker(script, { type: 'module' });
    const stop = (finish, value) => { clearTimeout(timer); worker.terminate(); finish(value); };
    const timer = setTimeout(() => stop(reject, new Error('timed out')), LIMIT_MS);
    worker.onerror = event => stop(reject, new Error(event.message || 'worker crashed'));
    worker.onmessage = ({ data }) => {
      const error = data.type === 'error' ? data.message : data.status === 'error' ? data.error : null;
      if (error) return stop(reject, new Error(error));
      const value = settle(data);
      if (value !== undefined) stop(resolve, value);
    };
    worker.postMessage(message);
  });

  const VOICES = {
    kokoro: { script: workers.kokoro, voice: 'af_heart' },
    kitten: { script: workers.other, voice: 'Leo' },
    supertonic: { script: workers.other, voice: 'F1' },
  };

  const speak = (engine, text) => {
    const { script, voice } = VOICES[engine];
    const parts = [];
    let rate = 24_000;
    return ask(script, { type: 'generate', id: 1, engine, voice, text, speed: 1 }, data => {
      if (data.audio) {
        parts.push(new Float32Array(data.audio.buffer ?? data.audio));
        rate = data.sampleRate ?? data.samplingRate ?? rate;
      }
      if (data.type !== 'done') return undefined;
      const samples = new Float32Array(parts.reduce((n, part) => n + part.length, 0));
      let at = 0;
      for (const part of parts) { samples.set(part, at); at += part.length; }
      return { samples, rate };
    });
  };

  const listen = async ({ samples, rate }, model) => {
    const offline = new OfflineAudioContext(1, Math.ceil(samples.length / rate * 16_000), 16_000);
    const buffer = offline.createBuffer(1, samples.length, rate);
    buffer.copyToChannel(samples, 0);
    const source = offline.createBufferSource();
    source.buffer = buffer;
    source.connect(offline.destination);
    source.start();
    const audio = (await offline.startRendering()).getChannelData(0);
    // An English-only model hands anything else to Whisper Tiny, so it is told.
    // The others are not, which covers working out the language as well.
    const language = /moonshine|\.en$/.test(model) ? 'english' : null;
    return ask(workers.transcription,
      { audio, language, modelName: model, task: 'transcribe', noteId: 'check', requestId: 1 },
      data => (data.status === 'completed' ? data.text : undefined));
  };

  const queue = checks.map((check, index) => ({ ...check, index }));
  const results = [];
  await Promise.all([1, 2, 3].map(async () => {
    for (let check; (check = queue.shift());) {
      const started = performance.now();
      const result = await speak(check.voice, check.line).then(sound => listen(sound, check.model))
        .then(text => ({ text }), error => ({ error: error.message }));
      results[check.index] = { ...result, seconds: (performance.now() - started) / 1000 };
    }
  }));
  return results;
}, {
  workers: {
    kokoro: asset('kokoroTts.worker'),
    other: asset('alternativeTts.worker'),
    transcription: asset('transcription.worker'),
  },
  checks,
});
await context.close();

let failed = strangers.size > 0;
for (const host of strangers) console.log(`FAIL contacted ${host}`);
checks.forEach(({ voice, model, words }, i) => {
  const { text = '', error, seconds } = results[i];
  const missing = words.filter(word => !text.toLowerCase().includes(word));
  // Supertonic never says a line the same way twice, so one word may be misheard.
  const ok = !error && missing.length <= 1;
  failed ||= !ok;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${voice} to ${model} (${seconds.toFixed(0)}s): ${error ?? `"${text.trim()}"`}${!error && missing.length ? ` (missed: ${missing.join(', ')})` : ''}`);
});
process.exit(failed ? 1 : 0);
