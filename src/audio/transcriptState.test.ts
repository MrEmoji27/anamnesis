import { describe, expect, it } from 'vitest';
import {
  TRANSCRIBING, TRANSCRIPTION_FAILED, hasWords, shownTranscript, systemSpeechErrorText, transcriberErrorText,
} from './transcriptState';

describe('a transcript with no words in it', () => {
  it('is not taken for words', () => {
    expect(hasWords(TRANSCRIBING)).toBe(false);
    expect(hasWords(TRANSCRIPTION_FAILED)).toBe(false);
    expect(hasWords('')).toBe(false);
    expect(hasWords(undefined)).toBe(false);
    expect(hasWords('Call home on Sunday.')).toBe(true);
  });

  it('does not claim work that nobody is doing', () => {
    expect(shownTranscript(TRANSCRIBING, true)).toBe('Transcribing...');
    expect(shownTranscript(TRANSCRIBING, false)).toBe('Transcription stopped before it finished.');
    expect(shownTranscript('Call home on Sunday.', false)).toBe('Call home on Sunday.');
    expect(shownTranscript(undefined, false)).toBe('');
  });
});

describe('what went wrong, in words', () => {
  it('names the connection when the model could not be downloaded', () => {
    expect(transcriberErrorText('Failed to fetch')).toMatch(/could not be downloaded/);
    expect(transcriberErrorText('TypeError: NetworkError when attempting to fetch resource.')).toMatch(/connection/);
    expect(transcriberErrorText('Out of memory')).toBe('Out of memory');
    expect(transcriberErrorText(undefined)).toMatch(/could not be transcribed/);
  });

  it('speaks up when the system speech engine fails, and not for silence', () => {
    for (const code of ['network', 'service-not-allowed', 'audio-capture', undefined]) {
      expect(systemSpeechErrorText(code, 'en-US')).toMatch(/Local Whisper/);
    }
    expect(systemSpeechErrorText('language-not-supported', 'xx-XX')).toContain('xx-XX');
    expect(systemSpeechErrorText('not-allowed', 'en-US')).toMatch(/permission/);
    expect(systemSpeechErrorText('no-speech', 'en-US')).toBeNull();
    expect(systemSpeechErrorText('aborted', 'en-US')).toBeNull();
  });
});
