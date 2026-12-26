// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { decodeAudioDataAndClose, isAbortError, isCurrentRecordingStart, isCurrentTranscriptionRequest, isCurrentTranscriptionMessage } from './AudioPanel';

describe('transcription response identity', () => {
  it('rejects an older response for the same note', () => {
    expect(isCurrentTranscriptionMessage({ noteId: 'note-1', requestId: 1 }, 'note-1', 2)).toBe(false);
  });

  it('accepts only the matching note and request', () => {
    expect(isCurrentTranscriptionMessage({ noteId: 'note-1', requestId: 2 }, 'note-1', 2)).toBe(true);
    expect(isCurrentTranscriptionMessage({ noteId: 'note-2', requestId: 2 }, 'note-1', 2)).toBe(false);
  });
});

describe('audio playback errors', () => {
  it('recognizes browser playback cancellation without treating it as a user-visible error', () => {
    expect(isAbortError(new DOMException('playback interrupted', 'AbortError'))).toBe(true);
    expect(isAbortError(new Error('decode failed'))).toBe(false);
  });
});

describe('Whisper decode lifecycle', () => {
  it('closes the decode context when decoding rejects', async () => {
    const context = {
      decodeAudioData: async () => { throw new Error('invalid audio'); },
      close: vi.fn(async () => undefined),
    } as unknown as AudioContext;

    await expect(decodeAudioDataAndClose(context, new ArrayBuffer(0))).rejects.toThrow('invalid audio');
    expect(context.close).toHaveBeenCalledTimes(1);
  });
});

describe('recording start lifecycle', () => {
  it('invalidates a pending start after stop is requested', () => {
    expect(isCurrentRecordingStart(4, 4)).toBe(true);
    expect(isCurrentRecordingStart(4, 5)).toBe(false);
  });
});

describe('transcription request lifecycle', () => {
  it('does not apply failure state from an older request', () => {
    expect(isCurrentTranscriptionRequest(7, 7)).toBe(true);
    expect(isCurrentTranscriptionRequest(7, 8)).toBe(false);
  });
});
