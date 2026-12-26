/**
 * The accent, made fit to read.
 *
 * An accent is picked to look good as a dot, a border or a filled button. As
 * letters on paper it can fall short, and a diary may have any colour at all as
 * its accent. So there are three: --accent for shapes, --accent-ink for words
 * in the accent colour, and --on-accent for words on top of it.
 */
import { contrastRatio } from './customTheme';
import { parseColor, type Rgb } from '../audio/themeColors';

/** WCAG AA for body text. */
const READABLE = 4.5;

const WHITE: Rgb = { r: 255, g: 255, b: 255 };
const mix = (a: Rgb, b: Rgb, share: number): Rgb => ({
  r: a.r + (b.r - a.r) * share,
  g: a.g + (b.g - a.g) * share,
  b: a.b + (b.b - a.b) * share,
});
const css = ({ r, g, b }: Rgb) => `rgb(${Math.round(r)}, ${Math.round(g)}, ${Math.round(b)})`;

/** The accent with as little ink stirred in as it takes to be read on every surface. */
export function readableAccent(accent: Rgb, ink: Rgb, surfaces: Rgb[]): Rgb {
  // Chips and tabs sit on a paper tinted with the accent itself.
  const under = surfaces.flatMap(s => [s, mix(s, accent, 0.16)]);
  for (let share = 0; share < 1; share += 0.05) {
    const tried = mix(accent, ink, share);
    if (under.every(s => contrastRatio(tried, s) >= READABLE)) return tried;
  }
  return ink;
}

/** White or black on the accent. One of the two always reads. */
export function onAccent(accent: Rgb): string {
  return contrastRatio(WHITE, accent) >= READABLE ? '#ffffff' : '#000000';
}

/** Writes both for whatever theme and accent the root carries right now. */
export function applyAccentInk(root: HTMLElement): void {
  const style = getComputedStyle(root);
  const read = (name: string) => parseColor(style.getPropertyValue(name).trim());
  const accent = read('--accent');
  const ink = read('--ink');
  const surfaces = ['--paper', '--paper-lift', '--paper-bright'].map(read).filter((c): c is Rgb => c !== null);
  if (!accent || !ink || surfaces.length === 0) {
    root.style.removeProperty('--accent-ink');
    root.style.removeProperty('--on-accent');
    return;
  }
  root.style.setProperty('--accent-ink', css(readableAccent(accent, ink, surfaces)));
  root.style.setProperty('--on-accent', onAccent(accent));
}
