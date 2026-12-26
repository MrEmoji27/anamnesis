import { expect, test } from '@playwright/test';
import path from 'node:path';

test.use({ channel: process.env.PLAYWRIGHT_CHANNEL || undefined });

test('resizing a composition float reflows writing without horizontal overflow', async ({ page }) => {
  await page.setViewportSize({ width: 760, height: 700 });
  await page.setContent(`<div class="tt-content" style="width:min(600px,100%);margin:auto;font:18px/1.5 Georgia,serif">
    <div class="tt-media" data-mode="float-right" style="width:180px"><img class="tt-media__visual" alt="Coast" src="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='300' height='240'%3E%3Crect width='300' height='240' fill='%238ab'/%3E%3C/svg%3E"></div>
    <p>${'The road kept winding through the mountains and along the coast. '.repeat(18)}</p>
  </div>`);
  await page.addStyleTag({ path: path.resolve('src/styles.css') });
  const paragraph = page.locator('.tt-content p');
  const narrowFloatHeight = await paragraph.evaluate(el => el.getBoundingClientRect().height);
  await page.locator('.tt-media').evaluate(el => { (el as HTMLElement).style.width = '420px'; });
  const wideFloatHeight = await paragraph.evaluate(el => el.getBoundingClientRect().height);
  expect(wideFloatHeight).toBeGreaterThan(narrowFloatHeight);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(760);
  await page.setViewportSize({ width: 360, height: 700 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
});

test('pasted image becomes an editable composition node', async ({ page }) => {
  await page.goto('/');
  const editor = page.locator('.rich-editor .tt-content');
  await editor.click();
  await page.keyboard.type('A road along the coast. ');
  await editor.evaluate(element => {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="300" height="200"><rect width="300" height="200" fill="#7aa9b4"/></svg>`;
    const file = new File([svg], 'coast.svg', { type: 'image/svg+xml' });
    const transfer = new DataTransfer();
    transfer.items.add(file);
    element.dispatchEvent(new ClipboardEvent('paste', { clipboardData: transfer, bubbles: true, cancelable: true }));
  });
  const media = editor.locator('.tt-media');
  await expect(media).toHaveCount(1);
  await expect(media).toHaveAttribute('data-mode', 'float-right');
  // Controls appear when you point at the image (v0.9.0), as a person would.
  await media.hover();
  await media.getByRole('button', { name: 'Left placement' }).click();
  await expect(media).toHaveAttribute('data-mode', 'float-left');
  await media.hover(); // it moved to the left; point at it again
  await media.getByRole('button', { name: 'L image size' }).click();
  await expect(media).toHaveCSS('width', '420px');
  await media.getByRole('textbox', { name: 'Image caption' }).fill('Ocean road');
  await media.getByRole('textbox', { name: 'Image caption' }).press('Tab');
  await expect(media.getByRole('textbox', { name: 'Image caption' })).toHaveValue('Ocean road');
  await page.waitForTimeout(800); // entry save is debounced
  await page.reload();
  const reopened = page.locator('.rich-editor .tt-media');
  await expect(reopened).toHaveCount(1);
  await expect(reopened).toHaveAttribute('data-mode', 'float-left');
  await expect(reopened).toHaveCSS('width', '420px');
  await expect(reopened.getByRole('textbox', { name: 'Image caption' })).toHaveValue('Ocean road');
  await reopened.hover();
  await reopened.getByRole('button', { name: 'Remove image from text' }).click();
  await expect(page.locator('.rich-editor .tt-media')).toHaveCount(0);
  await expect(page.locator('.media-strip .media-thumb')).toHaveCount(1);
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(page.locator('.rich-editor .tt-media')).toHaveCount(1);
  await expect(page.locator('.media-strip .media-thumb')).toHaveCount(0);
});
