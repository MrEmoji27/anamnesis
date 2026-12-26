/**
 * Can every control actually be reached?
 *
 *   npm run test:reach -- --url http://127.0.0.1:5173
 *
 * test:fit answers "does it fit". This answers a different question: is any
 * button, input or select cut off by an ancestor that hides its overflow, with
 * nothing able to scroll it back into view.
 *
 * The video recorder shipped with its Record button clipped by the modal, and
 * test:fit reported zero problems across sixteen viewports, because nothing
 * overflowed the viewport and nothing scrolled sideways. The control was simply
 * gone.
 *
 * The rule that matters: the INNERMOST ancestor that actually cuts an element
 * decides its fate. Scrolling something further up cannot reveal content that
 * has already been clipped below it. An earlier version treated any scrollable
 * ancestor as a rescuer and therefore reported nothing at all.
 */
import { chromium } from '@playwright/test';

const args = process.argv.slice(2);
const urlArg = args.indexOf('--url');
const URL_UNDER_TEST = urlArg >= 0 ? args[urlArg + 1] : 'http://127.0.0.1:4173/';

const VIEWPORTS = [[1400, 900], [1280, 720], [1024, 600]];

const SURFACES = [
  ['Settings',    '.settings-trigger',                     '.settings-modal'],
  ['Planner',     '[aria-label="Open planner"]',           '.planner-modal, .settings-modal'],
  ['Expenses',    '[aria-label="Open expense tracker"]',   '.expenses-modal, .settings-modal'],
  ['Diaries',     '.diary-name-btn',                       '.diary-modal, .settings-modal'],
  ['Video entry', '[title*="Record a video entry"]',       '.video-recorder'],
  ['Reader',      '[aria-label="Read past entries"]',      '.reader'],
];

const PANELS = ['.sidebar', '.month-panel', '.search-panel', '.history-panel', '.editor-pane', '.audio-pane'];

/** Runs in the page: which controls are cut off with no way to scroll to them. */
const probe = (rootSel) => {
  const root = document.querySelector(rootSel);
  if (!root) return { missing: true };
  const vp = { left: 0, top: 0, right: innerWidth, bottom: innerHeight };
  const inter = (a, b) => ({
    left: Math.max(a.left, b.left), top: Math.max(a.top, b.top),
    right: Math.min(a.right, b.right), bottom: Math.min(a.bottom, b.bottom),
  });
  const area = r => Math.max(0, r.right - r.left) * Math.max(0, r.bottom - r.top);

  const bad = [];
  for (const el of root.querySelectorAll('button, input, select, textarea, a[href]')) {
    const cs0 = getComputedStyle(el);
    if (cs0.display === 'none' || cs0.visibility === 'hidden' || cs0.opacity === '0') continue;
    const full = el.getBoundingClientRect();
    if (full.width < 2 || full.height < 2) continue;

    // The innermost ancestor that actually cuts this element decides its fate.
    // Scrolling something further up cannot reveal content that has already
    // been clipped below it, which is what an earlier version of this got
    // wrong: it treated any scrollable ancestor as a rescuer and reported
    // nothing.
    let verdict = 'ok';
    let clipper = null;
    let cur = el.parentElement;
    while (cur) {
      const cs = getComputedStyle(cur);
      if (/hidden|clip|auto|scroll/.test(cs.overflowY) || /hidden|clip|auto|scroll/.test(cs.overflowX)) {
        const cr = cur.getBoundingClientRect();
        const cut = full.bottom > cr.bottom + 2 || full.top < cr.top - 2
                 || full.right > cr.right + 2 || full.left < cr.left - 2;
        if (cut) {
          const scrolly = /auto|scroll/.test(cs.overflowY) && cur.scrollHeight > cur.clientHeight + 2;
          const scrollx = /auto|scroll/.test(cs.overflowX) && cur.scrollWidth > cur.clientWidth + 2;
          verdict = (scrolly || scrollx) ? 'scrollable' : 'clipped';
          clipper = (cur.className || cur.tagName).toString().slice(0, 24);
          break;
        }
      }
      cur = cur.parentElement;
    }
    // Off the viewport entirely counts too.
    const offscreen = full.bottom > innerHeight + 2 || full.right > innerWidth + 2
                   || full.top < -2 || full.left < -2;
    let visible = inter(full, vp);
    const shown = area(visible) / (area(full) || 1);
    if (verdict === 'clipped' || (offscreen && verdict !== 'scrollable')) {
      bad.push({
        el: (el.className || el.tagName).toString().slice(0, 34),
        label: (el.textContent || el.getAttribute('aria-label') || '').trim().slice(0, 30),
        why: verdict === 'clipped' ? `clipped by ${clipper}` : 'off the viewport',
        shown: Math.round(shown * 100),
      });
    }
  }
  return { bad };
};

const browser = await chromium.launch({
  args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'],
});
let total = 0;

for (const [w, h] of VIEWPORTS) {
  const page = await browser.newPage();
  await page.addInitScript(() => {
    localStorage.setItem('anamnesis.hasBooted', '1');
    localStorage.setItem('anamnesis.settings', JSON.stringify({
      labsVideoEntries: true, readingIncludesToday: true,
    }));
  });
  await page.setViewportSize({ width: w, height: h });
  await page.goto(URL_UNDER_TEST, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('.shell', { timeout: 20000 });
  await page.waitForTimeout(1200);
  await page.click('.rich-editor .tt-content').catch(() => {});
  await page.keyboard.type('Something to read.').catch(() => {});
  await page.waitForTimeout(800);
  console.log(`\n=== ${w}x${h} ===`);

  for (const sel of PANELS) {
    const r = await page.evaluate(probe, sel);
    if (r.missing) continue;
    if (r.bad.length) { total += r.bad.length; console.log(`  ${sel}:`); r.bad.forEach(b => console.log(`      ${b.el} "${b.label}" ${b.shown}% visible, ${b.why}`)); }
  }

  // Settings has ten tabs and only one is rendered at a time, so the default
  // tab is a tenth of the surface.
  await page.click('.settings-trigger').catch(() => {});
  await page.waitForSelector('.settings-modal', { timeout: 5000 }).catch(() => {});
  await page.waitForTimeout(600);
  const tabs = await page.$$eval('.settings-tab, [role="tab"]', els => els.map(e => e.textContent.trim()).filter(Boolean));
  for (const tab of tabs) {
    await page.evaluate(label => {
      const el = [...document.querySelectorAll('.settings-tab, [role="tab"]')]
        .find(e => e.textContent.trim() === label);
      el?.click();
    }, tab);
    await page.waitForTimeout(500);
    const r = await page.evaluate(probe, '.settings-modal');
    if (!r.missing && r.bad.length) {
      total += r.bad.length;
      console.log(`  Settings / ${tab}:`);
      r.bad.forEach(b => console.log(`      ${b.el} "${b.label}" ${b.shown}% visible, ${b.why}`));
    }
  }
  await page.keyboard.press('Escape');
  await page.waitForTimeout(400);

  for (const [name, trigger, scope] of SURFACES) {
    const t = await page.$(trigger);
    if (!t) { console.log(`  ${name}: trigger not found`); continue; }
    await t.click().catch(() => {});
    await page.waitForTimeout(name === 'Video entry' ? 1800 : 700);
    const r = await page.evaluate(probe, scope);
    if (r.missing) { console.log(`  ${name}: did not open`); }
    else if (r.bad.length) { total += r.bad.length; console.log(`  ${name}:`); r.bad.forEach(b => console.log(`      ${b.el} "${b.label}" ${b.shown}% visible, ${b.why}`)); }
    await page.keyboard.press('Escape');
    await page.waitForTimeout(400);
  }
  await page.close();
}
console.log(`\n${total} unreachable control(s) found.`);
await browser.close();
