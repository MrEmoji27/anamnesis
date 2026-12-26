/**
 * Which language is being spoken.
 *
 * transformers.js 3 does not detect it: give Whisper no language and it assumes
 * English, so a French note comes back as English-sounding nonsense. The model
 * itself knows. Show it the start-of-transcript token and its next guess is a
 * language token, so the best scoring one of those is the answer.
 */

/** Best scoring language in one step of decoder output, as a code like `fr`. */
export function pickLanguage(
  scores: ArrayLike<number>,
  langToId: Record<string, number>,
): string | null {
  let best: string | null = null;
  let bestScore = -Infinity;
  for (const [token, id] of Object.entries(langToId)) {
    const score = scores[id];
    if (score === undefined || !(score > bestScore)) continue;
    bestScore = score;
    best = token.replace(/^<\|/, '').replace(/\|>$/, '');
  }
  return best;
}

export type WhisperOptions = { language?: string; task?: string };

/**
 * The language and task to pass for a model.
 *
 * An English-only model takes neither, and throws if it is given either.
 */
export function whisperOptions(
  multilingual: boolean,
  language: string | null,
  task: string,
): WhisperOptions {
  if (!multilingual) return {};
  return language ? { language, task } : { task };
}
