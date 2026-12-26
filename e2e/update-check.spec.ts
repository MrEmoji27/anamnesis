import { test, expect, type Page } from '@playwright/test';
import { useShippedPolicy } from './shippedPolicy';

const LATEST = 'https://api.github.com/repos/MrEmoji27/anamnesis/releases/latest';

/** Open Settings, About, with GitHub answering as told. Returns what was asked. */
async function openAbout(page: Page, reply: { status: number; body: unknown }): Promise<string[]> {
  const asked: string[] = [];
  await page.route(/github\.com/, route => {
    asked.push(route.request().url());
    return route.fulfill({
      status: reply.status,
      headers: { 'access-control-allow-origin': '*' },
      contentType: 'application/json',
      body: JSON.stringify(reply.body),
    });
  });
  await useShippedPolicy(page);
  await page.goto('/');
  await page.getByRole('button', { name: 'Open settings' }).click();
  await page.locator('.settings-modal').getByText('About', { exact: true }).click();
  await expect(page.getByRole('button', { name: 'Check for updates' })).toBeVisible();
  return asked;
}

test('a newer version is named, and GitHub is asked only when the button is pressed', async ({ page }) => {
  const asked = await openAbout(page, { status: 200, body: { tag_name: 'v99.0.0' } });
  await page.waitForTimeout(500);
  expect(asked).toEqual([]);
  await page.getByRole('button', { name: 'Check for updates' }).click();
  await expect(page.getByText(/Version 99\.0\.0 is out\. You have /)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Get version 99.0.0' })).toBeVisible();
  expect(asked).toEqual([LATEST]);
});

test('no answer is not taken for good news', async ({ page }) => {
  await openAbout(page, { status: 403, body: { message: 'API rate limit exceeded' } });
  await page.getByRole('button', { name: 'Check for updates' }).click();
  await expect(page.getByText('Could not ask GitHub.', { exact: false })).toBeVisible();
  await expect(page.getByText('You have the newest version.')).toHaveCount(0);
});
