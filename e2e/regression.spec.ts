import { test, expect, type Page } from '@playwright/test';

// v0.7.5 — regression coverage for the 0.7.4 bug ledger and 0.7.5
// persistence. Runs against the web build.
//
//   B1 — "Cannot read properties of null (reading 'cached')" crash when
//        selecting a different date (editor lifecycle / remount-via-key).
//   B3 — text-color / highlight swatch popover hidden behind the title card
//        (must open downward).
//   Flush-on-blur persists immediately.

const EDITOR = '.rich-editor .tt-content';

/** Attach listeners that record genuine errors (console.error + uncaught). */
function trackErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(`console.error: ${msg.text()}`);
  });
  return errors;
}

test('B1: rapid date switching never crashes the editor (no console errors)', async ({ page }) => {
  const errors = trackErrors(page);
  await page.goto('/');
  await expect(page.locator(EDITOR)).toBeVisible();

  // Type into today's entry so there's live editor state to strand.
  await page.locator(EDITOR).click();
  await page.keyboard.type('lifecycle test');

  // Calendar day cells expose aria-label = the date key (YYYY-MM-DD).
  const dayKeys = await page
    .locator('button[aria-label]')
    .evaluateAll((els) =>
      els
        .map((el) => el.getAttribute('aria-label') || '')
        .filter((l) => /^\d{4}-\d{2}-\d{2}$/.test(l)),
    );
  expect(dayKeys.length).toBeGreaterThan(3);

  // Hammer the remount path: switch dates rapidly, with a couple of returns to
  // today + typing in between (switch-while-typing was the crash trigger).
  const seq = dayKeys.slice(0, 8);
  for (let i = 0; i < seq.length; i++) {
    await page.locator(`button[aria-label="${seq[i]}"]`).first().click();
    if (i % 3 === 0) {
      await page.getByRole('button', { name: /go to today/i }).click();
      await page.locator(EDITOR).click();
      await page.keyboard.type('x');
    }
  }

  // Editor is still alive and the app didn't throw.
  await expect(page.locator(EDITOR)).toBeVisible();
  expect(errors, errors.join('\n')).toEqual([]);
});

test('B3: text-color popover opens below the toolbar button (not behind the title)', async ({ page }) => {
  const errors = trackErrors(page);
  await page.goto('/');
  await page.locator(EDITOR).click();

  const colorBtn = page.getByRole('button', { name: 'Text color', exact: true });
  await colorBtn.click();

  const popover = page.locator('.color-picker-popover');
  await expect(popover).toBeVisible();

  const btnBox = await colorBtn.boundingBox();
  const popBox = await popover.boundingBox();
  expect(btnBox && popBox).toBeTruthy();
  // "Opens downward": the popover starts at or below the button's top edge,
  // rather than above it (where the entry title card used to cover it).
  expect(popBox!.y).toBeGreaterThanOrEqual(btnBox!.y);

  // A swatch is reachable and applying it doesn't throw.
  await page.getByRole('button', { name: /^Text color / }).first().click();
  expect(errors, errors.join('\n')).toEqual([]);
});

test('leaving the editor (blur) persists immediately', async ({ page }) => {
  await page.goto('/');
  await page.locator(EDITOR).click();
  await page.keyboard.type('blur should flush this');

  // Blur the editor by focusing the title input — onBlur flushes the pending
  // debounced save synchronously. Reload WITHOUT waiting out the debounce.
  await page.getByRole('textbox', { name: /entry title/i }).click();
  await page.reload();

  await expect(page.locator(EDITOR)).toContainText('blur should flush this');
});

test('0.8.3: switching "Based on" keeps a colour you picked', async ({ page }) => {
  // The rule lives in rebaseCustomTheme and is unit tested; this covers the
  // wiring, which is the half that silently does nothing when it breaks.
  await page.goto('/');
  // The boot splash covers the shell on a first run and eats the click.
  await expect(page.locator(EDITOR)).toBeVisible();
  await page.getByRole('button', { name: 'Open settings' }).click();
  const modal = page.locator('.settings-modal');
  await modal.getByRole('button', { name: 'Appearance', exact: true }).click();
  await modal.getByRole('button', { name: 'Make a theme' }).click();

  const accent = modal.getByLabel('Accent', { exact: true });
  const paper = modal.getByLabel('Paper', { exact: true });
  await accent.fill('#ff8800');
  const paperBefore = await paper.inputValue();

  await modal.getByLabel('Based on').selectOption('nord');

  // Picked: kept. Untouched: follows the new base, so "based on" still means
  // something on a theme you have only just started.
  await expect(accent).toHaveValue('#ff8800');
  await expect(paper).toHaveValue('#2e3440');
  expect(paperBefore).not.toBe('#2e3440');
});

test('0.8.3: switching "Based on" on a saved theme keeps all three colours', async ({ page }) => {
  // The case the decision was actually about. A saved theme has no untouched
  // colours, so nothing follows the new base -- including a colour left sitting
  // on the old base's value on purpose.
  await page.goto('/');
  await expect(page.locator(EDITOR)).toBeVisible();
  await page.getByRole('button', { name: 'Open settings' }).click();
  const modal = page.locator('.settings-modal');
  await modal.getByRole('button', { name: 'Appearance', exact: true }).click();

  // Make one based on Parchment: change the ink, leave the paper as it came.
  await modal.getByRole('button', { name: 'Make a theme' }).click();
  await modal.getByLabel('Based on').selectOption('parchment');
  const paperAsBuilt = await modal.getByLabel('Paper', { exact: true }).inputValue();
  await modal.getByLabel('Theme name').fill('Probe');
  await modal.getByLabel('Ink', { exact: true }).fill('#ff0000');
  await modal.getByRole('button', { name: 'Save theme' }).click();

  // Reopen it and move the base out from under it.
  await modal.getByRole('button', { name: 'Make a theme' }).click();
  await modal.getByLabel('Edit an existing theme').selectOption({ label: 'Probe' });
  await modal.getByLabel('Based on').selectOption('nord');

  await expect(modal.getByLabel('Paper', { exact: true })).toHaveValue(paperAsBuilt);
  await expect(modal.getByLabel('Ink', { exact: true })).toHaveValue('#ff0000');
  expect(paperAsBuilt).not.toBe('#2e3440');

  // And what actually renders: the three colours are still the chosen ones,
  // while a token nobody chose now comes from Nord's block. That is the whole
  // claim -- the inherited half moves, the chosen half does not.
  await modal.getByRole('button', { name: 'Save changes' }).click();
  const applied = await page.evaluate(() => {
    const style = getComputedStyle(document.documentElement);
    return {
      base: document.documentElement.getAttribute('data-theme'),
      paper: style.getPropertyValue('--paper').trim(),
      ink: style.getPropertyValue('--ink').trim(),
      danger: style.getPropertyValue('--danger').trim(),
    };
  });
  expect(applied).toEqual({
    base: 'nord', paper: paperAsBuilt, ink: '#ff0000', danger: '#bf616a',
  });
});

test('0.8.3: a theme whose base no longer exists can still be rebased', async ({ page }) => {
  // Hostile storage, from the 0.8.3 ledger. The rebase rule reads the old base
  // to work out what was untouched, so an unknown one must not jam the select:
  // that would leave the theme uneditable with no way back.
  await page.addInitScript(() => {
    localStorage.setItem('anamnesis.customThemes', JSON.stringify([{
      id: 'custom-orphan', name: 'Orphan', base: 'not-a-theme',
      paper: '#101010', ink: '#f0f0f0', accent: '#ff8800',
      createdAt: new Date().toISOString(),
    }]));
  });
  await page.goto('/');
  await expect(page.locator(EDITOR)).toBeVisible();
  await page.getByRole('button', { name: 'Open settings' }).click();
  const modal = page.locator('.settings-modal');
  await modal.getByRole('button', { name: 'Appearance', exact: true }).click();
  await modal.getByRole('button', { name: 'Make a theme' }).click();
  await modal.getByLabel('Edit an existing theme').selectOption({ label: 'Orphan' });

  await modal.getByLabel('Based on').selectOption('nord');

  await expect(modal.getByLabel('Based on')).toHaveValue('nord');
  // Its own colours are its own, and an unknown base cannot make them otherwise.
  await expect(modal.getByLabel('Paper', { exact: true })).toHaveValue('#101010');
  await expect(modal.getByLabel('Accent', { exact: true })).toHaveValue('#ff8800');
});

/** Open Settings on the Appearance tab, past the boot splash. */
async function openAppearance(page: Page) {
  await page.goto('/');
  await expect(page.locator(EDITOR)).toBeVisible();
  await page.getByRole('button', { name: 'Open settings' }).click();
  const modal = page.locator('.settings-modal');
  await modal.getByRole('button', { name: 'Appearance', exact: true }).click();
  return modal;
}

test('0.8.4: a Look puts back the whole rice, not just its name', async ({ page }) => {
  // The check that catches a silent no-op: what is actually on <html> after
  // saving a Look, wandering off, and coming back to it.
  const modal = await openAppearance(page);

  await modal.getByRole('button', { name: 'Nord', exact: true }).click();
  await modal.getByLabel('Look name').fill('Evening');
  await modal.getByRole('button', { name: 'Save this look' }).click();

  await modal.getByRole('button', { name: 'Sepia', exact: true }).click();
  await expect.poll(() => page.evaluate(() => document.documentElement.getAttribute('data-theme')))
    .toBe('sepia');

  await modal.getByRole('button', { name: 'Apply Evening' }).click();

  await expect.poll(() => page.evaluate(() => document.documentElement.getAttribute('data-theme')))
    .toBe('nord');
  // And the way back exists without having been asked for.
  await expect(modal.getByRole('button', { name: 'Apply Previous look' })).toBeVisible();
});

test('0.8.4: cancelling an import writes nothing at all', async ({ page }) => {
  // Preview sits between parse and install precisely so this is true. A file
  // from someone else must not reach storage before it has been looked at.
  const modal = await openAppearance(page);

  const file = {
    format: 'anamnesis.look', version: 1, appVersion: '0.8.4', exportedAt: '2026-08-31T00:00:00.000Z',
    look: {
      id: 'look-friend', name: 'Midnight study', createdAt: '2026-08-31T00:00:00.000Z',
      theme: 'custom-friend',
      customTheme: {
        id: 'custom-friend', name: 'Their theme', createdAt: '2026-08-31T00:00:00.000Z',
        base: 'nord', paper: '#101820', ink: '#e8eef6', accent: '#ff8800',
      },
      settings: { background: 'preset:ruled', bgBlur: 12, fontFamily: 'mono' },
    },
    assets: {},
  };
  await modal.getByLabel('Import a Look').setInputFiles({
    name: 'friend.look', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(file)),
  });

  const preview = page.locator('.looks__preview');
  await expect(preview).toContainText('Midnight study');
  await expect(preview).toContainText('Their theme');

  const beforeCancel = await page.evaluate(() => ({
    looks: localStorage.getItem('anamnesis.looks'),
    themes: localStorage.getItem('anamnesis.customThemes'),
  }));
  expect(beforeCancel).toEqual({ looks: null, themes: null });

  await preview.getByRole('button', { name: 'Cancel' }).click();
  await expect(preview).toBeHidden();
  expect(await page.evaluate(() => localStorage.getItem('anamnesis.customThemes'))).toBeNull();
});

test('0.8.4: applying an imported Look installs its theme and leaves behaviour alone', async ({ page }) => {
  // Seeded before load, not after: settings live in React state from boot, so a
  // later poke at localStorage is written straight back over by the first save
  // and proves nothing. Something here to notice if a Look ever reached past
  // appearance.
  await page.addInitScript(() => {
    localStorage.setItem('anamnesis.settings', JSON.stringify({ autoLockMinutes: 7 }));
  });
  const modal = await openAppearance(page);

  const file = {
    format: 'anamnesis.look', version: 1, appVersion: '0.8.4', exportedAt: '2026-08-31T00:00:00.000Z',
    look: {
      id: 'look-friend', name: 'Midnight study', createdAt: '2026-08-31T00:00:00.000Z',
      theme: 'custom-friend',
      customTheme: {
        id: 'custom-friend', name: 'Their theme', createdAt: '2026-08-31T00:00:00.000Z',
        base: 'nord', paper: '#101820', ink: '#e8eef6', accent: '#ff8800',
      },
      // autoLockMinutes is not a look field; it must not survive the sanitiser.
      settings: { background: 'preset:ruled', bgBlur: 12, autoLockMinutes: 0 },
    },
    assets: {},
  };
  await modal.getByLabel('Import a Look').setInputFiles({
    name: 'friend.look', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(file)),
  });
  await page.locator('.looks__preview').getByRole('button', { name: 'Apply this Look' }).click();

  const applied = await page.evaluate(() => {
    const style = getComputedStyle(document.documentElement);
    const settings = JSON.parse(localStorage.getItem('anamnesis.settings') || '{}');
    return {
      base: document.documentElement.getAttribute('data-theme'),
      paper: style.getPropertyValue('--paper').trim(),
      accent: style.getPropertyValue('--accent').trim(),
      bgBlur: settings.bgBlur,
      autoLock: settings.autoLockMinutes,
    };
  });
  // Their theme derives over Nord's block; their sliders land; the thing that
  // was never appearance is untouched.
  expect(applied).toEqual({
    base: 'nord', paper: '#101820', accent: '#ff8800', bgBlur: 12, autoLock: 7,
  });
});

test('0.8.4: a Look whose wallpaper was deleted keeps yours and says so', async ({ page }) => {
  // A Look points at a wallpaper rather than owning one, so the wallpaper can
  // be deleted out from under it. Applying the dangling reference paints
  // nothing at all, and reporting "Applied" while the background silently
  // empties is the worst version of that.
  await page.addInitScript(() => {
    localStorage.setItem('anamnesis.settings', JSON.stringify({ background: 'preset:ruled' }));
    localStorage.setItem('anamnesis.looks', JSON.stringify([{
      id: 'look-ghost', name: 'Ghost wallpaper', theme: 'nord',
      createdAt: '2026-08-31T00:00:00.000Z',
      settings: { background: 'custom:deleted-long-ago', bgBlur: 4 },
    }]));
  });
  const modal = await openAppearance(page);
  await modal.getByRole('button', { name: 'Apply Ghost wallpaper' }).click();

  await expect(page.locator('.looks__notice')).toContainText('not on this device any more');
  const settings = await page.evaluate(() =>
    JSON.parse(localStorage.getItem('anamnesis.settings') || '{}'));
  // The rest of the Look still lands; only the wallpaper is held back.
  expect(settings.background).toBe('preset:ruled');
  expect(settings.bgBlur).toBe(4);
});
