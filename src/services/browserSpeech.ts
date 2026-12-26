/**
 * v0.8.5 - the browser's own speech synthesis, where it exists.
 *
 * It does not exist on Linux. WebKitGTK ships no Web Speech API at all, so
 * `window.speechSynthesis` is undefined there, and the app called
 * `.cancel()` on it from an effect that runs at mount. The first Linux launch
 * rendered its window and then went straight to the crash screen:
 *
 *   undefined is not an object (evaluating 'window.speechSynthesis.cancel')
 *
 * Every use goes through here now. The two local engines, Kokoro and the
 * alternative worker, are unaffected -- they are ours and they run anywhere.
 */

/** Whether the platform can speak at all through the browser. */
export function hasBrowserSpeech(): boolean {
  return typeof window !== 'undefined'
    && 'speechSynthesis' in window
    && typeof window.speechSynthesis !== 'undefined';
}

/** Whether an utterance can be built, which is a separate question. */
export function canSpeakBrowser(): boolean {
  return hasBrowserSpeech() && typeof SpeechSynthesisUtterance !== 'undefined';
}

/**
 * Stop whatever the browser was saying. Safe to call anywhere, including on a
 * platform that has never heard of speech synthesis.
 */
export function stopBrowserSpeech(): void {
  if (!hasBrowserSpeech()) return;
  try {
    window.speechSynthesis.cancel();
  } catch {
    // A cancel that throws is still a stop as far as the caller is concerned.
  }
}

/** The installed voices, or none. */
export function browserVoices(): SpeechSynthesisVoice[] {
  if (!hasBrowserSpeech()) return [];
  try {
    return window.speechSynthesis.getVoices() ?? [];
  } catch {
    return [];
  }
}
