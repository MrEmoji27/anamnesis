import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseColor, type Rgb } from '../audio/themeColors';
import { onAccent, readableAccent } from './accentInk';
import { contrastRatio } from './customTheme';

const c = (hex: string) => parseColor(hex) as Rgb;
const css = readFileSync('src/styles.css', 'utf8');

/** Every theme block's own ink, paper and accent, read out of the stylesheet. */
const themes = [...css.matchAll(/\[data-theme="([\w-]+)"\][^{]*\{([^}]*)\}/g)]
  .map(([, id, body]) => {
    const token = (name: string) => body.match(new RegExp(`--${name}:\\s*(#[0-9a-f]{6})`, 'i'))?.[1];
    return { id, ink: token('ink'), paper: token('paper'), lift: token('paper-lift'), bright: token('paper-bright'), accent: token('accent') };
  })
  .filter(t => t.ink && t.paper && t.lift && t.bright && t.accent) as Record<'id' | 'ink' | 'paper' | 'lift' | 'bright' | 'accent', string>[];

/** Diary colours are free choice, so try the awkward ones too. */
const colours = ['#ffffff', '#000000', '#ffff00', '#0000ff', '#777777', '#3e7d6a', '#ff8800'];

describe('readableAccent', () => {
  it('leaves an accent alone when it already reads', () => {
    expect(readableAccent(c('#00452f'), c('#27251f'), [c('#ffffff')])).toEqual(c('#00452f'));
  });

  it('reads on every theme that has an ink dark or light enough to help', () => {
    expect(themes.length).toBeGreaterThan(40);
    const faint = themes.filter(t => {
      const surfaces = [c(t.paper), c(t.lift), c(t.bright)];
      const best = Math.min(...surfaces.map(s => contrastRatio(c(t.ink), s)));
      const got = readableAccent(c(t.accent), c(t.ink), surfaces);
      return surfaces.some(s => contrastRatio(got, s) < Math.min(4.5, best));
    });
    expect(faint.map(t => t.id)).toEqual([]);
  });

  it('copes with any diary colour', () => {
    for (const colour of colours) {
      const got = readableAccent(c(colour), c('#27251f'), [c('#e8e3d7'), c('#f4f0e6')]);
      expect(contrastRatio(got, c('#e8e3d7')), colour).toBeGreaterThanOrEqual(4.5);
    }
  });
});

describe('onAccent', () => {
  it('always reads, whatever the accent', () => {
    for (const colour of [...colours, ...themes.map(t => t.accent)]) {
      expect(contrastRatio(c(onAccent(c(colour))), c(colour)), colour).toBeGreaterThanOrEqual(4.5);
    }
  });
});
