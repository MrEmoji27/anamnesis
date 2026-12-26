// @vitest-environment jsdom
/**
 * A custom theme is a base plus three colours. Only the tokens that depend on
 * those three are derived; the rest are inherited from the base block, which is
 * what keeps this to fourteen rules instead of twenty-six guesses.
 */
import { describe, expect, it } from 'vitest';
import {
  applyCustomTokens, contrastReport, deriveTheme, diaryAccentAllowed, newCustomTheme, rebaseCustomTheme,
} from './customTheme';

const LIGHT = { base: 'parchment' as const, paper: '#e8e3d7', ink: '#27251f', accent: '#3e7d6a' };
const DARK = { base: 'nord' as const, paper: '#2e3440', ink: '#eceff4', accent: '#88c0d0' };

describe('deriveTheme', () => {
  it('publishes the three colours it was given', () => {
    const t = deriveTheme(LIGHT);
    expect(t['--paper']).toBe('#e8e3d7');
    expect(t['--ink']).toBe('#27251f');
    expect(t['--accent']).toBe('#3e7d6a');
  });

  it('gives every colour an rgb triple, because rgba() needs one', () => {
    // Transparency, the scrim and the background roles all build rgba() from
    // these. A missing triple makes the whole declaration invalid.
    const t = deriveTheme(LIGHT);
    expect(t['--ink-rgb']).toBe('39, 37, 31');
    expect(t['--paper-rgb']).toBe('232, 227, 215');
    for (const key of ['--paper-lift-rgb', '--paper-bright-rgb', '--paper-sidebar-rgb', '--card-bg-rgb']) {
      expect(t[key], key).toMatch(/^\d+, \d+, \d+$/);
    }
  });

  it('derives muted and faint ink the way the app already does', () => {
    const t = deriveTheme(LIGHT);
    expect(t['--ink-muted']).toBe('color-mix(in srgb, #27251f 84%, #e8e3d7)');
    expect(t['--ink-faint']).toBe('color-mix(in srgb, #27251f 62%, #e8e3d7)');
  });

  it('lifts surfaces toward ink and brightens away from it', () => {
    // Stated as "toward ink" rather than "lighter" so one rule works both
    // ways: a dark theme lifts, a light one deepens, with no branch.
    const light = deriveTheme(LIGHT);
    const dark = deriveTheme(DARK);
    const lum = (rgb: string) => {
      const [r, g, b] = rgb.split(',').map(n => Number(n.trim()));
      return 0.299 * r + 0.587 * g + 0.114 * b;
    };
    // Light base: ink is dark, so lift goes darker and bright goes lighter.
    expect(lum(light['--paper-lift-rgb'])).toBeLessThan(lum(light['--paper-rgb']));
    expect(lum(light['--paper-bright-rgb'])).toBeGreaterThan(lum(light['--paper-rgb']));
    // Dark base: ink is light, so it is the other way round.
    expect(lum(dark['--paper-lift-rgb'])).toBeGreaterThan(lum(dark['--paper-rgb']));
    expect(lum(dark['--paper-bright-rgb'])).toBeLessThan(lum(dark['--paper-rgb']));
  });

  it('uses the 0.8.1 accent-soft mix', () => {
    const t = deriveTheme(LIGHT);
    expect(t['--accent-soft']).toMatch(/^color-mix\(in srgb, #3e7d6a 35%, /);
  });

  it('never emits a token the app would drop as invalid', () => {
    for (const input of [LIGHT, DARK]) {
      for (const [k, v] of Object.entries(deriveTheme(input))) {
        expect(v, k).toBeTruthy();
        expect(v, k).not.toContain('NaN');
        expect(v, k).not.toContain('undefined');
      }
    }
  });

  it('falls back rather than emitting nothing for an unusable colour', () => {
    // A stored theme can carry a colour a later version cannot parse.
    const t = deriveTheme({ ...LIGHT, ink: 'not-a-colour' });
    expect(t['--ink-rgb']).toMatch(/^\d+, \d+, \d+$/);
  });

  it('leaves inherited tokens alone', () => {
    // danger, waveform and the record icon come from the base block. Deriving
    // them would be inventing twelve colours nobody asked for.
    const t = deriveTheme(LIGHT);
    for (const key of ['--danger', '--danger-bg', '--waveform-bg', '--record-icon', '--accent-note']) {
      expect(t[key], key).toBeUndefined();
    }
  });
});

describe('contrastReport', () => {
  it('reports each ink against the paper', () => {
    const r = contrastReport('#27251f', '#e8e3d7');
    expect(r.ink).toBeGreaterThan(10);
    expect(r.muted).toBeLessThan(r.ink);
    expect(r.faint).toBeLessThan(r.muted);
  });

  it('marks readable and unreadable against the audit bars', () => {
    expect(contrastReport('#000000', '#ffffff').inkOk).toBe(true);
    // Ink that has vanished into the paper.
    const bad = contrastReport('#e8e3d7', '#e8e3d7');
    expect(bad.ink).toBeCloseTo(1, 1);
    expect(bad.inkOk).toBe(false);
  });

  it('survives colours it cannot parse', () => {
    const r = contrastReport('nonsense', '#ffffff');
    expect(Number.isFinite(r.ink)).toBe(true);
  });
});

describe('newCustomTheme', () => {
  it('gives every theme a distinct id', () => {
    const a = newCustomTheme('One', LIGHT);
    const b = newCustomTheme('One', LIGHT);
    expect(a.id).not.toBe(b.id);
    expect(a.id).toMatch(/^custom-/);
  });

  it('falls back to a name rather than saving a blank one', () => {
    expect(newCustomTheme('   ', LIGHT).name).toBeTruthy();
  });
});

describe('applyCustomTokens', () => {
  it('writes the derived tokens and remembers which it wrote', () => {
    const root = document.createElement('html');
    const theme = newCustomTheme('Mine', LIGHT);
    applyCustomTokens(root, theme);
    expect(root.style.getPropertyValue('--paper')).toBe('#e8e3d7');
    expect(root.dataset.customTokens).toContain('--paper');
    expect(root.dataset.customTheme).toBe(theme.id);
  });

  it('clears everything it wrote when switching away', () => {
    // An inline property outlives a theme change. Without this, switching from
    // a custom theme to a built-in leaves the old palette bleeding through.
    const root = document.createElement('html');
    applyCustomTokens(root, newCustomTheme('Mine', LIGHT));
    applyCustomTokens(root, null);
    expect(root.style.getPropertyValue('--paper')).toBe('');
    expect(root.style.getPropertyValue('--ink-muted')).toBe('');
    expect(root.dataset.customTokens).toBeUndefined();
  });

  it('replaces cleanly when switching between two custom themes', () => {
    const root = document.createElement('html');
    applyCustomTokens(root, newCustomTheme('One', LIGHT));
    applyCustomTokens(root, newCustomTheme('Two', DARK));
    expect(root.style.getPropertyValue('--paper')).toBe('#2e3440');
  });
});

describe('diaryAccentAllowed', () => {
  it('lets the diary colour drive the accent on a built-in theme', () => {
    const root = document.createElement('html');
    expect(diaryAccentAllowed(root)).toBe(true);
  });

  it('keeps the diary colour out of the way of a custom theme', () => {
    // Otherwise the editor's accent field does nothing: a theme saved as
    // orange renders in the diary's green.
    const root = document.createElement('html');
    applyCustomTokens(root, newCustomTheme('Mine', LIGHT));
    expect(diaryAccentAllowed(root)).toBe(false);
  });

  it('hands control back once the custom theme is cleared', () => {
    const root = document.createElement('html');
    applyCustomTokens(root, newCustomTheme('Mine', LIGHT));
    applyCustomTokens(root, null);
    delete root.dataset.customTheme;
    expect(diaryAccentAllowed(root)).toBe(true);
  });
});

describe('rebaseCustomTheme', () => {
  // The palettes of two real built-ins, so the test breaks if either moves.
  const PARCHMENT = { bg: '#e8e3d7', ink: '#27251f', accent: '#3e7d6a' };
  const NORD = { id: 'nord' as const, colors: { bg: '#2e3440', ink: '#eceff4', accent: '#88c0d0' } };

  it('points the draft at the new base', () => {
    expect(rebaseCustomTheme(LIGHT, PARCHMENT, NORD).base).toBe('nord');
  });

  it('keeps every colour you picked', () => {
    // The whole point: switching base mid-edit must not throw away work.
    const mine = { ...LIGHT, paper: '#101010', ink: '#f0f0f0', accent: '#ff8800' };
    const out = rebaseCustomTheme(mine, PARCHMENT, NORD);
    expect(out.paper).toBe('#101010');
    expect(out.ink).toBe('#f0f0f0');
    expect(out.accent).toBe('#ff8800');
  });

  it('lets a colour you never touched follow the new base', () => {
    // Otherwise picking a starting point for a fresh theme would do nothing
    // visible, and "based on" would stop meaning anything in the editor.
    const out = rebaseCustomTheme(LIGHT, PARCHMENT, NORD);
    expect(out.paper).toBe('#2e3440');
    expect(out.ink).toBe('#eceff4');
    expect(out.accent).toBe('#88c0d0');
  });

  it('moves only the untouched ones when some were picked', () => {
    const out = rebaseCustomTheme({ ...LIGHT, accent: '#ff8800' }, PARCHMENT, NORD);
    expect(out.paper).toBe('#2e3440');
    expect(out.ink).toBe('#eceff4');
    expect(out.accent).toBe('#ff8800');
  });

  it('reads a colour rewritten in another notation as untouched', () => {
    // The colour input normalises to lowercase six-digit hex, but a stored
    // theme may hold whatever it was saved with.
    const out = rebaseCustomTheme({ ...LIGHT, paper: '#E8E3D7' }, PARCHMENT, NORD);
    expect(out.paper).toBe('#2e3440');
  });

  it('treats a colour it cannot parse as one you chose', () => {
    const out = rebaseCustomTheme({ ...LIGHT, ink: 'not a colour' }, PARCHMENT, NORD);
    expect(out.ink).toBe('not a colour');
  });

  it('keeps all three when the old base is not a theme any more', () => {
    // Hostile storage. With nothing to compare against nothing can be shown to
    // be untouched, and the switch still has to go through.
    const orphan = { ...LIGHT, paper: '#101010', ink: '#f0f0f0', accent: '#ff8800' };
    const out = rebaseCustomTheme(orphan, null, NORD);
    expect(out.base).toBe('nord');
    expect(out.paper).toBe('#101010');
    expect(out.ink).toBe('#f0f0f0');
    expect(out.accent).toBe('#ff8800');
  });

  it('keeps all three on a saved theme, base value or not', () => {
    // A saved theme has no untouched colours: one left matching its base was
    // settled when it was saved, and moving it is the loss of work this whole
    // rule exists to prevent.
    const saved = { ...LIGHT, paper: PARCHMENT.bg, ink: '#ff0000', accent: '#00ff00' };
    const out = rebaseCustomTheme(saved, PARCHMENT, NORD, true);
    expect(out.base).toBe('nord');
    expect(out.paper).toBe(PARCHMENT.bg);
    expect(out.ink).toBe('#ff0000');
    expect(out.accent).toBe('#00ff00');
  });
});
