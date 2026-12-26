/**
 * A font family name reaches a CSS declaration by string interpolation.
 *
 * Nothing has gone wrong so far only because custom font ids were stripped to
 * alphanumerics. Task 18 puts several hundred arbitrary OS strings through the
 * same line, chosen by whoever authored each font, so the escaping has to land
 * before the system font picker does.
 */
import { describe, expect, it } from 'vitest';
import { cssFontFamily, fontIdFor } from './fontIdentity';

describe('cssFontFamily', () => {
  it('quotes an ordinary family', () => {
    expect(cssFontFamily('Cascadia Code')).toBe('"Cascadia Code"');
  });

  it('keeps the space in a multi-word family', () => {
    // Filtering too aggressively is its own bug: "CascadiaCode" matches
    // nothing installed, so the font silently falls back.
    expect(cssFontFamily('Yu Gothic UI')).toBe('"Yu Gothic UI"');
  });

  it('escapes a quote instead of letting it close the string', () => {
    expect(cssFontFamily('Ro"bot')).toBe('"Ro\\"bot"');
  });

  it('escapes a backslash', () => {
    expect(cssFontFamily('Back\\slash')).toBe('"Back\\\\slash"');
  });

  it('cannot carry a declaration break through', () => {
    // The failure that actually matters: a name that ends the declaration and
    // starts another one. Every inner quote comes back escaped, so nothing
    // closes the string early.
    const hostile = 'X"; background: url(http://example.invalid); font-family: "Y';
    expect(cssFontFamily(hostile)).toBe(
      '"X\\"; background: url(http://example.invalid); font-family: \\"Y"',
    );
  });

  it('strips control characters and newlines', () => {
    expect(cssFontFamily('Ar\nial ')).toBe('"Arial"');
    expect(cssFontFamily('A\u0000B')).toBe('"AB"');
    expect(cssFontFamily('A\u007fB')).toBe('"AB"');
  });

  it('falls back rather than emitting an empty family', () => {
    // An empty quoted family is invalid and drops the declaration, which would
    // leave the editor on whatever it inherited with no clue why.
    expect(cssFontFamily('')).toBe('inherit');
    expect(cssFontFamily('   ')).toBe('inherit');
    expect(cssFontFamily('\n\t')).toBe('inherit');
  });

  it('survives being handed something that is not a string', () => {
    expect(cssFontFamily(undefined as unknown as string)).toBe('inherit');
    expect(cssFontFamily(null as unknown as string)).toBe('inherit');
  });
});

/**
 * Ids come from the bytes, not the file name.
 *
 * The old id was `custom-font-${name.replace(/[^a-zA-Z0-9-_]/g, '')}`. A font
 * named entirely in a non-Latin script sanitizes to the empty string, so its id
 * was a bare `custom-font-`, and fontStorage.put is a put: importing a second
 * such font silently replaced the first.
 */
describe('fontIdFor', () => {
  const bytes = (s: string) => new TextEncoder().encode(s).buffer as ArrayBuffer;

  it('gives the same font the same id', async () => {
    expect(await fontIdFor(bytes('abc'))).toBe(await fontIdFor(bytes('abc')));
  });

  it('gives different fonts different ids', async () => {
    expect(await fontIdFor(bytes('abc'))).not.toBe(await fontIdFor(bytes('abd')));
  });

  it('does not depend on a file name at all', async () => {
    expect(await fontIdFor(bytes('font-one'))).toMatch(/^custom-font-[0-9a-f]{16}$/);
  });

  it('gives two differently named non-Latin fonts different ids', async () => {
    // The exact collision that used to lose a font. Both names sanitize to
    // nothing under the old rule; the bytes differ, so the ids must differ.
    const a = await fontIdFor(bytes('one'));
    const b = await fontIdFor(bytes('two'));
    expect(a).not.toBe(b);
  });

  it('produces an id that is safe to interpolate as a family', async () => {
    // The id becomes the FontFace family name, so it goes through the same
    // declaration as everything else.
    const id = await fontIdFor(bytes('abc'));
    expect(cssFontFamily(id)).toBe('"' + id + '"');
  });
});
