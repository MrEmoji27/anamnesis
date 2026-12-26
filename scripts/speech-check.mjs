/**
 * Does speech work in the app people install?
 *
 *   npm run build
 *   npm run preview -- --port 4173      (in another terminal)
 *   npm run test:speech
 *
 * Kokoro and Kitten each say a sentence, Whisper listens to both, and the words
 * have to come back. Nothing is mocked. The first run downloads about 200 MB of
 * models from Hugging Face; they are kept in node_modules/.cache after that.
 *
 * It also fails if anything talks to a host other than Hugging Face, and that is
 * the point. Kokoro used to fetch its runtime from a CDN. It worked, so nobody
 * noticed, and the README said it could not happen. The security policy did not
 * stop it: Tauri sends that with the page, and workers are not the page.
 */
import { chromium } from '@playwright/test';
import { readdirSync } from 'node:fs';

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

const LINE = 'The rain stopped around four and I walked the long way home.';
/** Words that must survive the round trip. "four" may come back as "4". */
const EXPECTED = ['rain', 'stopped', 'walked', 'long', 'way', 'home'];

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

const heard = await page.evaluate(async ({ kokoro, kitten, whisper, line }) => {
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

  const speak = (script, message) => {
    const parts = [];
    let rate = 24_000;
    return ask(script, { type: 'generate', id: 1, text: line, speed: 1, ...message }, data => {
      if (data.audio) {
        parts.push(new Float32Array(data.audio.buffer ?? data.audio));
        rate = data.sampleRate ?? rate;
      }
      if (data.type !== 'done') return undefined;
      const samples = new Float32Array(parts.reduce((n, part) => n + part.length, 0));
      let at = 0;
      for (const part of parts) { samples.set(part, at); at += part.length; }
      return { samples, rate };
    });
  };

  const listen = async ({ samples, rate }) => {
    const offline = new OfflineAudioContext(1, Math.ceil(samples.length / rate * 16_000), 16_000);
    const buffer = offline.createBuffer(1, samples.length, rate);
    buffer.copyToChannel(samples, 0);
    const source = offline.createBufferSource();
    source.buffer = buffer;
    source.connect(offline.destination);
    source.start();
    const audio = (await offline.startRendering()).getChannelData(0);
    // No language given, so this covers detecting it as well.
    return ask(whisper,
      { audio, language: null, modelName: 'Xenova/whisper-tiny', task: 'transcribe', noteId: 'check', requestId: 1 },
      data => (data.status === 'completed' ? data.text : undefined));
  };

  const roundTrip = (script, message) =>
    speak(script, message).then(listen).then(text => ({ text }), error => ({ error: error.message }));
  const [a, b] = await Promise.all([
    roundTrip(kokoro, { voice: 'af_heart' }),
    roundTrip(kitten, { engine: 'kitten', voice: 'Leo' }),
  ]);
  return { Kokoro: a, Kitten: b };
}, {
  kokoro: asset('kokoroTts.worker'),
  kitten: asset('alternativeTts.worker'),
  whisper: asset('transcription.worker'),
  line: LINE,
});
await context.close();

let failed = strangers.size > 0;
for (const host of strangers) console.log(`FAIL contacted ${host}`);
for (const [voice, { text = '', error }] of Object.entries(heard)) {
  const missing = EXPECTED.filter(word => !text.toLowerCase().includes(word));
  const ok = !error && missing.length === 0;
  failed ||= !ok;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${voice}: ${error ?? `heard "${text.trim()}"`}`);
}
process.exit(failed ? 1 : 0);
