import { expect, test } from '@playwright/test';

test.use({ channel: process.env.PLAYWRIGHT_CHANNEL || undefined });

test('create @Mom, rename to Mum everywhere, and find it after a reload', async ({ page }) => {
  await page.goto('/');
  const editor = page.locator('.rich-editor .tt-content');
  await editor.click();
  await page.keyboard.type('Called @Mom');
  await expect(page.locator('.mention-menu')).toContainText('Create “Mom”');
  await page.keyboard.press('Enter');
  const mention = editor.locator('name-mention');
  await expect(mention).toHaveText('Mom');
  await page.keyboard.type('about the garden.');
  await page.waitForTimeout(800); // entry save is debounced

  await page.getByRole('button', { name: 'Open people and places' }).click();
  const manager = page.getByRole('dialog', { name: 'People & places' });
  await expect(manager).toContainText('1 day');
  await manager.getByRole('button', { name: 'Rename Mom' }).click();
  await manager.getByRole('textbox', { name: 'New name for Mom' }).fill('Mum');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Escape');
  await expect(manager).toBeHidden();
  await expect(mention).toHaveText('Mum');

  await page.reload();
  const again = page.locator('.rich-editor .tt-content name-mention');
  await expect(again).toHaveText('Mum');
  await again.hover();
  await expect(page.locator('.day-preview')).toContainText('Mentioned on 1 day');
  await again.click({ modifiers: ['Control'] }); // a plain click only selects it while writing
  await expect(page.getByRole('dialog', { name: 'Mum' })).toContainText('Mentioned on 1 day');
});
