import { describe, expect, it } from 'vitest';
import { READER_MODES, readerMode } from './modes';

describe('reader mode registry', () => {
  it('ships the three modes', () => {
    expect(READER_MODES.map(m => m.id)).toEqual(['page', 'scroll', 'spread']);
  });

  it('gives every mode a label and a hint', () => {
    // Both are user-facing, so an empty one would render as a blank row in the
    // chooser rather than failing loudly.
    for (const m of READER_MODES) {
      expect(m.label.trim(), m.id).not.toBe('');
      expect(m.hint.trim(), m.id).not.toBe('');
      expect(m.hint, m.id).not.toContain('\u2014');
    }
  });

  it('declares a navigation kind the shell knows', () => {
    for (const m of READER_MODES) {
      expect(['entry', 'page', 'continuous'], m.id).toContain(m.navigation);
    }
  });

  it('falls back to the page mode for an unknown id', () => {
    // A stored setting can name a mode a later version removed. Falling back
    // beats rendering nothing.
    expect(readerMode('no-such-mode').id).toBe('page');
    expect(readerMode('').id).toBe('page');
  });

  it('looks up a real mode by id', () => {
    expect(readerMode('scroll').id).toBe('scroll');
    expect(readerMode('spread').id).toBe('spread');
  });
});
