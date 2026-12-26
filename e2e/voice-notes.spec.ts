import { test, expect, type Locator } from '@playwright/test';
import { useShippedPolicy } from './shippedPolicy';

// Chromium's fake microphone beeps once a second. Nothing here needs words.
test.use({
  permissions: ['microphone'],
  launchOptions: { args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] },
});

/** How far apart the icon and its button are, as WCAG counts it. */
const iconContrast = (button: Locator) => button.evaluate(el => {
  const ctx = document.createElement('canvas').getContext('2d', { willReadFrequently: true })!;
  const luminance = (colour: string) => {
    ctx.fillStyle = colour;
    ctx.fillRect(0, 0, 1, 1);
    const [r, g, b] = [...ctx.getImageData(0, 0, 1, 1).data].map(v => v / 255)
      .map(v => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const style = getComputedStyle(el);
  const [a, b] = [luminance(style.color), luminance(style.backgroundColor)].sort((x, y) => y - x);
  return (a + 0.05) / (b + 0.05);
});

for (const theme of ['parchment', 'midnight']) {
  test(`a voice note is saved, and the button can be read all the way (${theme})`, async ({ page }) => {
    // The note has to land whether or not a model can be fetched.
    await page.route(/huggingface\.co/, route => route.abort());
    await page.addInitScript(id => localStorage.setItem('anamnesis.theme', id), theme);
    await page.goto('/');
    await page.locator('.rich-editor .tt-content').click();
    await page.keyboard.type('Said out loud.');

    const start = page.getByRole('button', { name: 'Start recording' });
    await start.hover();
    await page.waitForTimeout(250); // the colour fades in
    expect(await iconContrast(start)).toBeGreaterThan(3);
    await start.click();

    const stop = page.getByRole('button', { name: 'Stop recording' });
    await expect(stop).toBeVisible();
    await page.waitForTimeout(1300);
    expect(await iconContrast(stop)).toBeGreaterThan(3);
    await page.mouse.move(5, 5);
    await page.waitForTimeout(250);
    expect(await iconContrast(stop)).toBeGreaterThan(3);
    await stop.click();

    await expect(page.getByText('Voice note 1', { exact: true })).toBeVisible();
    await expect(page.getByText('Could not save that recording.')).toHaveCount(0);
  });
}

test('a voice note is saved under the policy the desktop app ships with', async ({ page }) => {
  await page.route(/huggingface\.co/, route => route.abort());
  await useShippedPolicy(page);
  await page.goto('/');

  // The policy has to be on, or this test proves nothing.
  const blocked = await page.evaluate(() => fetch('data:text/plain,x').then(() => false, () => true));
  expect(blocked).toBe(true);

  await page.locator('.rich-editor .tt-content').click();
  await page.keyboard.type('Said out loud.');
  await page.getByRole('button', { name: 'Start recording' }).click();
  await page.waitForTimeout(1300);
  await page.getByRole('button', { name: 'Stop recording' }).click();
  await expect(page.getByText('Voice note 1', { exact: true })).toBeVisible();
  await expect(page.getByText('Could not save that recording.')).toHaveCount(0);

  // The sound itself is there, not only its name.
  const bytes = await page.evaluate(() => new Promise<number>((resolve, reject) => {
    const open = indexedDB.open('anamnesis-media');
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const all = open.result.transaction('audio', 'readonly').objectStore('audio').getAll();
      all.onerror = () => reject(all.error);
      all.onsuccess = () => resolve(all.result[0]?.blob?.size ?? 0);
    };
  }));
  expect(bytes).toBeGreaterThan(1000);
});
