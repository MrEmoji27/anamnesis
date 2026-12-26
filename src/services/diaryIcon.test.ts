/**
 * The initials on a diary badge. Node-env; the image downscale needs a canvas
 * and is covered by the runtime checks instead.
 *
 * Worth its own tests because the previous one-liner
 * (`name.split(' ').map(w => w[0])`) was correct only for the default name and
 * quietly wrong for everything else.
 */
import { describe, expect, it } from 'vitest';
import { diaryInitials } from './diaryIcon';

describe('diaryInitials', () => {
  it('takes the first letter of the first two words', () => {
    expect(diaryInitials('My Diary')).toBe('MD');
    expect(diaryInitials('travel notes')).toBe('TN');
    // A third word is one letter too many for a small square.
    expect(diaryInitials('Work Life Balance')).toBe('WL');
  });

  it('gives a single word a single letter', () => {
    expect(diaryInitials('Journal')).toBe('J');
    expect(diaryInitials('journal')).toBe('J');
  });

  it('survives messy spacing and punctuation', () => {
    // The old version returned "Mundefined" here: split(' ') produced an empty
    // string between the spaces and [0] of that is undefined.
    expect(diaryInitials('My   Diary')).toBe('MD');
    expect(diaryInitials('  Travel  Notes  ')).toBe('TN');
    expect(diaryInitials('Work/Life')).toBe('WL');
    expect(diaryInitials('work_log')).toBe('WL');
  });

  it('keeps a leading emoji whole', () => {
    // Slicing a surrogate pair renders a broken glyph, so the grapheme is kept.
    expect(diaryInitials('📔 Dream journal')).toBe('📔');
    expect(diaryInitials('🌙')).toBe('🌙');
  });

  it('handles letters outside ASCII', () => {
    expect(diaryInitials('Über Notes')).toBe('ÜN');
    expect(diaryInitials('日記')).toBe('日');
  });

  it('falls back when there is nothing to show', () => {
    expect(diaryInitials('')).toBe('An');
    expect(diaryInitials('   ')).toBe('An');
    expect(diaryInitials(undefined)).toBe('An');
    expect(diaryInitials(null)).toBe('An');
  });
});
