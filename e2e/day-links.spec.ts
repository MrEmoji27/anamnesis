import { expect, test } from '@playwright/test';

test.use({ channel: process.env.PLAYWRIGHT_CHANNEL || undefined });

test('link yesterday with @, open it, and see where it was mentioned', async ({ page }) => {
  await page.goto('/');
  const editor = page.locator('.rich-editor .tt-content');
  await editor.click();
  await page.keyboard.type('Thinking back to @yesterday');
  await expect(page.locator('.mention-menu')).toBeVisible();
  await page.keyboard.press('Enter');
  const link = editor.locator('day-link');
  await expect(link).toHaveCount(1);
  await page.keyboard.type('and the rain.');
  await page.waitForTimeout(800); // entry save is debounced
  const linked = await link.getAttribute('data-date');
  expect(linked).toMatch(/^\d{4}-\d{2}-\d{2}$/);

  await link.hover();
  await expect(page.locator('.day-preview')).toContainText('Nothing written yet');

  await link.click({ modifiers: ['Control'] }); // a plain click only selects it while writing
  await expect(page.locator('.mentioned-on')).toContainText('Mentioned on · 1 day');
  await expect(page.locator('.mentioned-on__context mark')).toBeVisible();

  // After a reload the app opens on today; go back to the linked day.
  await page.reload();
  await page.locator('.rich-editor .tt-content').waitFor();
  await page.evaluate(date => window.dispatchEvent(new CustomEvent('anamnesis:open-day', { detail: date })), linked);
  await expect(page.locator('.mentioned-on')).toContainText('Mentioned on · 1 day');
});
