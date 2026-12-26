/**
 * Scroll the continuous reader over a blurred wallpaper and measure it.
 *
 * The reader is the first thing that puts a long, media-carrying document on
 * top of the 0.8.x wallpaper with backdrop-filter active. That combination is
 * the heaviest work this app does, so it gets a number rather than an opinion.
 */
import { chromium } from '@playwright/test';

const URL_UNDER_TEST = process.argv.includes('--url')
  ? process.argv[process.argv.indexOf('--url') + 1]
  : 'http://127.0.0.1:4173/';

/** Long frames are what a person actually notices, not the average. */
const BUDGET_LONG_FRAMES = 6;

const browser = await chromium.launch();
const page = await browser.newPage();

// Worst realistic case, set before boot so the app loads straight into it.
await page.addInitScript(() => {
  localStorage.setItem('anamnesis.hasBooted', '1');
  localStorage.setItem('anamnesis.settings', JSON.stringify({
    background: 'preset:aurora',
    glassBlur: true,
    glassBlurRadius: 20,
    alphaEditor: 45,
    alphaSidebar: 45,
    alphaPanel: 45,
    readingMode: 'scroll',
    readingIncludesToday: true,
  }));
});
await page.setViewportSize({ width: 1440, height: 900 });
await page.goto(URL_UNDER_TEST, { waitUntil: 'domcontentloaded' });
await page.waitForSelector('.shell', { timeout: 20000 });
await page.waitForTimeout(1500);

// Give the reader something substantial to render.
await page.click('.rich-editor .tt-content');
for (let i = 0; i < 8; i++) {
  await page.keyboard.type(`Paragraph ${i}: a line of writing to give the reader real content to lay out and paint over the wallpaper. `);
  await page.keyboard.press('Enter');
}
await page.waitForTimeout(1200);

await page.click('[aria-label="Read past entries"]');
await page.waitForSelector('.reader', { timeout: 5000 });
await page.waitForTimeout(700);

const frames = await page.evaluate(async () => {
  const el = document.querySelector('.reader');
  if (!el) return null;
  const times = [];
  let last = performance.now();
  let raf = 0;
  const tick = () => { const n = performance.now(); times.push(n - last); last = n; raf = requestAnimationFrame(tick); };
  raf = requestAnimationFrame(tick);
  for (let i = 0; i < 40; i++) {
    el.scrollTop += 120;
    await new Promise(r => setTimeout(r, 25));
  }
  cancelAnimationFrame(raf);
  return times;
});

await browser.close();

if (!frames || frames.length === 0) {
  console.error('reader did not open, nothing measured');
  process.exit(1);
}
const long = frames.filter(t => t > 50).length;
const worst = Math.max(...frames).toFixed(1);
const avg = (frames.reduce((a, b) => a + b, 0) / frames.length).toFixed(1);
console.log(`frames: ${frames.length}  avg ${avg}ms  worst ${worst}ms  over 50ms: ${long}`);
console.log(long <= BUDGET_LONG_FRAMES ? 'within budget' : 'OVER BUDGET');
process.exit(long <= BUDGET_LONG_FRAMES ? 0 : 1);
