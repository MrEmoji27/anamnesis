/**
 * v0.8.9 — the encryption pass's motion, checked as text.
 *
 * Node-env, reading styles.css the same way styles.layout.test.ts does. These
 * guard two things a screenshot would not catch:
 *
 *  - the sweep is the only animated layer, so reduced motion can drop it while
 *    the progress fill still moves — a user who asked for less motion should
 *    still be able to see how far along a five-minute pass is;
 *  - the fill has a transition at all, because batches land irregularly and an
 *    untweened width jump reads as a glitch rather than as progress.
 */
import { readFileSync } from 'node:fs';
import { LINE_LAG, placeConstellations } from './services/constellations';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const css = readFileSync(fileURLToPath(new URL('./styles.css', import.meta.url)), 'utf8');

function rule(selector: string): string {
  const at = css.indexOf(`${selector} {`);
  if (at < 0) return '';
  return css.slice(at, css.indexOf('}', at));
}

describe('the progress bar', () => {
  it('exists', () => {
    expect(rule('.encrypt-progress')).toBeTruthy();
    expect(rule('.encrypt-progress__fill')).toBeTruthy();
  });

  it('eases the width, because batches land irregularly', () => {
    expect(rule('.encrypt-progress__fill')).toMatch(/transition:\s*width/);
  });

  it('clips the sweep to the bar', () => {
    expect(rule('.encrypt-progress')).toMatch(/overflow:\s*hidden/);
  });

  it('keeps the fill unanimated, so it survives reduced motion', () => {
    // The fill is the truth and the sweep is the reassurance. If the fill
    // carried the animation, a reduced-motion user would lose the progress
    // itself rather than just the flourish.
    expect(rule('.encrypt-progress__fill')).not.toMatch(/animation:/);
  });
});

describe('theme tokens', () => {
  // The first cut used `var(--surface-sunken, ...)`, a variable this stylesheet
  // has never defined, so every one of the 58 themes silently fell back to a
  // fixed grey. And the sweep was white, which is invisible over a light track
  // on the light themes that most of them are.
  it('uses the same track token every other bar in this file uses', () => {
    expect(rule('.encrypt-progress')).toMatch(/background:\s*var\(--paper-lift\)/);
    expect(rule('.encrypt-badge')).toMatch(/background:\s*var\(--paper-lift\)/);
  });

  it('defines no colour against a variable this stylesheet does not have', () => {
    // Scoped to this block, not to the end of the file. The first version
    // sliced to EOF and started failing the moment an unrelated section was
    // appended below it -- a test that fails because of code it was never
    // about is worse than no test, because the next person deletes it.
    const from = css.indexOf('.encrypt-progress {');
    const block = css.slice(from, css.indexOf('@keyframes encrypt-pulse', from));
    expect(block.length).toBeGreaterThan(200);
    for (const name of (block.match(/var\(--[a-z-]+/g) ?? [])) {
      const token = name.slice(4);
      expect(css, `${token} is referenced but never defined`).toContain(`${token}:`);
    }
  });

  it('sweeps with ink, so it is visible on a light theme as well as a dark one', () => {
    const sweep = css.slice(css.indexOf('.encrypt-progress::after {'));
    expect(sweep.slice(0, sweep.indexOf('}'))).toMatch(/--ink-rgb/);
  });
});

describe('reduced motion', () => {
  it('puts the sweep behind no-preference rather than switching it off after', () => {
    // Declaring the animation unconditionally and cancelling it in a reduce
    // block leaves it running wherever the override is missed. Gating it the
    // other way round means the default is still.
    const sweep = css.indexOf('.encrypt-progress::after {');
    const gated = css.indexOf('@media (prefers-reduced-motion: no-preference)', sweep);
    const gatedRule = css.slice(gated, css.indexOf('}\n}', gated));
    expect(gatedRule).toMatch(/encrypt-sweep/);
    // The unconditional rule declares no animation of its own.
    expect(css.slice(sweep, css.indexOf('}', sweep))).not.toMatch(/animation:/);
  });

  it('gates the badge pulse the same way', () => {
    const dot = css.indexOf('.encrypt-badge__dot {');
    expect(css.slice(dot, css.indexOf('}', dot))).not.toMatch(/animation:/);
    expect(css).toMatch(/no-preference\)\s*\{\s*\.encrypt-badge__dot \{ animation: encrypt-pulse/);
  });
});

describe('keyframes', () => {
  it('defines both animations it references', () => {
    expect(css).toMatch(/@keyframes encrypt-sweep/);
    expect(css).toMatch(/@keyframes encrypt-pulse/);
  });

  it('sweeps all the way across rather than stopping short', () => {
    const at = css.indexOf('@keyframes encrypt-sweep');
    expect(css.slice(at, css.indexOf('}', css.indexOf('{', at) + 1))).toMatch(/translateX\(100%\)/);
  });
});

describe('the night sky layer', () => {
  /*
   * The one wallpaper that is real elements rather than a CSS image, and the
   * one that must not move. These guard the properties that make it that:
   * a transform sneaking in here would undo the whole point of the request.
   */
  it('is fixed and full-bleed', () => {
    const r = rule('.app-bg-stars');
    expect(r).toMatch(/position:\s*fixed/);
    expect(r).toMatch(/inset:\s*0/);
  });

  it('sits behind the app and takes no clicks', () => {
    const r = rule('.app-bg-stars');
    expect(r).toMatch(/z-index:\s*-2/);
    expect(r).toMatch(/pointer-events:\s*none/);
  });

  it('paints no sky of its own', () => {
    /*
     * It used to. A deep ground and a set of cool nebulae, added so the preset
     * would read as space on the light themes -- and what it produced was a
     * dark slab sitting under a light app, which was worse than the problem it
     * was solving. The diary's own paper is the background now and this layer
     * contributes only the figures.
     */
    const r = rule('.app-bg-stars');
    expect(r).not.toMatch(/background-image:/);
    expect(r).not.toMatch(/radial-gradient/);
  });

  it('draws the figures in the text colour, so they re-tint with the theme', () => {
    // With no sky behind them there is nothing to fix the palette, and ink is
    // the one role that is legible against the paper on every theme by
    // definition -- it is what the paper is there to carry.
    expect(rule('.app-bg-stars .cst__stars')).toMatch(/var\(--bg-line/);
    expect(rule('.app-bg-stars .cst__lines')).toMatch(/stroke:\s*var\(--bg-line/);
  });

  it('keeps the joins a hairline, and well under the stars', () => {
    /*
     * Two separate things, and only the first was ever about polygons.
     *
     * STROKE WIDTH is what made the original read as wireframe: a heavy line
     * between two points is a diagram laid over the app, whatever its opacity.
     * That stays capped.
     *
     * The RATIO is the other half. The stars have to dominate or the figure
     * reads as a shape with dots on it rather than as stars with joins drawn
     * between them -- so this compares the two rather than pinning the line to
     * an absolute number, which is what stopped the stars being brightened.
     */
    const lines = rule('.app-bg-stars .cst__lines');
    const stars = rule('.app-bg-stars .cst__stars');
    const lineAlpha = Number(/opacity:\s*([\d.]+)/.exec(lines)?.[1]);
    const starAlpha = Number(/opacity:\s*([\d.]+)/.exec(stars)?.[1]);

    expect(Number(/stroke-width:\s*([\d.]+)/.exec(lines)?.[1])).toBeLessThanOrEqual(1);
    expect(lineAlpha).toBeLessThan(starAlpha * 0.6);
  });

  it('draws the stars bright rather than tasteful', () => {
    // On a dark theme `--bg-line` is a near-white, and at half strength these
    // were grey specks -- which is what made the whole preset look wrong in
    // the dark. Faint is not the same as subtle.
    const stars = rule('.app-bg-stars .cst__stars');
    expect(Number(/opacity:\s*([\d.]+)/.exec(stars)?.[1])).toBeGreaterThanOrEqual(0.85);
  });

  it('animates opacity and nothing else', () => {
    // The sky is fixed; only the light changes. A transform here would be the
    // sliding wallpaper this replaced.
    // Every rule that styles the sky, and the two animations it runs. (This
    // used to slice from the first rule to an `@keyframes cst-turn` that never
    // existed, so it read to the end of the stylesheet and failed as soon as
    // anything later used `text-transform`.)
    const rules = [...css.matchAll(/([^{}]*\.app-bg-stars[^{}]*)\{([^{}]*)\}/g)].map(m => m[2]);
    const keyframes = ['cst-light', 'cst-draw'].map(name => {
      const at = css.indexOf(`@keyframes ${name}`);
      expect(at).toBeGreaterThan(-1);
      return css.slice(at, css.indexOf('\n}', at));
    });
    expect(rules.length).toBeGreaterThan(3);
    for (const block of [...rules, ...keyframes]) {
      expect(block).not.toMatch(/(^|[^-])transform:/);
      expect(block).not.toMatch(/translate|rotate|scale\(/);
    }
  });

  it('starts and ends both cycles dark, so the loop has no jump', () => {
    for (const name of ['cst-light', 'cst-draw']) {
      const at = css.indexOf(`@keyframes ${name}`);
      expect(at, `${name} is missing`).toBeGreaterThan(-1);
      const frames = css.slice(at, at + 320);
      expect(frames, name).toMatch(/0%\s*\{[^}]*opacity:\s*0/);
      expect(frames, name).toMatch(/100%\s*\{[^}]*opacity:\s*0/);
    }
  });

  it('draws each join from nothing rather than revealing it whole', () => {
    // The dash offset going 1 -> 0 IS the drawing. Without it the join would
    // simply fade in, which is the "appears" this rework replaced.
    const at = css.indexOf('@keyframes cst-draw');
    const frames = css.slice(at, at + 320);
    expect(frames).toMatch(/0%\s*\{\s*stroke-dashoffset:\s*1/);
    expect(frames).toMatch(/stroke-dashoffset:\s*0/);
  });

  it('waits for both its stars before drawing a join', () => {
    // A line reaching for a star that has not arrived is the one thing that
    // stops this reading as construction.
    expect(LINE_LAG).toBeGreaterThan(0);
    for (const p of placeConstellations(72)) {
      for (const l of p.lines) {
        const ends = p.stars.filter(s =>
          (s.x === l.x1 && s.y === l.y1) || (s.x === l.x2 && s.y === l.y2));
        for (const e of ends) expect(l.delay).toBeGreaterThan(e.delay);
      }
    }
  });

  it('divides by the shared motion speed like every other wallpaper', () => {
    expect(rule('.app-bg-stars .cst__stars circle')).toContain('var(--bg-motion-speed, 1)');
    expect(rule('.app-bg-stars .cst__lines line')).toContain('var(--bg-motion-speed, 1)');
  });

  it('scales the stagger by the motion speed as well as the duration', () => {
    /*
     * Found by slowing the cycle down to look at the build: every figure lit
     * at once. The delays are in seconds and the duration is divided by the
     * speed setting, so at anything other than 1x a fixed 12-second offset
     * stops being a sixth of the round -- and six figures meant to take turns
     * arrive together.
     */
    for (const sel of ['.app-bg-stars .cst__stars circle', '.app-bg-stars .cst__lines line']) {
      expect(rule(sel), sel).toMatch(/animation-delay:\s*calc\(var\(--d[^)]*\)\s*\/\s*var\(--bg-motion-speed/);
    }
  });

  it('holds the figures drawn under reduced motion rather than blanking them', () => {
    // Every element rests at opacity 0 and every join at a full dash offset,
    // so simply cancelling the animations would leave an empty wallpaper --
    // which does not honour the request, it removes the feature.
    const at = css.indexOf('@media (prefers-reduced-motion: reduce)', css.indexOf('.app-bg-stars {'));
    const block = css.slice(at, at + 320);
    expect(block).toMatch(/animation:\s*none/);
    expect(block).toMatch(/opacity:\s*1/);
    expect(block).toMatch(/stroke-dashoffset:\s*0/);
  });
});

describe('the stylesheet as a file', () => {
  it('holds no control characters, which render as stray glyphs', () => {
    // A lost backslash once turned content: "\1F4C5" into a raw U+0001 byte
    // followed by "F4C5", printed before every day link.
    const bad = [...css].map((c, i) => [c.charCodeAt(0), i] as const).filter(([code]) => code < 32 && ![9, 10, 13].includes(code));
    expect(bad).toEqual([]);
  });
});
