/**
 * The scrim has to add zero layout shift.
 *
 * Padding a paragraph without compensating would reflow every entry the moment
 * transparency is switched on, which reads as the app breaking rather than as a
 * readability feature. The negative inline margin is the whole trick, so it is
 * the thing worth pinning down.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const css = readFileSync(fileURLToPath(new URL('./styles.css', import.meta.url)), 'utf8');

const MARKER = '/* v0.8.1 - readability scrim */';
const block = () => {
  const at = css.indexOf(MARKER);
  expect(at, 'scrim block missing').toBeGreaterThan(-1);
  const end = css.indexOf('/* v0.8.1 - end scrim */', at);
  expect(end, 'scrim block not terminated').toBeGreaterThan(at);
  return css.slice(at, end);
};

describe('scrim styles', () => {
  it('only applies when a scrim is actually needed', () => {
    // Every rule sits behind data-scrim so a solid surface pays nothing and
    // paints nothing.
    const rules = block().split('\n').filter(l => l.trim().endsWith('{') || l.trim().endsWith(','));
    const selectors = rules.filter(l => l.includes('.') && !l.trim().startsWith('/*'));
    expect(selectors.length).toBeGreaterThan(0);
    for (const sel of selectors) {
      expect(sel, sel.trim()).toContain('[data-scrim="on"]');
    }
  });

  it('cancels its horizontal padding, so nothing reflows sideways', () => {
    const m = block().match(/padding:\s*([\d.]+)em\s+([\d.]+)em/);
    expect(m, 'scrim padding not found').toBeTruthy();
    const inline = m![2];
    expect(block()).toContain(`margin-inline: -${inline}em`);
  });

  it('keeps the vertical rhythm when it swallows the paragraph margin', () => {
    // The pads meet instead of sitting as separate bars, which means the
    // 0.55em margin between blocks moves into the padding. Half above and half
    // below leaves the gap between lines of text exactly as it was, so turning
    // transparency on still reflows nothing.
    const block_ = block();
    const pad = Number(block_.match(/padding:\s*([\d.]+)em/)![1]);
    expect(block_).toMatch(/\.tt-content > \* \+ \* \{ margin-top: 0; \}/);
    expect(pad * 2).toBeCloseTo(0.55, 3);
  });

  it('paints paper, not an arbitrary colour', () => {
    // Paper is what restores the theme's own ink-on-paper contrast. Any other
    // colour would be a guess about what the wallpaper looks like.
    expect(block()).toContain('var(--paper-rgb)');
  });

  it('rounds the pad so it does not read as a grey box', () => {
    expect(block()).toMatch(/border-radius/);
  });

  it('uses all three surface tokens', () => {
    for (const token of ['--scrim-editor', '--scrim-sidebar', '--scrim-panel']) {
      expect(block(), token).toContain(token);
    }
  });

  it('defaults every token to zero at the use site', () => {
    // If applySurface has not run yet, an unset token must resolve to no
    // scrim rather than to an invalid value that drops the declaration.
    const uses = block().match(/var\(--scrim-[a-z]+[^)]*\)/g) || [];
    expect(uses.length).toBeGreaterThan(0);
    for (const use of uses) expect(use, use).toContain(', 0)');
  });
});
