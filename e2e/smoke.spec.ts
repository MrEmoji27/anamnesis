import { test, expect } from '@playwright/test';

// Smoke suite — rewritten for the v0.7.4 TipTap rich-text editor (the old
// CodeMirror markdown editor and its `.markdown-editor .cm-content` /
// `**bold**` selectors were removed in the 0.7.4 cutover). Runs against the web
// build, which persists to localStorage; the Tauri build adds SQLite on top.

const EDITOR = '.rich-editor .tt-content';

test('write an entry and survive a reload', async ({ page }) => {
  await page.goto('/');
  const editor = page.locator(EDITOR);
  await expect(editor).toBeVisible();
  await editor.click();
  await page.keyboard.type('smoke test entry — persisted?');
  await page.waitForTimeout(700); // past the 250 ms debounce + write
  await page.reload();
  await expect(page.locator(EDITOR)).toContainText('smoke test entry');
});

test('formatting toolbar bolds the selection live', async ({ page }) => {
  await page.goto('/');
  const editor = page.locator(EDITOR);
  await editor.click();
  await page.keyboard.type('boldme');
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.press('ControlOrMeta+b');
  // TipTap renders bold as a real <strong> node (not literal markdown).
  await expect(page.locator(`${EDITOR} strong`)).toContainText('boldme');
});

test('settings opens and the stats tab renders the heatmap', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Open settings' }).click();
  const modal = page.locator('.settings-modal');
  await expect(modal).toBeVisible();
  await modal.getByRole('button', { name: 'Stats', exact: true }).click();
  await expect(modal).toContainText(/entries/i);
});
