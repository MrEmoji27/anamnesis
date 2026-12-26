/** Cutting text into pieces a voice can speak, and sound into pieces it can hear. */

/** Split text into speakable chunks so audio starts flowing quickly. */
export function splitIntoChunks(text: string): string[] {
  const normalized = text.replace(/\s+/g, ' ').trim();
  if (!normalized) return [];
  const sentences = normalized.match(/[^.!?…。！？।؟]+[.!?…。！？।؟]*\s*/g) ?? [normalized];
  const chunks: string[] = [];
  let current = '';

  // The first chunk is deliberately short: it gates time-to-first-audio.
  const limit = () => (chunks.length === 0 ? 130 : 300);

  const pushCurrent = () => {
    if (current.trim()) chunks.push(current.trim());
    current = '';
  };

  for (const sentence of sentences) {
    if (sentence.length > 400) {
      // Pathological run-on sentence: break it at clause boundaries.
      pushCurrent();
      let piece = '';
      const flushPiece = () => { if (piece.trim()) chunks.push(piece.trim()); piece = ''; };
      for (const part of sentence.split(/(?<=[,;:—])\s*/)) {
        if (piece && (piece + part).length > limit()) flushPiece();
        piece += part;
      }
      current = piece; // tail keeps accumulating with the following sentences
      continue;
    }
    if (current && (current + sentence).length > limit()) pushCurrent();
    current += sentence;
  }
  pushCurrent();

  // A single long sentence can bypass the normal sentence-group limit. Split
  // its first clause/word boundary so time-to-first-audio stays short too.
  if (chunks[0]?.length > 130) {
    const first = chunks[0];
    const boundary = Math.max(
      first.lastIndexOf(' ', 130),
      first.lastIndexOf(',', 130),
      first.lastIndexOf(';', 130),
      first.lastIndexOf(':', 130),
    );
    const cut = boundary > 40 ? boundary + 1 : 130;
    const head = first.slice(0, cut).trim();
    const tail = first.slice(cut).trim();
    if (head && tail) chunks.splice(0, 1, head, tail);
  }
  return chunks.filter(chunk => /[\p{L}\p{N}]/u.test(chunk));
}

/** Cut any piece longer than a model accepts, at a space where there is one. */
export function capChunks(chunks: string[], limit: number): string[] {
  const out: string[] = [];
  for (const chunk of chunks) {
    let rest = chunk;
    while (rest.length > limit) {
      const space = rest.lastIndexOf(' ', limit);
      const cut = space > limit / 2 ? space : limit;
      out.push(rest.slice(0, cut).trim());
      rest = rest.slice(cut).trim();
    }
    if (rest) out.push(rest);
  }
  return out;
}

/** How loud a stretch of sound is, from 0 to 1. */
export function loudness(audio: Float32Array, from = 0, to = audio.length): number {
  let sum = 0;
  for (let i = from; i < to; i++) sum += audio[i] * audio[i];
  return to > from ? Math.sqrt(sum / (to - from)) : 0;
}

export type Stretch = { start: number; end: number };

/**
 * Cut a recording into stretches of at most `maxSeconds`, at the quietest
 * moment near the end of each, so a word is not cut in half.
 */
export function splitAtQuiet(audio: Float32Array, rate: number, maxSeconds = 28): Stretch[] {
  const longest = maxSeconds * rate;
  const window = Math.round(rate / 5);
  const out: Stretch[] = [];
  let start = 0;
  while (audio.length - start > longest) {
    let cut = start + longest;
    let quietest = Infinity;
    for (let at = start + Math.round(longest * 0.6); at + window <= start + longest; at += window >> 1) {
      const level = loudness(audio, at, at + window);
      if (level < quietest) { quietest = level; cut = at + (window >> 1); }
    }
    out.push({ start, end: cut });
    start = cut;
  }
  if (start < audio.length) out.push({ start, end: audio.length });
  return out;
}
