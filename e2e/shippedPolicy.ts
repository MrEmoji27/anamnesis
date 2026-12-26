import { readFileSync } from 'node:fs';
import type { Page } from '@playwright/test';

/**
 * Serve the page under the security policy the desktop app ships with.
 *
 * Only Tauri sends that policy, so the browser and the dev window never had
 * it. Anything it forbids worked in every test and broke in the installer.
 *
 * `script-src` is loosened: the dev server writes inline scripts. The rest is
 * the shipped text, read from the config.
 */
export async function useShippedPolicy(page: Page): Promise<void> {
  const config = JSON.parse(readFileSync('src-tauri/tauri.conf.json', 'utf8'));
  const policy = String(config.app.security.csp)
    .replace(/script-src [^;]*/, "script-src 'self' 'unsafe-inline' 'unsafe-eval' blob:");
  await page.route(url => url.pathname === '/', async route => {
    const response = await route.fetch();
    await route.fulfill({
      response,
      headers: { ...response.headers(), 'content-security-policy': policy },
    });
  });
}
