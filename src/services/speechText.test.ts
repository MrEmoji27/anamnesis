import { describe, expect, it } from 'vitest';
import { capChunks, loudness, splitAtQuiet, splitIntoChunks } from './speechText';

describe('splitIntoChunks', () => {
  it('keeps every word, in order', () => {
    const text = 'It rained. '.repeat(80).trim();
    expect(splitIntoChunks(text).join(' ')).toBe(text);
  });

  it('starts with a short piece, because that is the wait before any sound', () => {
    const chunks = splitIntoChunks('We walked along the river until it got dark. '.repeat(20));
    expect(chunks[0].length).toBeLessThanOrEqual(130);
    expect(chunks.length).toBeGreaterThan(2);
  });

  it('ends a sentence at a danda and at an Arabic question mark', () => {
    const hindi = splitIntoChunks('आज बारिश हुई और मैं घर पर ही रहा। '.repeat(12));
    expect(hindi.length).toBeGreaterThan(1);
    expect(hindi.every(c => c.endsWith('।'))).toBe(true);
    const arabic = splitIntoChunks('هل توقف المطر في الساعة الرابعة؟ '.repeat(12));
    expect(arabic.every(c => c.endsWith('؟'))).toBe(true);
  });

  it('says nothing for nothing', () => {
    expect(splitIntoChunks('  \n ')).toEqual([]);
    expect(splitIntoChunks('... !!')).toEqual([]);
  });
});

describe('capChunks', () => {
  it('cuts at a space and loses nothing', () => {
    const long = 'word '.repeat(200).trim();
    const out = capChunks([long], 120);
    expect(out.every(c => c.length <= 120)).toBe(true);
    expect(out.join(' ')).toBe(long);
  });

  it('cuts text that has no spaces', () => {
    const out = capChunks(['雨'.repeat(250)], 120);
    expect(out.map(c => c.length)).toEqual([120, 120, 10]);
  });

  it('leaves short pieces alone', () => {
    expect(capChunks(['One.', 'Two.'], 300)).toEqual(['One.', 'Two.']);
  });
});

describe('splitAtQuiet', () => {
  const rate = 100;
  const noise = (seconds: number) => Float32Array.from({ length: seconds * rate }, (_, i) => (i % 2 ? 0.5 : -0.5));

  it('leaves a short recording whole', () => {
    expect(splitAtQuiet(noise(10), rate)).toEqual([{ start: 0, end: 1000 }]);
  });

  it('covers the whole recording with no gap and no overlap', () => {
    const audio = noise(95);
    const parts = splitAtQuiet(audio, rate);
    expect(parts[0].start).toBe(0);
    expect(parts.at(-1)!.end).toBe(audio.length);
    for (let i = 1; i < parts.length; i++) expect(parts[i].start).toBe(parts[i - 1].end);
    for (const p of parts) expect(p.end - p.start).toBeLessThanOrEqual(28 * rate);
  });

  it('cuts in the pause, not in the middle of a word', () => {
    const audio = noise(40);
    audio.fill(0, 22 * rate, 23 * rate);
    const [first] = splitAtQuiet(audio, rate);
    expect(first.end).toBeGreaterThanOrEqual(22 * rate);
    expect(first.end).toBeLessThanOrEqual(23 * rate);
    expect(loudness(audio, first.end - 5, first.end + 5)).toBe(0);
  });
});
