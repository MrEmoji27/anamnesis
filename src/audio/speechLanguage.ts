/**
 * The recognition language from Settings, as each engine wants to hear it.
 * `auto` and `hi-en` are ours. No engine knows them.
 */

/** For the system's own voices and its speech recognition: always a real locale. */
export function systemLocale(speechLang: string | undefined, machine: string | undefined): string {
  // en-IN writes Hinglish in English letters. hi-IN writes it in Devanagari.
  if (speechLang === 'hi-en') return 'en-IN';
  if (!speechLang || speechLang === 'auto') return machine || 'en-US';
  return speechLang;
}

const WHISPER_NAMES: Record<string, string> = {
  en: 'english', es: 'spanish', fr: 'french', de: 'german', it: 'italian', pt: 'portuguese',
  ja: 'japanese', ko: 'korean', zh: 'chinese', ar: 'arabic', hi: 'hindi', ru: 'russian',
  nl: 'dutch', sv: 'swedish', tr: 'turkish',
};

/** For Whisper: a name it knows, or null for "listen and find out". */
export function whisperName(speechLang: string | undefined): string | null {
  // On mixed Hindi and English, finding out gives English letters.
  if (!speechLang || speechLang === 'auto' || speechLang === 'hi-en') return null;
  return WHISPER_NAMES[speechLang.split('-')[0].toLowerCase()] ?? null;
}

/** Which model to run. An English-only one hears every language as English, so a
 *  recording said to be in another language goes to `multilingual` instead.
 *  Nothing said means English here: that is what picking such a model says. */
export function modelFor(
  picked: { id: string; englishOnly?: boolean }, language: string | null, multilingual: string,
): string {
  if (!picked.englishOnly || !language) return picked.id;
  return ['en', 'english'].includes(language.toLowerCase()) ? picked.id : multilingual;
}

/** End a sentence the way its own script does. */
export function endSentence(text: string): string {
  const t = text.trimEnd();
  if (!t || /[.!?…。！？।॥؟۔]["'”’»)]*$/u.test(t)) return t;
  const last = t[t.length - 1];
  if (/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u.test(last)) return `${t}。`;
  if (/\p{Script=Devanagari}/u.test(last)) return `${t}।`;
  // Thai ends a sentence with a space, so it gets nothing.
  return /\p{Script=Thai}/u.test(last) ? t : `${t}.`;
}
