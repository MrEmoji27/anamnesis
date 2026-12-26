/**
 * Theme x transparency audit.
 *
 *   npm run test:themes            # against a running preview/dev server
 *   npm run test:themes -- --url http://127.0.0.1:5173
 *
 * Every theme is checked in every transparency look, because the two interact:
 * a surface colour that is fine at 100% can become unreadable at 45%, and a
 * theme missing an RGB triple renders as nothing at all rather than as the
 * wrong colour (rgba() with an undefined variable is an invalid value).
 *
 * What is checked, per theme and per look:
 *   - every surface still paints something (an invalid rgba() would not);
 *   - text keeps enough contrast against the surface it sits on, composited
 *     over the opaque paper beneath it;
 *   - the visualiser's loudest band stays distinct from the panel behind it.
 *
 * What it does NOT cover: a custom image wallpaper. Contrast here is measured
 * against --paper, the opaque base, which is exact when no wallpaper is set and
 * a good approximation for the built-in presets, since those are gradients
 * mixed from the theme's own ink and accent. A photograph can be any colour at
 * all, and a bright one behind a dark theme at low alpha will beat any static
 * check. That case is what the auto-scrim (src/services/scrim.ts) is
 * for; the Dim slider is the manual answer in the meantime.
 */
import { chromium } from '@playwright/test';

const args = process.argv.slice(2);
const urlArg = args.indexOf('--url');
const URL_UNDER_TEST = urlArg >= 0 ? args[urlArg + 1] : 'http://127.0.0.1:4173/';

/** WCAG AA for body text. Below this is reported; well below is a failure. */
const CONTRAST_WARN = 4.5;
const CONTRAST_FAIL = 3.0;

const LOOKS = [
  { name: 'solid', alphaEditor: 1, alphaSidebar: 1, alphaPanel: 1 },
  { name: 'frosted', alphaEditor: 0.88, alphaSidebar: 0.78, alphaPanel: 0.78 },
  { name: 'glass', alphaEditor: 0.66, alphaSidebar: 0.45, alphaPanel: 0.45 },
  // v0.8.1 - the floor itself. MIN_SURFACE_ALPHA is the most see-through the
  // app lets anyone go, so it is the worst case the scrim has to survive.
  // Without this look, lowering the floor would prove nothing: the three looks
  // above all sit well inside it and would stay green either way.
  { name: 'floor', floor: true },
];

const audit = ({ looks, warn, fail }) => {
  const parse = (v) => {
    const s = (v || '').trim();
    let m = s.match(/rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)(?:[\s,/]+([\d.]+))?/i);
    if (m) return { r: +m[1], g: +m[2], b: +m[3], a: m[4] === undefined ? 1 : +m[4] };
    m = s.match(/color\(\s*srgb\s+([\d.]+)\s+([\d.]+)\s+([\d.]+)(?:\s*\/\s*([\d.]+))?/i);
    if (m) return { r: Math.round(+m[1] * 255), g: Math.round(+m[2] * 255), b: Math.round(+m[3] * 255), a: m[4] === undefined ? 1 : +m[4] };
    m = s.match(/^#([0-9a-f]{6})$/i);
    if (m) return { r: parseInt(m[1].slice(0, 2), 16), g: parseInt(m[1].slice(2, 4), 16), b: parseInt(m[1].slice(4, 6), 16), a: 1 };
    return null;
  };
  const over = (fg, bg) => ({
    r: fg.r * fg.a + bg.r * (1 - fg.a),
    g: fg.g * fg.a + bg.g * (1 - fg.a),
    b: fg.b * fg.a + bg.b * (1 - fg.a),
    a: 1,
  });
  const rel = ({ r, g, b }) => {
    const f = (c) => { const s = c / 255; return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4); };
    return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
  };
  const contrast = (a, b) => {
    const [x, y] = [rel(a), rel(b)].sort((p, q) => q - p);
    return (x + 0.05) / (y + 0.05);
  };
  const lum = ({ r, g, b }) => 0.299 * r + 0.587 * g + 0.114 * b;

  /**
   * The surface actually under an element, composited from its own background
   * up through its translucent ancestors.
   *
   * Reading one element's backgroundColor was wrong in both directions. It
   * missed a panel painting a second sheet of paper on top of one that was
   * already there, which is how the calendar ended up at roughly 0.64 against
   * the editor's 0.38 with nothing here complaining. And it now reports a
   * nested panel that correctly paints nothing as a fully transparent surface,
   * when the sidebar beneath it is providing the surface.
   */
  const surfaceUnder = (el, stopAt) => {
    let acc = null;
    let cur = el;
    while (cur && cur !== stopAt && cur !== document.body) {
      const bg = parse(getComputedStyle(cur).backgroundColor);
      if (bg && bg.a > 0) acc = acc ? over(acc, bg) : bg;
      cur = cur.parentElement;
    }
    return acc;
  };

  const root = document.documentElement;
  const problems = [];
  const rootStyle = () => getComputedStyle(root);

  /**
   * Resolve a custom property to an actual colour.
   *
   * getPropertyValue hands back the authored token stream, so a variable
   * defined as color-mix(...) comes out as the literal text "color-mix(...)"
   * and never parses. The audit used to drop what it could not parse, which
   * meant the moment --ink-faint became a color-mix it stopped being checked
   * at all and the run turned green for the wrong reason. Painting it onto a
   * probe element makes the browser do the resolution.
   */
  const probe = document.createElement('span');
  probe.style.cssText = 'position:absolute;left:-9999px;width:0;height:0';
  root.appendChild(probe);
  const resolveVar = (name) => {
    probe.style.color = '';
    probe.style.color = `var(${name})`;
    const resolved = getComputedStyle(probe).color;
    return parse(resolved);
  };

  for (let look of looks) {
    if (look.floor) {
      // Resolved here rather than written into the LOOKS table, so the audit
      // always tests the floor the app actually ships instead of a copy that
      // can drift away from it.
      if (typeof window.__minSurfaceAlpha !== 'number') {
        problems.push(`${look.name}: MIN_SURFACE_ALPHA was not exposed, the floor went unchecked`);
        continue;
      }
      const a = window.__minSurfaceAlpha / 100;
      look = { ...look, alphaEditor: a, alphaSidebar: a, alphaPanel: a };
    }
    root.style.setProperty('--alpha-editor', String(look.alphaEditor));
    root.style.setProperty('--alpha-sidebar', String(look.alphaSidebar));
    root.style.setProperty('--alpha-panel', String(look.alphaPanel));
    if (look.name === 'solid') delete root.dataset.glassy;
    else root.dataset.glassy = 'true';
    // Force a style flush before reading.
    void root.offsetHeight;

    const rs = rootStyle();
    const paper = resolveVar('--paper');
    const ink = resolveVar('--ink');
    if (!paper || !ink) { problems.push(`${look.name}: --paper or --ink is unreadable`); continue; }

    // Text colours in order of how much the app leans on them. --ink-muted and
    // --ink-faint carry most of the secondary text (hints, labels, dates,
    // placeholders): 136 rules in styles.css use them, and being dimmer they
    // are where contrast actually runs out. Checking only --ink flattered the
    // result.
    const inks = [
      ['ink', ink],
      ['ink-muted', resolveVar('--ink-muted')],
      ['ink-faint', resolveVar('--ink-faint')],
    ];
    // An unreadable ink is a hole in the audit, not something to quietly skip.
    for (const [name, colour] of inks) {
      if (!colour) problems.push(`${look.name}: --${name} did not resolve to a colour`);
    }

    const surfaces = [
      ['sidebar', '.sidebar'],
      ['editor', '.editor-pane'],
      ['panel', '.month-panel'],
      ['search', '.search-panel'],
      ['modal', '.settings-modal'],
    ];
    for (const [label, sel] of surfaces) {
      const el = document.querySelector(sel);
      // A missing element is a hole in the audit, not a pass. Skipping quietly
      // is how a check ends up reporting success having measured nothing.
      if (!el) { problems.push(`${look.name}/${label}: element ${sel} not present to measure`); continue; }
      const bg = surfaceUnder(el, document.querySelector('.shell'));
      if (!bg) { problems.push(`${look.name}/${label}: background did not resolve`); continue; }
      if (bg.a === 0) { problems.push(`${look.name}/${label}: fully transparent surface`); continue; }
      const composited = over(bg, paper);
      for (const [inkName, inkColor] of inks) {
        if (!inkColor) continue; // already reported above
        const ratio = contrast(inkColor, composited);
        // Faint text is decorative by design, so it is held to the large-text
        // bar rather than the body-text one.
        const bar = inkName === 'ink-faint' ? 3.0 : warn;
        const hardBar = inkName === 'ink-faint' ? 2.0 : fail;
        if (ratio < hardBar) problems.push(`${look.name}/${label}/${inkName}: ${ratio.toFixed(2)}:1`);
        else if (ratio < bar) problems.push(`WARN ${look.name}/${label}/${inkName}: ${ratio.toFixed(2)}:1`);
      }
    }

    // v0.8.6 - the selected day, which is not an ink on a surface but a marker
    // with a background and a text colour of its own.
    //
    // It went invisible once: --ink and --paper-bright both carry the surface
    // alpha, and the readability scrim repainted the cell as well, so at 40%
    // panel transparency the only thing saying which day you are on was a 40%
    // digit on a 6% background. The surfaces loop above cannot see that, because
    // this is not one of the surfaces and its text is not one of the inks.
    {
      // Scoped to the sidebar's calendar. An unscoped query takes whichever
      // matching cell is first in the document, and the month panel's grid can
      // be mounted with different styling -- which made this check report a
      // different number on consecutive runs.
      const el = document.querySelector('.sidebar .day-button[data-selected="true"]');
      if (!el) {
        problems.push(`${look.name}/selected-day: no selected day present to measure`);
      } else {
        const cs = getComputedStyle(el);
        const fg = parse(cs.color);
        const bg = parse(cs.backgroundColor);
        if (!fg || !bg) {
          problems.push(`${look.name}/selected-day: colours did not resolve`);
        } else if (bg.a < 1 || fg.a < 1) {
          // Opacity is the failure, not merely a low ratio: a translucent
          // marker disappears over a wallpaper no contrast sum can predict.
          problems.push(`${look.name}/selected-day: not opaque (text ${fg.a}, background ${bg.a})`);
        } else {
          const ratio = contrast(fg, bg);
          if (ratio < fail) problems.push(`${look.name}/selected-day: ${ratio.toFixed(2)}:1`);
          else if (ratio < warn) problems.push(`WARN ${look.name}/selected-day: ${ratio.toFixed(2)}:1`);
        }
      }
    }

    // v0.8.1 - the hole this file documents at the top.
    //
    // Contrast was only ever measured against --paper, so a photograph could
    // put any colour behind text and nothing here would notice. The scrim makes
    // that measurable without sampling an image: it paints paper behind text,
    // so the worst a wallpaper can do is its two luminance extremes.
    if (window.__scrimAlpha && window.__scrimTargetFor) {
      // Two wallpaper cases, because they are genuinely different problems.
      //
      // 'unknown' is a photograph the user supplied: it can be any colour, so
      // it is measured against solid black and solid white.
      //
      // 'preset' is one of the built-ins, every one of which is a gradient
      // mixed from the theme's own ink and accent over paper. Its luminance
      // cannot get further from paper than ink does, so ink itself is the worst
      // case rather than pure black or white.
      // A preset never paints solid ink. Every one is a color-mix over paper,
      // and the heaviest any of them goes is 46% (depths). Modelling them as
      // solid ink made the preset case look harder than the photograph case,
      // which is backwards. 50% is that ceiling, rounded up.
      const ink255 = over({ r: ink.r, g: ink.g, b: ink.b, a: 0.5 }, paper);
      const cases = [
        { kind: 'unknown', walls: [{ r: 0, g: 0, b: 0, a: 1 }, { r: 255, g: 255, b: 255, a: 1 }] },
        { kind: 'preset', walls: [ink255] },
      ];
      for (const { kind, walls } of cases) {
      const target = window.__scrimTargetFor(root.dataset.theme, kind);
      const surfaces = [
        ['editor', '.editor-pane'],
        ['sidebar', '.sidebar'],
        ['panel', '.month-panel'],
      ];
      for (const [label, sel] of surfaces) {
        const el = document.querySelector(sel);
        if (!el) { problems.push(`${look.name}/${label}: element ${sel} not present to measure`); continue; }
        const surfaceBg = surfaceUnder(el, document.querySelector('.shell'));
        if (!surfaceBg) { problems.push(`${look.name}/${label}: background did not resolve`); continue; }
        // The surface's own computed alpha, not the look's setting. Every theme
        // also bakes an alpha into --card-bg, so the two multiply and the
        // rendered value is the only one that tells the truth about how much
        // wallpaper actually gets through.
        const s = window.__scrimAlpha(surfaceBg.a, target);

        for (const wall of walls) {
          // Bottom up: wallpaper, then the paper-coloured scrim at alpha s,
          // then the translucent surface itself.
          const scrimmed = over({ ...paper, a: s }, wall);
          const composited = over(surfaceBg, scrimmed);
          for (const [inkName, inkColor] of inks) {
            if (!inkColor) continue;
            const ratio = contrast(inkColor, composited);
            const bar = inkName === 'ink-faint' ? 3.0 : warn;
            const hardBar = inkName === 'ink-faint' ? 2.0 : fail;
            const where = `${look.name}/${label}/${inkName}/${kind}${wall.r}`;
            if (ratio < hardBar) problems.push(`${where}: ${ratio.toFixed(2)}:1`);
            else if (ratio < bar) problems.push(`WARN ${where}: ${ratio.toFixed(2)}:1`);
          }
        }
      }
      }
    } else {
      problems.push(`${look.name}/wallpaper: scrim maths was not exposed, wallpaper contrast unchecked`);
    }

    // The real ramp from the shipped module, not a copy of its maths here: a
    // duplicate would keep agreeing with itself after the original changed.
    if (window.__themeRamp) {
      const ramp = window.__themeRamp();
      const high = parse(ramp.high);
      if (!high) problems.push(`${look.name}/visualizer: ramp returned an unreadable colour`);
      else if (Math.abs(lum(high) - lum(paper)) < 60) {
        problems.push(`${look.name}/visualizer: loudest band only ${Math.round(Math.abs(lum(high) - lum(paper)))} from the panel`);
      }
    } else {
      problems.push(`${look.name}/visualizer: themeRamp was not exposed, ramp unchecked`);
    }
  }

  // Leave the page as we found it.
  probe.remove();
  for (const v of ['--alpha-editor', '--alpha-sidebar', '--alpha-panel']) root.style.removeProperty(v);
  delete root.dataset.glassy;
  return problems;
};

const browser = await chromium.launch();
const page = await browser.newPage();
await page.addInitScript(() => localStorage.setItem('anamnesis.hasBooted', '1'));
await page.setViewportSize({ width: 1440, height: 900 });
await page.goto(URL_UNDER_TEST, { waitUntil: 'domcontentloaded' });
await page.waitForSelector('.shell', { timeout: 20000 });

// Transitions off for the duration of the audit.
//
// getComputedStyle during a transition returns the interpolated value, so a
// measurement taken while a 110ms background fade is still running reads a
// half-mixed colour. The selected-day check below reported 8, 4 and 0 failures
// on three consecutive runs of identical code before this went in. An audit
// that answers differently each time is worse than no audit: it teaches you to
// rerun until it agrees with you.
await page.addStyleTag({
  content: '*, *::before, *::after { transition: none !important; animation: none !important; }',
});
await page.waitForTimeout(1500);

// Pull the real ramp function into the page so the audit measures the shipped
// implementation. Only possible against a dev server; against a production
// bundle the module specifier will not resolve and the audit says so rather
// than pretending it checked.
await page.evaluate(async () => {
  try {
    const mod = await import('/src/audio/themeColors.ts');
    window.__themeRamp = mod.themeRamp;
  } catch { /* reported per look as unchecked */ }
  try {
    // The shipped scrim maths, not a copy of it here. This audit forces the
    // alpha variables straight onto <html>, which bypasses applySurface, so
    // reading --scrim-* would report whatever the app last wrote rather than
    // the look under test. Calling the real function with the rendered surface
    // alpha is the only way this measures what ships.
    const scrim = await import('/src/services/scrim.ts');
    window.__scrimAlpha = scrim.scrimAlpha;
    window.__scrimTargetFor = scrim.scrimTargetFor;
    window.__scrimPresetTarget = scrim.SCRIM_TARGET_PRESET;
  } catch { /* reported per look as unchecked */ }
  try {
    const settings = await import('/src/services/settingsService.ts');
    window.__minSurfaceAlpha = settings.MIN_SURFACE_ALPHA;
  } catch { /* reported per look as unchecked */ }
  try {
    const ct = await import('/src/services/customTheme.ts');
    window.__deriveTheme = ct.deriveTheme;
  } catch { /* reported below as unchecked */ }
});

// Settings stays open for the run so the modal is a real element to measure.
await page.click('.settings-trigger').catch(() => {});
await page.waitForSelector('.settings-modal', { timeout: 5000 }).catch(() => {});
await page.waitForTimeout(400);

// Theme ids come from the app itself, so a new theme is covered automatically.
const themes = await page.evaluate(async () => {
  const mod = await import('/src/services/themeService.ts').catch(() => null);
  if (mod?.THEMES) return mod.THEMES.map((t) => ({ id: t.id, label: t.label, dark: t.dark }));
  return null;
});

let list = themes;
if (!list) {
  // Production bundle: read them off the theme picker instead.
  await page.click('.settings-trigger');
  await page.waitForSelector('.settings-modal');
  await page.waitForTimeout(500);
  list = await page.$$eval('.theme-card', (cards) =>
    cards.map((c) => ({ id: null, label: c.textContent.trim(), dark: null })),
  );
}

// v0.8.3 - one synthetic custom theme.
//
// The audit iterates the built-in THEMES array, so it can never see a palette
// somebody makes at runtime. The derivation rules are a different matter: this
// entry runs a deliberately marginal palette through the real deriveTheme, so a
// change to how --ink-faint or --card-bg is produced fails the gate even though
// no user theme exists to test.
const SYNTHETIC = {
  id: null,
  label: 'Derived (synthetic)',
  dark: false,
  derived: { base: 'parchment', paper: '#e9e4d8', ink: '#3a352c', accent: '#7a6a4f' },
};
list = [...list, SYNTHETIC];

let failures = 0;
let warnings = 0;
for (const theme of list) {
  if (theme.derived) {
    const applied = await page.evaluate((d) => {
      if (typeof window.__deriveTheme !== 'function') return false;
      const root = document.documentElement;
      // Same mechanism the app uses: data-theme stays on the base so inherited
      // tokens resolve from its block, and the derived ones go on inline.
      root.setAttribute('data-theme', d.base);
      const tokens = window.__deriveTheme(d);
      for (const [k, v] of Object.entries(tokens)) root.style.setProperty(k, v);
      root.dataset.syntheticTokens = Object.keys(tokens).join(',');
      return true;
    }, theme.derived);
    if (!applied) {
      console.log('  FAIL  Derived (synthetic)');
      console.log('          deriveTheme was not exposed, the derivation went unchecked');
      failures += 1;
      continue;
    }
  } else if (theme.id) {
    await page.evaluate((id) => document.documentElement.setAttribute('data-theme', id), theme.id);
  } else {
    await page.evaluate((label) => {
      const card = [...document.querySelectorAll('.theme-card')].find((c) => c.textContent.trim() === label);
      card?.click();
    }, theme.label);
    await page.waitForTimeout(250);
  }
  await page.waitForTimeout(120);

  const problems = await page.evaluate(audit, { looks: LOOKS, warn: CONTRAST_WARN, fail: CONTRAST_FAIL });
  const hard = problems.filter((p) => !p.startsWith('WARN'));
  const soft = problems.filter((p) => p.startsWith('WARN'));
  failures += hard.length;
  warnings += soft.length;

  if (theme.derived) {
    await page.evaluate(() => {
      const root = document.documentElement;
      for (const k of (root.dataset.syntheticTokens || '').split(',')) root.style.removeProperty(k);
      delete root.dataset.syntheticTokens;
    });
  }

  const name = (theme.label || theme.id).padEnd(18);
  if (hard.length) {
    console.log(`  FAIL  ${name}`);
    for (const p of hard) console.log(`          ${p}`);
  } else if (soft.length) {
    console.log(`  warn  ${name} ${soft.map((s) => s.replace('WARN ', '')).join('; ')}`);
  } else {
    console.log(`  ok    ${name}`);
  }
}

await browser.close();
console.log(`\n${list.length} themes x ${LOOKS.length} looks - ${failures} failure(s), ${warnings} warning(s).`);
process.exit(failures ? 1 : 0);
