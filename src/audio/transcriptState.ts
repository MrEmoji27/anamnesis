/**
 * What a voice note's transcript says while there are no words in it yet.
 *
 * The state is kept in the transcript itself, in SQLite, so it outlives the app.
 * Close the app in the middle and the note says "Transcribing..." for ever.
 * Only the panel knows whether someone is really at work on it: that is `busy`.
 */
export const TRANSCRIBING = 'Transcribing...';
export const TRANSCRIPTION_FAILED = 'Transcription failed.';

/** Real words, and not a note about their absence. */
export function hasWords(transcript: string | null | undefined): boolean {
  return !!transcript && transcript !== TRANSCRIBING && transcript !== TRANSCRIPTION_FAILED;
}

/** What to print under a note. */
export function shownTranscript(transcript: string | null | undefined, busy: boolean): string {
  if (busy) return TRANSCRIBING;
  if (transcript === TRANSCRIBING) return 'Transcription stopped before it finished.';
  return transcript ?? '';
}

/** The transcriber's own words are for a developer. A lost connection is the common one. */
export function transcriberErrorText(message: string | undefined): string {
  if (!message) return 'The recording is saved, but it could not be transcribed.';
  if (/failed to fetch|networkerror|network error|load failed|err_internet/i.test(message)) {
    return 'The recording is saved, but the transcription model could not be downloaded. Check your connection, then press Re-transcribe.';
  }
  return message;
}

/**
 * What to say when the system's speech engine gives up. Null when there is
 * nothing to say: silence and a stopped recording are not faults.
 */
export function systemSpeechErrorText(code: string | undefined, language: string): string | null {
  if (code === 'no-speech' || code === 'aborted') return null;
  if (code === 'language-not-supported') {
    return `Language '${language}' is not supported by your browser or system speech engine.`;
  }
  if (code === 'not-allowed') return 'Microphone permission denied.';
  return 'The system speech engine is not working, so there will be no transcript. The recording is still saved. You can pick Local Whisper in Settings, Voice.';
}
