import { test, expect } from '@playwright/test';

// Settings said "Your diary is encrypted on this device" about every diary,
// with a password or without. Without one it is plain text on the disk.
for (const locked of [false, true]) {
  test(`Security says ${locked ? 'encrypted' : 'not encrypted'} for a diary ${locked ? 'with' : 'without'} a password`, async ({ page }) => {
    await page.goto('/');
    await page.locator('.rich-editor .tt-content').waitFor();
    if (locked) {
      await page.locator('.diary-name-btn').click();
      await page.getByRole('button', { name: 'Password' }).first().click();
      await page.getByPlaceholder('New password').fill('correct horse');
      await page.getByPlaceholder('Confirm password').fill('correct horse');
      await page.getByRole('button', { name: 'Set Password' }).click();
      await expect(page.getByText('this key is the only way to regain access')).toBeVisible({ timeout: 15_000 });
      await page.getByRole('button', { name: 'Close' }).click();
    }
    await page.getByRole('button', { name: 'Open settings' }).click();
    const modal = page.locator('.settings-modal');
    await modal.getByRole('button', { name: 'Security', exact: true }).click();
    await expect(modal.locator('.explainer__text strong')).toHaveText(
      locked ? 'Your diary is encrypted on this device' : 'This diary is not encrypted');
  });
}
