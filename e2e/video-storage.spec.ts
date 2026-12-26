import { test, expect } from '@playwright/test';

// 0.8.7 — video entries as files.
//
// The browser build has no file store, so this release has to be invisible to
// it: clips stay in IndexedDB and everything still works. Four harnesses run in
// a browser, so a regression here is a regression in all of them.
//
// Everything the release adds is gated on `isVideoFileStore()`, which is false
// without `window.__TAURI_INTERNALS__`. These tests are the proof of that gate,
// not of the feature — the feature itself needs the desktop build and a
// manual pass.

test('the desktop-only video panels do not render in the browser build', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Open settings' }).click();
  const modal = page.locator('.settings-modal');
  await expect(modal).toBeVisible();

  await modal.getByRole('button', { name: 'Data', exact: true }).click();
  // Storage health is there; the Videos block beside it is not.
  await expect(modal).toContainText(/storage health/i);
  await expect(modal.getByText('Videos', { exact: true })).toHaveCount(0);

  await modal.getByRole('button', { name: 'Security', exact: true }).click();
  await expect(modal).toContainText(/encryption/i);
  await expect(modal.getByText('Video encryption', { exact: true })).toHaveCount(0);
});

test('a diary with no password still opens and writes, with the video store absent', async ({ page }) => {
  // Seeded before goto: settings live in React state from the first render, so
  // a later page.evaluate is overwritten by the next save.
  await page.addInitScript(() => {
    localStorage.setItem('anamnesis.settings', JSON.stringify({ labsVideoEntries: true }));
  });
  const errors: string[] = [];
  page.on('pageerror', e => errors.push(String(e)));

  await page.goto('/');
  const editor = page.locator('.rich-editor .tt-content');
  await expect(editor).toBeVisible();
  await editor.click();
  await page.keyboard.type('labs on, no file store');
  await page.waitForTimeout(700);
  await page.reload();
  await expect(page.locator('.rich-editor .tt-content')).toContainText('labs on, no file store');

  // The startup pass runs on every boot. Without a file store it must return
  // immediately rather than throwing into the app.
  expect(errors).toEqual([]);
});
