/**
 * Structural invariants for the layout rules that a small window depends on.
 *
 * Node-env: it reads styles.css as text, the same trick themePalette.test.ts
 * uses. These are cheap guards against a regression nobody would notice on a
 * large monitor — which is exactly how the sidebar overflow reached a tester in
 * the first place.
 */
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const css = readFileSync(fileURLToPath(new URL('./styles.css', import.meta.url)), 'utf8');

/** Grab a rule body by exact selector text. */
function rule(selector: string): string {
  const at = css.indexOf(`${selector} {`);
  if (at < 0) return '';
  return css.slice(at, css.indexOf('}', at));
}

/** The same, but the *last* declaration of that selector — the fluid block is
 *  appended at the end of the file precisely so it wins on order, and a
 *  selector like `.sidebar` is also declared inside the mobile breakpoint. */
function lastRule(selector: string): string {
  const at = css.lastIndexOf(`${selector} {`);
  if (at < 0) return '';
  return css.slice(at, css.indexOf('}', at));
}

describe('scrollbars', () => {
  it('paints no scrollbar chrome anywhere', () => {
    const bars = rule('::-webkit-scrollbar');
    expect(bars).toContain('width: 0');
    expect(bars).toContain('height: 0');
    expect(css).toMatch(/\*\s*\{[^}]*scrollbar-width:\s*none/);
  });

  it('does not re-introduce a thin bar on the body', () => {
    expect(rule('body')).not.toContain('scrollbar-width: thin');
  });
});

describe('sidebar fits a short window', () => {
  // The bug: .day-button is `aspect-ratio: 1`, so six rows of calendar were as
  // tall as the sidebar was *wide* — nothing about that shrinks when the window
  // is short, and the whole column overflowed.
  it('drops the calendar cells out of aspect-ratio and sizes them by height', () => {
    const day = lastRule('  .sidebar .day-button');
    expect(day).toContain('aspect-ratio: auto');
    expect(day).toMatch(/height:\s*clamp\([^)]*vh/);
  });

  it('scales the column itself from the shared scale', () => {
    const sidebar = lastRule('  .sidebar');
    expect(sidebar).toContain('var(--sp-5)');
    expect(sidebar).toContain('var(--sp-gap)');
  });

  it('keeps overflow as a last resort rather than clipping content', () => {
    // Fitting is the goal, but a 300px-tall window must still reach Settings.
    expect(rule('.sidebar')).toContain('overflow-y: auto');
  });

  it('never lets a panel be squeezed instead of scrolling the column', () => {
    // .history-panel is overflow: hidden, so a flex squeeze does not scroll it,
    // it loses the content. Adding one row to the sidebar in 0.8.5 -- the
    // reminder bell -- clipped it at four viewports. The column scrolls; its
    // children keep their height.
    expect(rule('.sidebar > *')).toMatch(/flex-shrink:\s*0/);
  });
});

describe('the fluid scale', () => {
  // The point of the scale is that chrome shrinks *together*. A token that
  // stopped being fluid would quietly reintroduce the fixed-pixel problem for
  // everything using it.
  const TOKENS = ['--sp-1', '--sp-2', '--sp-3', '--sp-4', '--sp-5', '--sp-gap',
                  '--ctl-sm', '--ctl-h', '--ctl-lg',
                  '--text-xs', '--text-sm', '--text-md', '--text-lg', '--text-xl'];

  /** The declaration text for one token, e.g. "clamp(4px, 0.9vh, 8px)". */
  const valueOf = (token: string): string => {
    const at = css.indexOf(`${token}: `);
    if (at < 0) return '';
    return css.slice(at + token.length + 2, css.indexOf(';', at));
  };

  it('declares every token as a viewport-relative clamp', () => {
    for (const token of TOKENS) {
      const value = valueOf(token);
      expect(value, `${token} is not declared`).not.toBe('');
      expect(value, `${token} should be a clamp()`).toContain('clamp(');
      expect(value, `${token} should scale with the viewport`).toContain('vh');
    }
  });

  it('keeps the sidebar on the scale rather than on ad-hoc clamps', () => {
    // Every clamp that stays behind is a value nobody will remember to tune.
    const sidebar = css.slice(css.indexOf('  .sidebar {', css.indexOf('FLUID SIZING')));
    const block = sidebar.slice(0, sidebar.indexOf('/* Short viewport'));
    // Only height-axis values are the scale's business — a vw clamp is the
    // layout reacting to width and belongs at its call site. Two vh clamps are
    // allowed to remain: the weekday strip and the calendar cell, both tuned
    // against a real measurement rather than picked off a scale.
    const vhClamps = (block.match(/clamp\([^)]*vh[^)]*\)/g) ?? []).length;
    expect(vhClamps).toBeLessThanOrEqual(2);
  });
});

describe('viewport units', () => {
  it('has no bare vh in inline component styles either', () => {
    // styles.css is not the only place heights are set: three modals size
    // themselves with inline `calc(100vh - 40px)`, which the CSS sweep missed.
    const componentDir = fileURLToPath(new URL('./components/', import.meta.url));
    const offenders: string[] = [];
    for (const file of readdirSync(componentDir).filter(f => f.endsWith('.tsx'))) {
      const src = readFileSync(`${componentDir}${file}`, 'utf8');
      if (/\d+vh/.test(src)) offenders.push(file);
    }
    expect(offenders).toEqual([]);
  });

  it('uses dvh for whole-viewport caps', () => {
    // vh is wrong wherever a browser toolbar can collapse; dvh is identical in
    // the desktop WebView, so there is no reason to keep the old unit. This
    // only looks at *whole-viewport* values — the vh inside a clamp() is an
    // element scaling with the window, which is the point of the fluid pass.
    const bare = css.match(/:\s*(calc\()?\s*\d+vh/g) ?? [];
    expect(bare).toEqual([]);
  });
});

describe('the reader survives a word with no spaces in it', () => {
  // Reported against 0.8.4: a long unbroken run of characters painted straight
  // out of the sheet and off the window, with no scrollbar to reach it and the
  // text backdrop stopping where the box stopped. The editor has handled this
  // since it was written; the reader never inherited it.
  it('lets prose break inside a word', () => {
    expect(rule('.reader-prose')).toMatch(/overflow-wrap:\s*anywhere/);
  });

  it('uses anywhere rather than break-word', () => {
    // Not interchangeable here. break-word breaks the painting but leaves
    // min-content alone, so in the two-page spread the grid column stretches to
    // fit the word instead: measured at 882px against a correct 594px, while
    // every overflow reading still said zero. anywhere constrains min-content,
    // which is the half that holds the book layout together.
    expect(rule('.reader-prose')).not.toMatch(/overflow-wrap:\s*break-word/);
  });

  it('holds the two-page spread to its own column', () => {
    expect(rule('.reader-spread__book')).toContain('grid-template-columns: 1fr 1fr');
    expect(rule('.reader-spread__page')).toMatch(/min-width:\s*0/);
  });
});

describe('the shell never frosts its own backdrop', () => {
  // 0.8.4 frosted only the sidebar, so the wallpaper was a wash on the left and
  // razor sharp in the middle and the calendar looked like the thing at fault.
  // 0.8.5 frosted the panes as well to make it consistent, and consistent it
  // was: the window stopped being see-through at all, which is the entire point
  // of turning the surfaces down. Resolved the other way instead.
  function ownRule(selector: string): string {
    const at = css.indexOf(`
${selector} {`);
    return at < 0 ? '' : css.slice(at, css.indexOf('}', at));
  }
  const frosts = (selector: string) =>
    /backdrop-filter:\s*blur\(var\(--glass-blur\)\)/.test(ownRule(selector));

  it.each(['.sidebar', '.editor-pane', '.audio-pane'])('leaves the wallpaper alone behind %s', selector => {
    expect(frosts(selector)).toBe(false);
  });

  it('still frosts the chrome that sits over the page', () => {
    // A popover covers the wallpaper for a moment by design, so blurring what
    // is under it hides nothing anyone chose to see. Asserted against the file
    // rather than one rule: .settings-modal is declared in three places and the
    // blur lives in the last of them.
    expect(css).toMatch(/\.slash-menu,[\s\S]{0,200}backdrop-filter:\s*blur\(var\(--glass-blur\)\)/);
  });

  it('still refuses to frost twice on nested chrome', () => {
    expect(rule('html[data-glassy] .formatting-toolbar')).toContain('backdrop-filter: none');
  });
});

describe('the readability pad only paints where there are words', () => {
  // Reported against the 0.8.5 build as "that ugly colored rectangle box".
  // The first fix matched TipTap's .is-empty, which is on the editor's active
  // empty block only -- so a blank line further up carried no class, an empty
  // heading is not a p, and the reader has none of those classes at all. Three
  // of four empty blocks kept their bar, and every one did when read back.
  const scrimSkips = css.slice(css.indexOf('[data-scrim="on"] .tt-content > :empty'));

  it('matches on what a block contains, not on an editor class', () => {
    expect(scrimSkips).toContain('[data-scrim="on"] .tt-content > :empty');
    expect(scrimSkips.slice(0, 200)).toContain(':has(> br:only-child)');
  });

  it('does not go back to matching a class', () => {
    // .is-empty exists only inside the editor, and only on the active block.
    expect(css).not.toContain('.tt-content > p.is-empty');
  });

  it('still pads the blocks that do carry text', () => {
    const rule = css.slice(css.indexOf('[data-scrim="on"] .tt-content > p,'));
    expect(rule.slice(0, 400)).toContain('background: rgba(var(--paper-rgb), var(--scrim-editor, 0))');
  });
});

describe('the settings tabs fill their strip', () => {
  // v0.8.9 - the tabs sat at their natural widths from the left, leaving the
  // rest of the row empty after "About". Measured in a browser afterwards:
  // dead space 0 at ten tabs, and an eleventh stays on
  // one row instead of wrapping, because restoring flex-shrink lets them all
  // give way a little rather than one dropping off the end.
  it('lets every tab share the row', () => {
    expect(lastRule('.settings-tab')).toContain('flex: 1 1 auto');
  });

  it('keeps the narrow layout scrollable rather than growing', () => {
    // Below 961px the strip scrolls sideways, and a tab that grows cannot
    // scroll. The growth belongs to the wide breakpoint only.
    expect(rule('.settings-tabs')).toContain('overflow-x: auto');
  });
});

describe('the calendar sits against the window edge', () => {
  // v0.8.8 - asked for directly. The sidebar keeps its gutter for everything
  // else; the calendar cancels it out. The pull has to be the sidebar's own
  // padding, not a repeated number, or the two drift apart the first time the
  // padding is tuned and the gap comes back on one breakpoint only.
  it('pulls back exactly the sidebar padding, by name', () => {
    expect(rule('.sidebar .month-panel')).toContain('calc(-1 * var(--sidebar-pad-x))');
  });

  it('declares that padding as the variable it pulls back', () => {
    // Both breakpoints: the base rule and the fluid one above 960px.
    expect(rule('.sidebar')).toContain('--sidebar-pad-x');
    expect(rule('.sidebar')).toContain('padding: 22px var(--sidebar-pad-x)');
    expect(lastRule('  .sidebar')).toContain('--sidebar-pad-x: clamp(');
    expect(lastRule('  .sidebar')).toContain('padding: var(--sp-5) var(--sidebar-pad-x)');
  });

  it('drops the border that would sit against the window frame', () => {
    expect(rule('.sidebar .month-panel')).toContain('border-left: 0');
  });
});

describe('wallpaper motion is visible', () => {
  // v0.8.8 - the presets shipped animating at 1.8 px/s. Nothing was broken:
  // the attribute was set, the keyframes existed, reduced motion was honoured.
  // They were simply too slow to see, and no test could have caught that
  // because none of them was about speed.
  const animBlock = css.slice(css.indexOf('ANIMATED WALLPAPERS'));

  it('pairs no long duration with alternate', () => {
    /*
     * The shape that caused this: a slow ease-in-out alternate spends most of
     * its cycle near a turning point at zero velocity, so it is not merely
     * slow, it is stopped for seconds at a time.
     *
     * v0.8.9 made this a rule about that pairing rather than a flat cap on the
     * number, because `spin` runs at 90s and is fine. A constant-rate rotation
     * has no turning point: at 4 degrees a second the layer's edge is moving
     * about 49 px/s, faster than any flowing preset, and it never pauses. The
     * cap was never really about seconds -- it was about velocity reaching
     * zero, which only happens when a motion reverses.
     *
     * So: a block that alternates is still capped hard. A block that does not
     * has to earn it by being linear, and the test checks that rather than
     * taking the duration's word for it.
     */
    const blocks = [...animBlock.matchAll(/data-bg-anim="(\w+)"\s*\]?\s*body::before\s*\{([^}]*)\}/g)];
    expect(blocks.length).toBeGreaterThan(0);

    // The shared block sets alternate for everything; a motion opts out.
    expect(animBlock).toContain('animation-direction: alternate');

    for (const [, name, body] of blocks) {
      const seconds = Number(/--bg-anim-dur:\s*(\d+)s/.exec(body)?.[1] ?? 0);
      if (!seconds) continue;                       // flow derives its own
      const optsOut = /animation-direction:\s*normal/.test(body);
      if (seconds > 30) {
        expect(optsOut, `${name} runs ${seconds}s, so it must not reverse`).toBe(true);
        expect(
          /animation-timing-function:\s*linear/.test(body),
          `${name} runs ${seconds}s, so it must be linear -- eased means it crawls at the ends`,
        ).toBe(true);
      }
    }
  });

  it('overscans anything that rotates, or the paper sweeps in at the corners', () => {
    // A rectangle rotated 45 degrees needs its half-diagonal covered: about
    // 41% past the shorter side. The drift presets sit at -30%, which is right
    // for a translation of 12% and wrong for a rotation.
    for (const name of ['spin', 'vortex']) {
      const at = animBlock.indexOf(`data-bg-anim="${name}"`);
      expect(at, `${name} has no block`).toBeGreaterThan(-1);
      const inset = Number(/inset:\s*-(\d+)%/.exec(animBlock.slice(at - 200, at + 400))?.[1] ?? 0);
      expect(inset, `${name} overscans only ${inset}%`).toBeGreaterThanOrEqual(42);
    }
  });

  it('does not overscan the tunnel, which only ever grows', () => {
    const at = animBlock.indexOf('data-bg-anim="tunnel"');
    const body = animBlock.slice(at, animBlock.indexOf('}', at));
    expect(body).toMatch(/inset:\s*0/);
  });

  it('ends the tunnel on the ratio its rings were built at', () => {
    // The seam. Rings at first*ratio^n are self-similar under scale(ratio) and
    // under nothing else, so this var is the one number that makes the loop
    // invisible -- and it comes from the preset, not from here.
    // A whole at-rule, not to the first '}' -- that lands inside `from`.
    const at = animBlock.indexOf('@keyframes bg-tunnel');
    const frames = animBlock.slice(at, at + 300);
    expect(frames).toContain('var(--bg-tunnel-to');
    expect(frames).toContain('scale(1)');
  });

  it('divides every duration by the speed setting', () => {
    expect(animBlock).toContain('var(--bg-motion-speed, 1)');
  });

  it('lets a flowing pattern set its own duration', () => {
    // A flat duration here is what shipped in the first 0.8.8 build: three
    // tile sizes sharing 20s meant three different speeds, the smallest of
    // them slower than the bug the retune was fixing. The duration comes from
    // the preset now, derived from its tile.
    const flow = animBlock.slice(animBlock.indexOf('data-bg-anim="flow"'));
    expect(flow.slice(0, flow.indexOf('}'))).not.toContain('--bg-anim-dur:');
  });

  it('travels far enough to read as motion rather than a wobble', () => {
    // Amplitude, not rate, is what made the first retune still look static:
    // an oscillation inside a narrow band reads as a twitch however fast it
    // runs, and these gradients have no edges to track.
    const drift = css.slice(css.indexOf('@keyframes bg-drift'));
    const percents = [...drift.slice(0, 300).matchAll(/translate3d\((-?[\d.]+)%/g)]
      .map(m => Math.abs(Number(m[1])));
    expect(percents.length).toBeGreaterThan(0);
    expect(Math.max(...percents)).toBeGreaterThanOrEqual(10);
  });

  it('gives breathe a translation, not only a scale', () => {
    // A pure scale about the centre is motionless at the centre of the
    // screen, which is where the reader is. Scaling harder does not fix that.
    // A window wide enough to survive a comment inside the block. The claim
    // is that breathe translates at all, not that it does so within N chars.
    const from = css.indexOf('@keyframes bg-breathe');
    expect(css.slice(from, from + 600)).toContain('translate3d');
  });

  it('still stops dead for reduced motion', () => {
    expect(animBlock).toContain('prefers-reduced-motion');
    const reduced = animBlock.slice(animBlock.indexOf('prefers-reduced-motion'));
    expect(reduced).toContain('animation: none');
  });
});

describe('the display font role', () => {
  // v0.8.8 - the interface font is set once, on body, and everything else was
  // supposed to inherit it. Fifteen rules hardcoded Georgia and beat that
  // inheritance, which is why setting the app font did nothing to the date
  // above an entry. Fifteen copies of a value is what an undeclared role
  // looks like; this is the guard that stops a sixteenth.
  const fontLines = css
    .split('\n')
    .map((line, i) => ({ line, n: i + 1 }))
    .filter(({ line }) => /font-family\s*:/i.test(line));

  it('names a variable wherever it names Georgia', () => {
    const hardcoded = fontLines
      .filter(({ line }) => /Georgia/i.test(line))
      .filter(({ line }) => !/var\(--(display|editor)-font-family|var\(--screensaver-font/.test(line))
      // The two variable *declarations* are where the Georgia stack is
      // allowed to be written out in full — they are the fallback itself.
      .filter(({ line }) => !/^\s*--(editor|display)-font-family\s*:/.test(line));
    expect(hardcoded.map(o => `${o.n}: ${o.line.trim()}`)).toEqual([]);
  });

  it('sets the entry date heading from the display role', () => {
    // The reported bug, pinned to the exact selector.
    expect(rule('.entry-header h2')).toContain('var(--display-font-family');
  });

  it('sets the entry title from the editor role, not the display one', () => {
    // The title sits directly above the editor body and is part of the
    // writing surface. It matched only because Georgia happens to be the
    // editor default — a coincidence that breaks the moment someone changes
    // their writing font.
    const title = rule('.title-input');
    expect(title).toContain('var(--editor-font-family');
    expect(title).not.toContain('--display-font-family');
  });
});
