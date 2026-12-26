/**
 * The speech models you can download, and what each one needs.
 *
 * Every model here has been run in this app's own engine, on one CPU thread,
 * because one thread is what WebView2 allows. Plenty of better known models are
 * missing for that reason: Whisper large-v3-turbo needed more than two minutes
 * for a clip of 26 seconds. `npm run test:speech -- --all` runs the whole list.
 *
 * Repos that are not from the library's own authors are pinned to a commit, so
 * what was tested is what gets downloaded.
 */
export type TranscriptionModel = {
  id: string;
  label: string;
  /** Download size, for the list. */
  size: string;
  /** One line on when to pick it. */
  note: string;
  /** Knows no other language, so other recordings go to a multilingual model. */
  englishOnly?: boolean;
  /** Moonshine takes no language, no task and no timestamps. */
  family?: 'whisper' | 'moonshine';
  /** Always run as this language, whatever was asked for. */
  language?: string;
  revision?: string;
};

export const TRANSCRIPTION_MODELS: TranscriptionModel[] = [
  { id: 'Xenova/whisper-base', label: 'Whisper Base', size: '77 MB', note: '99 languages. Recommended' },
  { id: 'onnx-community/moonshine-base-ONNX', label: 'Moonshine Base', size: '63 MB', note: 'English. More than twice as fast as Whisper Base', englishOnly: true, family: 'moonshine' },
  { id: 'Xenova/whisper-small.en', label: 'Whisper Small English', size: '249 MB', note: 'English. The most accurate here, and slower', englishOnly: true },
  { id: 'Hirecentive-D3l/Whisper-Hindi2Hinglish-Swift-ONNX', label: 'Hinglish', size: '102 MB', note: 'Hindi and Hinglish speech, written in English letters', language: 'en', revision: '5f3742e111fdb0ee9f6d5356e325a47bd7783b98' },
  { id: 'Xenova/whisper-tiny', label: 'Whisper Tiny', size: '41 MB', note: '99 languages. For slow computers' },
  { id: 'Xenova/whisper-tiny.en', label: 'Whisper Tiny English', size: '41 MB', note: 'English. For slow computers', englishOnly: true },
  { id: 'Xenova/whisper-base.en', label: 'Whisper Base English', size: '77 MB', note: 'English', englishOnly: true },
  { id: 'Xenova/whisper-small', label: 'Whisper Small', size: '249 MB', note: '99 languages. More accurate, and very slow' },
];

/** A model from the list, or a plain Whisper entry for an id that has left it. */
export function transcriptionModel(id: string): TranscriptionModel {
  return TRANSCRIPTION_MODELS.find(m => m.id === id)
    ?? { id, label: id, size: '', note: '', englishOnly: id.toLowerCase().endsWith('.en') };
}

/** Whether a cached URL is one of this model's files. `whisper-tiny` is the
 *  start of `whisper-tiny.en`, so the id has to be matched to its end. */
export function isModelUrl(id: string, url: string): boolean {
  return decodeURIComponent(url).includes(`/${id}/`);
}

/** Both halves have to be there. One alone is a download that was cut off. */
export function isModelCached(id: string, urls: string[]): boolean {
  const mine = urls.filter(url => isModelUrl(id, url));
  return ['encoder', 'decoder'].every(half => mine.some(url => url.includes(half) && url.includes('.onnx')));
}

export const SUPERTONIC = {
  id: 'open-world-group/Supertonic-3-ONNX',
  revision: '0642207fc25f1a390cde0d7a4536de477d372b4a',
  /** Eight bits for the part that runs five times. The others turn to mush. */
  dtype: { text_encoder: 'fp32', latent_denoiser: 'q8', voice_decoder: 'fp32' },
  /** Fewer steps are faster and clip. */
  steps: 5,
} as const;

export const SUPERTONIC_VOICE_OPTIONS = [
  ...[1, 2, 3, 4, 5].map(n => ({ id: `F${n}`, label: `Voice ${n} (feminine)` })),
  ...[1, 2, 3, 4, 5].map(n => ({ id: `M${n}`, label: `Voice ${n + 5} (masculine)` })),
];

export function supertonicVoiceUrl(voice: string): string {
  const id = SUPERTONIC_VOICE_OPTIONS.some(v => v.id === voice) ? voice : 'F1';
  return `https://huggingface.co/${SUPERTONIC.id}/resolve/${SUPERTONIC.revision}/voices/${id}.bin`;
}
