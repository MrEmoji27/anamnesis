import { describe, expect, it } from 'vitest';
import {
  SUPERTONIC, TRANSCRIPTION_MODELS, isModelCached, isModelUrl, supertonicVoiceUrl, transcriptionModel,
} from './speechModels';
import { DEFAULTS } from './settingsService';

const file = (id: string, name: string) => `https://huggingface.co/${id}/resolve/main/onnx/${name}`;

describe('the transcription models', () => {
  it('include the one a new diary starts with', () => {
    expect(TRANSCRIPTION_MODELS.map(m => m.id)).toContain(DEFAULTS.transcriptionModel);
  });

  it('are each listed once, with a size and a reason to pick them', () => {
    expect(new Set(TRANSCRIPTION_MODELS.map(m => m.id)).size).toBe(TRANSCRIPTION_MODELS.length);
    for (const m of TRANSCRIPTION_MODELS) {
      expect(m.size, m.id).toMatch(/^\d+ MB$/);
      expect(m.note, m.id).not.toBe('');
    }
  });

  it('pin the repos that are not from a known author', () => {
    for (const m of TRANSCRIPTION_MODELS) {
      if (!/^(Xenova|onnx-community)\//.test(m.id)) expect(m.revision, m.id).toMatch(/^[0-9a-f]{40}$/);
    }
    expect(SUPERTONIC.revision).toMatch(/^[0-9a-f]{40}$/);
  });

  it('still answer for a model that has left the list', () => {
    expect(transcriptionModel('Someone/whisper-old.en').englishOnly).toBe(true);
    expect(transcriptionModel('Someone/whisper-old').englishOnly).toBe(false);
  });
});

describe('what is downloaded', () => {
  const english = [
    file('Xenova/whisper-tiny.en', 'encoder_model_quantized.onnx'),
    file('Xenova/whisper-tiny.en', 'decoder_model_merged_quantized.onnx'),
  ];

  it('does not take the English model for the multilingual one', () => {
    // One name is the start of the other. This used to show both as downloaded,
    // and deleting one deleted both.
    expect(isModelCached('Xenova/whisper-tiny.en', english)).toBe(true);
    expect(isModelCached('Xenova/whisper-tiny', english)).toBe(false);
    expect(english.some(url => isModelUrl('Xenova/whisper-tiny', url))).toBe(false);
  });

  it('does not count a download that was cut off', () => {
    expect(isModelCached('Xenova/whisper-tiny.en', english.slice(0, 1))).toBe(false);
  });
});

describe('Supertonic voices', () => {
  it('come from the pinned commit', () => {
    expect(supertonicVoiceUrl('M3')).toBe(`https://huggingface.co/${SUPERTONIC.id}/resolve/${SUPERTONIC.revision}/voices/M3.bin`);
  });

  it('fall back to the first one, so a bad setting cannot build a strange address', () => {
    expect(supertonicVoiceUrl('../../x')).toMatch(/\/F1\.bin$/);
  });
});
