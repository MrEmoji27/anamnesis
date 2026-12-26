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

test('deleting a note while it plays stops the sound', async ({ page }) => {
  await page.route(/huggingface\.co/, route => route.abort());
  // The player is not in the page, so catch it when it starts.
  await page.addInitScript(() => {
    const play = HTMLMediaElement.prototype.play;
    HTMLMediaElement.prototype.play = function () {
      (window as unknown as { player: HTMLMediaElement }).player = this;
      return play.call(this);
    };
  });
  const paused = () => page.evaluate(() => (window as unknown as { player: HTMLMediaElement }).player.paused);
  await page.goto('/');
  await page.locator('.rich-editor .tt-content').click();
  await page.keyboard.type('Said out loud.');
  await page.getByRole('button', { name: 'Start recording' }).click();
  await page.waitForTimeout(5000);
  await page.getByRole('button', { name: 'Stop recording' }).click();
  await expect(page.getByText('Voice note 1', { exact: true })).toBeVisible();

  await page.getByRole('button', { name: 'Play', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Pause', exact: true })).toBeVisible();
  expect(await paused()).toBe(false);
  await page.getByRole('button', { name: 'Delete recording' }).click();
  await expect(page.getByText('Voice note 1', { exact: true })).toHaveCount(0);
  // Five seconds of sound, so a player nobody stopped is still going here.
  await page.waitForTimeout(300);
  expect(await paused()).toBe(true);
});

test('a note left half transcribed can be tried again', async ({ page }) => {
  // The download never answers, so the transcriber is still at it when the app goes away.
  await page.route(/huggingface\.co/, () => {});
  await page.goto('/');
  await page.locator('.rich-editor .tt-content').click();
  await page.keyboard.type('Said out loud.');
  await page.getByRole('button', { name: 'Start recording' }).click();
  await page.waitForTimeout(1300);
  await page.getByRole('button', { name: 'Stop recording' }).click();
  await expect(page.locator('.note-transcript')).toHaveText('Transcribing...');
  await expect(page.getByRole('button', { name: 'Re-transcribe' })).toHaveCount(0);

  await page.waitForTimeout(1000); // the save is debounced
  await page.reload();
  await expect(page.locator('.note-transcript')).toHaveText('Transcription stopped before it finished.');
  await expect(page.getByRole('button', { name: 'Re-transcribe' })).toBeVisible();
});

test('with no connection, the note says the model could not be downloaded', async ({ page }) => {
  await page.route(/huggingface\.co/, route => route.abort());
  await page.goto('/');
  await page.locator('.rich-editor .tt-content').click();
  await page.keyboard.type('Said out loud.');
  await page.getByRole('button', { name: 'Start recording' }).click();
  await page.waitForTimeout(1300);
  await page.getByRole('button', { name: 'Stop recording' }).click();
  await expect(page.getByText('the transcription model could not be downloaded', { exact: false })).toBeVisible();
  await expect(page.getByText('Voice note 1', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Re-transcribe' })).toBeVisible();
});
