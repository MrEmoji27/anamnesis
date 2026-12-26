import { test, expect, type Page } from '@playwright/test';

// v0.7.5 — editor follow-ups: find & replace (operates on the
// ProseMirror doc) and table controls (header toggle + delete). Web build.

const EDITOR = '.rich-editor .tt-content';

function trackErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(`console.error: ${m.text()}`); });
  return errors;
}

test('find & replace rewrites all matches in the current entry', async ({ page }) => {
  const errors = trackErrors(page);
  await page.goto('/');
  const editor = page.locator(EDITOR);
  await editor.click();
  await page.keyboard.type('alpha beta alpha gamma alpha');

  await page.keyboard.press('ControlOrMeta+f');
  const bar = page.locator('.find-replace');
  await expect(bar).toBeVisible();

  await bar.getByLabel('Find', { exact: true }).fill('alpha');
  await expect(bar.locator('.find-replace__count')).toHaveText('1/3');
  await bar.getByLabel('Replace with').fill('delta');
  await page.getByRole('button', { name: 'All' }).click();

  await expect(editor).toContainText('delta beta delta gamma delta');
  await expect(editor).not.toContainText('alpha');
  expect(errors, errors.join('\n')).toEqual([]);
});

test('find bar closes on Escape', async ({ page }) => {
  await page.goto('/');
  await page.locator(EDITOR).click();
  await page.keyboard.type('hello world');
  await page.keyboard.press('ControlOrMeta+f');
  await expect(page.locator('.find-replace')).toBeVisible();
  await page.locator('.find-replace').getByLabel('Find', { exact: true }).press('Escape');
  await expect(page.locator('.find-replace')).toBeHidden();
});

test('table: insert, toggle header row, then delete the table — no crash', async ({ page }) => {
  const errors = trackErrors(page);
  await page.goto('/');
  const editor = page.locator(EDITOR);
  await editor.click();
  await page.keyboard.type('before');

  await page.getByRole('button', { name: 'Insert table' }).click();
  await expect(editor.locator('table')).toBeVisible();

  // Contextual controls show while the caret is in the table.
  await page.getByRole('button', { name: 'Toggle header row' }).click();
  await expect(editor.locator('table')).toBeVisible();

  await page.getByRole('button', { name: 'Delete table' }).click();
  await expect(editor.locator('table')).toHaveCount(0);
  expect(errors, errors.join('\n')).toEqual([]);
});
