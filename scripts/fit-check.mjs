/**
 * Fit check — does the UI actually fit, at every size and ratio we care about?
 *
 *   npm run test:fit            # against a running dev server
 *   npm run test:fit -- --url http://127.0.0.1:4173
 *
 * The sidebar overflow a tester hit was invisible on a large monitor, and the
 * two bugs after it (a clipped history list, a heatmap that had quietly become
 * a horizontal scroller) were invisible once scrollbar chrome was hidden. None
 * of them would have survived this file. So "it fits" stops being a judgement
 * call and becomes a check that fails loudly.
 *
 * What counts as a failure:
 *   - anything painted outside the viewport;
 *   - content clipped by `overflow: hidden` (unreachable, not scrollable);
 *   - a horizontal scroller anywhere (this app should never have one);
 *   - the page itself scrolling sideways.
 *
 * A vertical scroller is fine — that is what long lists are for.
 */
import { chromium } from '@playwright/test';

const args = process.argv.slice(2);
const urlArg = args.indexOf('--url');
const URL_UNDER_TEST = urlArg >= 0 ? args[urlArg + 1] : 'http://127.0.0.1:5173/';
const only = args.includes('--quick');

/** Ratios matter as much as sizes: a 4:3 or portrait window fails differently. */
const SIZES = only
  ? [[1920, 1080], [1366, 768], [1024, 640]]
  : [
      [3840, 2160, '4K 16:9'],
      [3440, 1440, 'ultrawide 21:9'],
      [2560, 1440, 'QHD 16:9'],
      [1920, 1080, 'FHD 16:9'],
      [1680, 1050, '16:10'],
      [1600, 900, '16:9'],
      [1536, 864, 'FHD @125%'],
      [1440, 900, '16:10'],
      [1366, 768, 'laptop 16:9'],
      [1280, 800, '16:10'],
      [1280, 720, '720p'],
      [1152, 864, '4:3'],
      [1024, 768, '4:3 small'],
      [1024, 600, 'netbook'],
      [900, 1440, 'portrait'],
      [768, 1024, 'tablet portrait'],
    ];

const MODALS = [
  ['Settings', '.settings-trigger'],
  ['Planner', '[aria-label="Open planner"]'],
  ['Expenses', '[aria-label="Open expense tracker"]'],
  ['Diaries', '.diary-name-btn'],
  // Labs is off by default, so this harness had never once opened the video
  // recorder. It shipped with a camera preview capped against the viewport
  // rather than against the modal, which put the Record button below the fold.
  // The boot script below turns Labs on so it can be reached.
  ['Video entry', '[title*="Record a video entry"]'],
];

/** Runs in the page. Returns every fit violation it can see. */
function collect(scopeSel) {
  const scope = scopeSel ? document.querySelector(scopeSel) : document.body;
  if (!scope) return [{ kind: 'missing', el: scopeSel }];

  const out = [];
  const seen = new Set();
  const name = (el) => {
    const cls = (el.className?.toString?.() || '').trim().split(/\s+/)[0];
    return cls ? `${el.tagName.toLowerCase()}.${cls}` : el.tagName.toLowerCase();
  };

  const push = (kind, el, detail) => {
    const key = `${kind}:${name(el)}:${detail}`;
    if (seen.has(key)) return;
    seen.add(key);
    out.push({ kind, el: name(el), detail });
  };

  for (const el of [scope, ...scope.querySelectorAll('*')]) {
    const cs = getComputedStyle(el);
    if (cs.display === 'none' || cs.visibility === 'hidden' || cs.opacity === '0') continue;
    // Deliberate truncation is a design choice, not a fit failure.
    if (cs.textOverflow === 'ellipsis' || cs.webkitLineClamp !== 'none') continue;

    const dx = el.scrollWidth - el.clientWidth;
    const dy = el.scrollHeight - el.clientHeight;

    if (dx > 2) {
      if (/auto|scroll/.test(cs.overflowX)) push('x-scroll', el, `${dx}px`);
      else if (cs.overflowX === 'hidden') push('clipped-x', el, `${dx}px`);
    }
    // Vertical clipping only matters when the content cannot be reached: a
    // hidden overflow with content behind it is lost, an auto one just scrolls.
    if (dy > 2 && cs.overflowY === 'hidden') push('clipped-y', el, `${dy}px`);
  }

  // Dead space: a label that has grown far past its text. `flex: 1 1 220px` on
  // a row that happens to be `flex-direction: column` makes the basis a
  // *height*, which turned two Settings labels into 220px voids and pushed half
  // the panel below the fold. It looks like missing content, not a sizing bug,
  // which is why it needs its own check.
  for (const label of scope.querySelectorAll('.settings-row__label')) {
    const h = label.getBoundingClientRect().height;
    if (h > 140) push('dead-space', label, `${Math.round(h)}px tall`);
  }

  // Dead space to the right: a content column narrower than the panel holding
  // it. Settings shipped like this twice, and it reads as a broken panel rather
  // than a sizing mistake, so it gets its own check too.
  // A tile grid that has stopped being a tile grid.
  //
  // 0.8.1 grouped the wallpaper picker by nesting each group inside the chip
  // grid, so every group became one grid cell: its chips stacked into a narrow
  // column and the ungrouped chips stretched to match. The picker was unusable
  // and this harness reported zero problems, because nothing overflowed,
  // clipped or scrolled sideways. It was simply wrong.
  //
  // The first version of this check compared tile heights and caught nothing:
  // grid's default align-items:stretch had made every child the same tall
  // height, which is the mechanism causing the bug rather than a symptom of it.
  // So check the two things that actually separate broken from fine.
  for (const grid of scope.querySelectorAll('.bg-grid, .theme-grid')) {
    // Structural: a group wrapper is a sibling of the grid, never inside it.
    for (const nested of grid.querySelectorAll('.bg-preset-group')) {
      push('nested-tile-group', nested, 'a group is inside the tile grid');
    }
  }
  // Visual: a tile is a tile. Anything column-shaped has been stretched.
  for (const tile of scope.querySelectorAll('.bg-chip, .theme-card')) {
    const r = tile.getBoundingClientRect();
    if (r.height > 200 && r.height > r.width * 2) {
      push('stretched-tile', tile, `${Math.round(r.width)}x${Math.round(r.height)}`);
    }
  }

  const body = scope.querySelector?.('.settings-modal__body');
  if (body) {
    // Against the content box, not the border box: Planner and Expenses pad
    // their body inline, and that padding is design, not dead space.
    const pad = getComputedStyle(body);
    const inner = body.clientWidth - parseFloat(pad.paddingLeft) - parseFloat(pad.paddingRight);
    for (const section of body.querySelectorAll(':scope > *')) {
      const short = inner - section.getBoundingClientRect().width;
      if (short > 24) push('dead-space-x', section, `${Math.round(short)}px short of the panel`);
    }
  }

  const r = scope.getBoundingClientRect();
  if (r.left < -1 || r.right > innerWidth + 1) push('offscreen-x', scope, `${Math.round(r.left)}..${Math.round(r.right)} of ${innerWidth}`);
  // Vertical only for a modal: a dialog taller than the window is a real
  // problem, whereas the page itself scrolling is the stacked narrow layout
  // working exactly as designed.
  if (scopeSel && (r.top < -1 || r.bottom > innerHeight + 1)) {
    push('offscreen-y', scope, `${Math.round(r.top)}..${Math.round(r.bottom)} of ${innerHeight}`);
  }

  return out;
}

const pageScrollsSideways = () =>
  document.documentElement.scrollWidth - document.documentElement.clientWidth > 2;


/**
 * Wait for entrance animations to finish before measuring.
 *
 * Modals rise and fade in, so a fixed delay sometimes measured a panel that was
 * still translated and reported it as offscreen. That made this check flaky,
 * which is worse than not having it: a check that cries wolf gets ignored.
 *
 * Infinite animations are excluded, or an animated wallpaper would never let
 * this settle.
 */
async function settle(page) {
  await page.waitForFunction(() => {
    const running = document.getAnimations().filter(a => {
      if (a.playState !== 'running') return false;
      const iterations = a.effect?.getComputedTiming?.().iterations;
      return iterations !== Infinity;
    });
    return running.length === 0;
  }, null, { timeout: 4000 }).catch(() => {});
  await page.waitForTimeout(120);
}

const browser = await chromium.launch();
let failures = 0;
let checks = 0;

for (const [w, h, label] of SIZES) {
  const page = await browser.newPage();
  await page.addInitScript(() => {
    localStorage.setItem('anamnesis.hasBooted', '1');
    // Labs on, so the video recorder is reachable and gets measured like every
    // other modal.
    // v0.8.5 - a wide interface font, because that is what breaks layouts.
    // The setting can put a monospace or a display face through every label in
    // the app, and the first thing it did was push the calendar's next-month
    // arrow onto a second line.
    localStorage.setItem('anamnesis.settings', JSON.stringify({
      labsVideoEntries: true, interfaceFont: 'mono',
    }));
    // v0.8.4 - a shelf with Looks on it, or the cards never render and sixteen
    // viewports report green on a surface none of them has seen. The names are
    // at the 60 character cap on purpose: that is what a card has to survive.
    const look = (id, name, theme) => ({
      id, name, theme, createdAt: '2026-08-31T00:00:00.000Z',
      settings: { background: 'preset:ruled', fontFamily: 'serif' },
    });
    localStorage.setItem('anamnesis.looks', JSON.stringify([
      look('look-a', 'Evening', 'nord'),
      look('look-b', 'A'.repeat(60), 'parchment'),
      look('look-previous', 'Previous look', 'sepia'),
    ]));
  });
  await page.setViewportSize({ width: w, height: h });
  await page.goto(URL_UNDER_TEST, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('.shell, .sidebar', { timeout: 20000 }).catch(() => {});
  await page.waitForTimeout(600);
  await settle(page);

  const problems = [];
  const shell = await page.evaluate(collect, null);
  problems.push(...shell.map(p => ({ ...p, where: 'shell' })));
  if (await page.evaluate(pageScrollsSideways)) {
    problems.push({ kind: 'page-x-scroll', el: 'document', detail: '', where: 'shell' });
  }
  checks++;

  for (const [modal, trigger] of MODALS) {
    const clicked = await page.click(trigger, { timeout: 4000 }).then(() => true).catch(() => false);
    if (!clicked) { problems.push({ kind: 'unopenable', el: modal, detail: '', where: modal }); continue; }
    const opened = await page.waitForSelector('.settings-modal', { timeout: 4000 }).catch(() => null);
    if (!opened) { problems.push({ kind: 'unopenable', el: modal, detail: '', where: modal }); continue; }
    await settle(page);
    const found = await page.evaluate(collect, '.settings-modal');
    problems.push(...found.map(p => ({ ...p, where: modal })));
    checks++;
    await page.keyboard.press('Escape');
    await page.waitForSelector('.settings-overlay', { state: 'detached', timeout: 4000 }).catch(() => {});
    await page.waitForTimeout(200);
  }

  const tag = `${w}x${h}${label ? ` (${label})` : ''}`;
  if (problems.length === 0) {
    console.log(`  ok    ${tag}`);
  } else {
    failures += problems.length;
    console.log(`  FAIL  ${tag}`);
    for (const p of problems) console.log(`          ${p.where}: ${p.kind} ${p.el} ${p.detail}`);
  }
  await page.close();
}

await browser.close();
console.log(`\n${checks} surfaces checked across ${SIZES.length} viewports — ${failures} problem(s).`);
process.exit(failures ? 1 : 0);
