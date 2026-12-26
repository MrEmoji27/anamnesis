// @vitest-environment jsdom
/**
 * A .look file is the only part of this feature that crosses a machine
 * boundary, so it is the only part where every field is attacker-controlled.
 *
 * Parse and install are separate on purpose: preview sits between them, and
 * nothing may reach storage before the user has seen what the file contains.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { BackgroundRecord } from './mediaStorage';

const bgStore = new Map<string, BackgroundRecord>();
const fontStore = new Map<string, { name: string; blob: Blob }>();

vi.mock('./mediaStorage', () => ({
  backgroundStorage: {
    get: vi.fn(async (id: string) => bgStore.get(id) ?? null),
    list: vi.fn(async () => [...bgStore.values()]),
    put: vi.fn(async (rec: BackgroundRecord) => { bgStore.set(rec.id, rec); }),
    delete: vi.fn(async (id: string) => { bgStore.delete(id); }),
  },
  fontStorage: {
    get: vi.fn(async (id: string) => fontStore.get(id)?.blob ?? null),
    getAll: vi.fn(async () => [...fontStore.entries()].map(([id, f]) => ({ id, name: f.name, blob: f.blob }))),
    put: vi.fn(async (id: string, name: string, blob: Blob) => { fontStore.set(id, { name, blob }); }),
    delete: vi.fn(async (id: string) => { fontStore.delete(id); }),
  },
}));

import { captureLook, looksStorage, patchFor, sanitizeLook, type Look } from './looks';
import {
  buildLookFile, installLookFile, MAX_EMBEDDED_BYTES, parseLookFile, wallpaperIsPresent,
  type LookFile,
} from './lookFile';
import { DEFAULTS } from './settingsService';
import { loadCustomThemes, saveCustomThemes, type CustomTheme } from './customTheme';

const MINE: CustomTheme = {
  id: 'custom-abc', name: 'Mine', createdAt: '2026-08-31T00:00:00.000Z',
  base: 'nord', paper: '#101010', ink: '#f0f0f0', accent: '#ff8800',
};

const storedWallpaper = (id = 'bg1'): BackgroundRecord => ({
  id, name: 'Hills', addedAt: '2026-08-31T00:00:00.000Z', kind: 'image',
  source: 'stored', blob: new Blob([new Uint8Array([1, 2, 3, 4])], { type: 'image/png' }),
  width: 100, height: 50, mime: 'image/png',
});

const linkedWallpaper = (id = 'bg2'): BackgroundRecord => ({
  id, name: 'On my disk', addedAt: '2026-08-31T00:00:00.000Z', kind: 'video',
  source: 'linked', path: 'C:/Users/someone/Secret Folder/clip.mp4',
  width: 1920, height: 1080, mime: 'video/mp4',
});

const lookOn = (background: string, fontFamily = 'serif'): Look => ({
  ...captureLook('Mine', DEFAULTS, 'nord', []),
  settings: { ...captureLook('Mine', DEFAULTS, 'nord', []).settings, background, fontFamily },
});

beforeEach(() => {
  bgStore.clear();
  fontStore.clear();
  localStorage.clear();
});

describe('buildLookFile', () => {
  it('embeds a stored wallpaper as bytes', async () => {
    bgStore.set('bg1', storedWallpaper());
    const { file, warnings } = await buildLookFile(lookOn('custom:bg1'));
    expect(file.assets.background?.dataUrl.startsWith('data:image/png;base64,')).toBe(true);
    expect(warnings).toEqual([]);
  });

  it('will not embed a linked wallpaper, and never writes its path', async () => {
    // The bytes are not ours, the size is uncapped, and the path names a folder
    // on the exporter's disk. All three say no.
    bgStore.set('bg2', linkedWallpaper());
    const { file, warnings } = await buildLookFile(lookOn('custom:bg2'));
    expect(file.assets.background).toBeUndefined();
    expect(JSON.stringify(file)).not.toContain('Secret Folder');
    expect(warnings.join(' ')).toMatch(/linked/i);
  });

  it('embeds nothing for a preset or for none', async () => {
    expect((await buildLookFile(lookOn('preset:ruled'))).file.assets.background).toBeUndefined();
    expect((await buildLookFile(lookOn('none'))).file.assets.background).toBeUndefined();
  });

  it('warns rather than lies when the wallpaper is already gone', async () => {
    const { file, warnings } = await buildLookFile(lookOn('custom:missing'));
    expect(file.assets.background).toBeUndefined();
    expect(warnings.join(' ')).toMatch(/could not be found/i);
  });

  it('embeds an uploaded font', async () => {
    fontStore.set('font-1', { name: 'Mine', blob: new Blob([new Uint8Array([9, 9])], { type: 'font/woff2' }) });
    const { file } = await buildLookFile(lookOn('none', 'font-1'));
    expect(file.assets.font?.dataUrl.startsWith('data:font/woff2;base64,')).toBe(true);
  });

  it('leaves a built-in or system font as a name', async () => {
    const { file } = await buildLookFile(lookOn('none', 'system:Cascadia Code'));
    expect(file.assets.font).toBeUndefined();
    expect((await buildLookFile(lookOn('none', 'serif'))).file.assets.font).toBeUndefined();
  });

  it('stamps the format so a future version can tell what it is holding', async () => {
    const { file } = await buildLookFile(lookOn('none'));
    expect(file.format).toBe('anamnesis.look');
    expect(file.version).toBe(1);
  });
});

describe('parseLookFile', () => {
  const write = async (look: Look) => JSON.stringify((await buildLookFile(look)).file);

  it('accepts what buildLookFile wrote', async () => {
    bgStore.set('bg1', storedWallpaper());
    const parsed = parseLookFile(await write(lookOn('custom:bg1')));
    expect(parsed?.file.look.name).toBe('Mine');
    expect(parsed?.file.assets.background?.dataUrl).toBeTruthy();
  });

  it.each([
    ['not json at all', 'nonsense{'],
    ['an array', '[]'],
    ['an empty object', '{}'],
    ['null', 'null'],
    ['the wrong format tag', '{"format":"anamnesis.backup","version":1,"look":{}}'],
    ['a look that is not one', '{"format":"anamnesis.look","version":1,"look":42}'],
  ])('refuses %s', (_label, json) => {
    expect(parseLookFile(json)).toBeNull();
  });

  it('refuses a version it has never heard of rather than guessing', async () => {
    // A file claiming version 2 was written by something newer than this app.
    // Best-effort parsing it would apply a format nobody here has seen.
    const json = (await write(lookOn('none'))).replace('"version":1', '"version":2');
    expect(parseLookFile(json)).toBeNull();
  });

  it('drops an asset whose data URL is not one', async () => {
    bgStore.set('bg1', storedWallpaper());
    const file = JSON.parse(await write(lookOn('custom:bg1'))) as LookFile;
    file.assets.background!.dataUrl = 'javascript:alert(1)';
    const parsed = parseLookFile(JSON.stringify(file));
    expect(parsed?.file.assets.background).toBeUndefined();
    expect(parsed?.warnings.join(' ')).toMatch(/wallpaper/i);
  });

  it('drops an asset claiming a type that is not media', async () => {
    bgStore.set('bg1', storedWallpaper());
    const file = JSON.parse(await write(lookOn('custom:bg1'))) as LookFile;
    file.assets.background!.dataUrl = 'data:text/html;base64,PHNjcmlwdD4=';
    expect(parseLookFile(JSON.stringify(file))?.file.assets.background).toBeUndefined();
  });

  it('refuses an oversized asset by its length, without decoding it', async () => {
    bgStore.set('bg1', storedWallpaper());
    const file = JSON.parse(await write(lookOn('custom:bg1'))) as LookFile;
    file.assets.background!.dataUrl = 'data:image/png;base64,' + 'A'.repeat(MAX_EMBEDDED_BYTES + 10);
    expect(parseLookFile(JSON.stringify(file))?.file.assets.background).toBeUndefined();
  });

  it('runs the look through the same sanitiser as everything else', async () => {
    const file = JSON.parse(await write(lookOn('none'))) as LookFile;
    (file.look.settings as Record<string, unknown>).bgBlur = 9999;
    (file.look.settings as Record<string, unknown>).autoLockMinutes = 1;
    const out = parseLookFile(JSON.stringify(file))!.file.look;
    expect(out.settings.bgBlur).toBe(40);
    expect('autoLockMinutes' in out.settings).toBe(false);
  });
});

describe('installLookFile', () => {
  const build = async (look: Look) => (await buildLookFile(look)).file;

  it('writes the wallpaper under a fresh id and points the look at it', async () => {
    // The exporter's record id means nothing here, and may already be taken.
    bgStore.set('bg1', storedWallpaper());
    const file = await build(lookOn('custom:bg1'));
    bgStore.clear();

    const { look } = await installLookFile(file);
    const written = [...bgStore.values()];
    expect(written).toHaveLength(1);
    expect(written[0].id).not.toBe('bg1');
    expect(look.settings.background).toBe(`custom:${written[0].id}`);
    expect(written[0].source).toBe('stored');
  });

  it('writes the font under a fresh id and points the look at it', async () => {
    fontStore.set('font-1', { name: 'Mine', blob: new Blob([new Uint8Array([9])], { type: 'font/woff2' }) });
    const file = await build(lookOn('none', 'font-1'));
    fontStore.clear();

    const { look } = await installLookFile(file);
    const [id] = [...fontStore.keys()];
    expect(id).toBeTruthy();
    expect(look.settings.fontFamily).toBe(id);
  });

  it('installs the custom theme it carried', async () => {
    const look = { ...captureLook('Mine', DEFAULTS, 'custom-abc', [MINE]) };
    const { look: out } = await installLookFile(await build(look));
    expect(loadCustomThemes().map(t => t.name)).toContain('Mine');
    expect(out.theme).toBe('custom-abc');
  });

  it('gives the theme a new id when that id already names a different one', async () => {
    // Two people both made a theme; nothing stops the ids from colliding, and
    // overwriting someone's own theme because they imported a Look is the
    // worst outcome available here.
    saveCustomThemes([{ ...MINE, name: 'Not theirs', paper: '#ffffff' }]);
    const look = captureLook('Mine', DEFAULTS, 'custom-abc', [MINE]);
    const { look: out } = await installLookFile(await build(look));

    const themes = loadCustomThemes();
    expect(themes).toHaveLength(2);
    expect(themes.find(t => t.id === 'custom-abc')!.name).toBe('Not theirs');
    expect(out.theme).not.toBe('custom-abc');
    expect(themes.find(t => t.id === out.theme)!.paper).toBe('#101010');
  });

  it('reuses the existing theme when it is byte for byte the same one', async () => {
    saveCustomThemes([MINE]);
    const look = captureLook('Mine', DEFAULTS, 'custom-abc', [MINE]);
    const { look: out } = await installLookFile(await build(look));
    expect(loadCustomThemes()).toHaveLength(1);
    expect(out.theme).toBe('custom-abc');
  });

  it('leaves the current wallpaper alone when the file carried none', async () => {
    // Not 'none'. Blanking someone's wallpaper because a file was incomplete is
    // the one outcome nobody wants and the hardest to undo.
    const file = await build(lookOn('custom:gone'));
    const { look, warnings } = await installLookFile(file);
    expect(look.missing).toContain('background');
    expect(patchFor(look).background).toBeUndefined();
    expect(warnings.join(' ')).toMatch(/wallpaper/i);
  });

  it('writes nothing at all for a look with no assets', async () => {
    const file = await build(lookOn('preset:ruled'));
    const { look } = await installLookFile(file);
    expect(bgStore.size).toBe(0);
    expect(fontStore.size).toBe(0);
    expect(look.settings.background).toBe('preset:ruled');
  });

  it('does not add the look to the shelf: applying is the caller\'s decision', async () => {
    await installLookFile(await build(lookOn('none')));
    expect(looksStorage.load()).toEqual([]);
  });
});

describe('the round trip', () => {
  it('survives export, parse and install with its settings intact', async () => {
    bgStore.set('bg1', storedWallpaper());
    const original = {
      ...captureLook('Mine', DEFAULTS, 'nord', []),
      settings: {
        ...captureLook('Mine', DEFAULTS, 'nord', []).settings,
        background: 'custom:bg1', bgBlur: 17, alphaEditor: 62, readingMode: 'spread' as const,
      },
    };
    const json = JSON.stringify((await buildLookFile(original)).file);
    bgStore.clear();

    const parsed = parseLookFile(json)!;
    const { look } = await installLookFile(parsed.file);
    expect(look.settings.bgBlur).toBe(17);
    expect(look.settings.alphaEditor).toBe(62);
    expect(look.settings.readingMode).toBe('spread');
    expect(sanitizeLook(look)).not.toBeNull();
  });
});
describe('wallpaperIsPresent', () => {
  it('is true for a preset, for none, and for nothing at all', async () => {
    expect(await wallpaperIsPresent('preset:ruled')).toBe(true);
    expect(await wallpaperIsPresent('none')).toBe(true);
    expect(await wallpaperIsPresent(undefined)).toBe(true);
  });

  it('is true when the record is there', async () => {
    bgStore.set('bg1', storedWallpaper());
    expect(await wallpaperIsPresent('custom:bg1')).toBe(true);
  });

  it('is false once the wallpaper has been deleted out from under a Look', async () => {
    // A Look points at a wallpaper rather than owning one. Applying the
    // dangling reference paints nothing and explains nothing.
    expect(await wallpaperIsPresent('custom:deleted-long-ago')).toBe(false);
  });
});
