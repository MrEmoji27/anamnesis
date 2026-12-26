/**
 * v0.8.0 — structural invariants over the theme palette in styles.css.
 *
 * Deliberately node-env (no jsdom) so it runs anywhere: it reads the stylesheet
 * as text. A new theme added without its RGB triples must fail here rather than
 * silently rendering wrong — rgba() with a missing triple is an invalid value,
 * so the surface would fall back to unset instead of to the theme color.
 *
 * The runtime half (applySurface writing the vars) lives in surfaceAlpha.test.ts.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

describe('styles.css theme palette', () => {
  const css = readFileSync(
    fileURLToPath(new URL('../styles.css', import.meta.url)),
    'utf8',
  );

  const blocks = [
    ...css.matchAll(/(:root,\n\[data-theme="[^"]+"\]|\[data-theme="[^"]+"\])\s*\{([^}]*)\}/g),
  ].map(([, selector, body]) => ({ selector: selector.trim(), body }));

  const REQUIRED = [
    'ink-rgb',
    'paper-rgb',
    'paper-lift-rgb',
    'paper-bright-rgb',
    'paper-sidebar-rgb',
    'paper-sidebar-a',
    'card-bg-rgb',
    'card-bg-a',
  ];

  it('finds every theme block', () => {
    // Guards the regex itself: if the theme blocks are ever reformatted so the
    // matcher stops finding them, the checks below would vacuously pass.
    expect(blocks.length).toBeGreaterThanOrEqual(47);
  });

  it.each(REQUIRED)('every theme declares --%s', (name) => {
    const missing = blocks
      .filter(b => !new RegExp(`--${name}:`).test(b.body))
      .map(b => b.selector);
    expect(missing).toEqual([]);
  });

  it('each RGB triple matches the hex it was derived from', () => {
    const hexToTriple = (hex: string) => {
      const n = parseInt(hex, 16);
      return [(n >> 16) & 255, (n >> 8) & 255, n & 255].join(', ');
    };

    const mismatches: string[] = [];
    for (const { selector, body } of blocks) {
      for (const v of ['ink', 'paper', 'paper-lift', 'paper-bright']) {
        const hex = new RegExp(`--${v}:\\s*#([0-9a-fA-F]{6})`).exec(body);
        const tri = new RegExp(`--${v}-rgb:\\s*(\\d+,\\s*\\d+,\\s*\\d+)`).exec(body);
        if (!hex || !tri) continue;
        if (hexToTriple(hex[1]) !== tri[1].replace(/\s+/g, ' ')) {
          mismatches.push(`${selector} --${v}: #${hex[1]} vs ${tri[1]}`);
        }
      }
    }
    expect(mismatches).toEqual([]);
  });

  it('derives the surface colors from the triples, not the hex literals', () => {
    // The derived block must come after the theme blocks (equal specificity,
    // later wins) or the themes' opaque literals would take precedence.
    const derived = css.indexOf('--surface-editor:');
    const lastTheme = css.lastIndexOf('[data-theme="');
    expect(derived).toBeGreaterThan(-1);
    expect(derived).toBeGreaterThan(lastTheme);

    for (const v of ['paper-sidebar', 'card-bg', 'paper-lift', 'paper-bright']) {
      expect(css).toMatch(new RegExp(`--${v}:\\s*rgba\\(var\\(--${v}-rgb\\)`));
    }
  });

  it('keeps --paper opaque (it is the base layer and feeds HTML export)', () => {
    const derivedBlock = css.slice(css.indexOf('--surface-editor:'));
    expect(derivedBlock).not.toMatch(/^\s*--paper:\s/m);
  });
});
