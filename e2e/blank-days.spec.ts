import { expect, test } from '@playwright/test';

test.use({ channel: process.env.PLAYWRIGHT_CHANNEL || undefined });

test('a day only counts once there is something on it', async ({ page }) => {
  await page.goto('/');
  const editor = page.locator('.rich-editor .tt-content');
  const history = page.locator('.history-panel__header h3');
  await editor.waitFor();
  await page.waitForTimeout(800); // longer than the save delay

  // Opening the page is not writing.
  await expect(history).toHaveText('0 entries');

  await editor.click();
  await page.keyboard.type('Rain.');
  await expect(history).toHaveText('1 entry');

  // Nor is a page you wrote on and then cleared.
  await page.keyboard.press('Control+A');
  await page.keyboard.press('Delete');
  await expect(history).toHaveText('0 entries');

  await page.waitForTimeout(800);
  await page.reload();
  await editor.waitFor();
  await expect(history).toHaveText('0 entries');
});

test('a day with only a picture beside the page still counts', async ({ page }) => {
  await page.goto('/');
  const editor = page.locator('.rich-editor .tt-content');
  const history = page.locator('.history-panel__header h3');
  await editor.click();
  await editor.evaluate(element => {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="300" height="200"><rect width="300" height="200" fill="#7aa9b4"/></svg>`;
    const transfer = new DataTransfer();
    transfer.items.add(new File([svg], 'coast.svg', { type: 'image/svg+xml' }));
    element.dispatchEvent(new ClipboardEvent('paste', { clipboardData: transfer, bubbles: true, cancelable: true }));
  });
  await expect(editor.locator('.tt-media')).toHaveCount(1);

  // Out of the text. The picture itself stays in the row under the page.
  await editor.press('Control+A');
  await page.keyboard.press('Delete');
  await expect(editor.locator('.tt-media')).toHaveCount(0);
  await page.waitForTimeout(800);
  await page.reload();
  await editor.waitFor();
  await page.waitForTimeout(500);
  await expect(history).toHaveText('1 entry');
});
