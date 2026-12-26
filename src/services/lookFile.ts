/**
 * v0.8.4 - a Look as a file.
 *
 * looks.ts is the model. This is the transport: the half that knows about
 * bytes, and the only half where the input came from another person's machine.
 *
 * Three functions, and the split between them is deliberate:
 *
 *   buildLookFile   - a Look plus its wallpaper and font, embedded.
 *   parseLookFile   - a string to a file, or to null. Writes nothing.
 *   installLookFile - writes the assets, then hands back a Look to apply.
 *
 * Preview sits between parse and install, so nothing reaches storage until
 * someone has seen what the file contains.
 */
import { APP_VERSION } from '../version';
import { FONT_FAMILIES } from './settingsService';
import { backgroundStorage, fontStorage, type BackgroundRecord } from './mediaStorage';
import { sanitizeLook, type Look, type LookField } from './looks';
import { loadCustomThemes, saveCustomThemes, type CustomTheme } from './customTheme';

export const LOOK_FORMAT = 'anamnesis.look';
export const LOOK_FILE_VERSION = 1;

/**
 * The most a single embedded asset may be, measured on the string before
 * anything decodes it.
 *
 * A 40 MB clip is about 54 MB of base64, and the cap has to sit above the
 * largest thing this app will itself export or a legitimate file would be
 * refused.
 */
export const MAX_EMBEDDED_BYTES = 64 * 1024 * 1024;

export type LookAsset = {
  name: string;
  mime: string;
  dataUrl: string;
};

export type BackgroundAsset = LookAsset & {
  kind: 'image' | 'video';
  width: number;
  height: number;
  animated?: boolean;
};

export type LookFile = {
  format: typeof LOOK_FORMAT;
  version: typeof LOOK_FILE_VERSION;
  appVersion: string;
  exportedAt: string;
  look: Look;
  assets: {
    background?: BackgroundAsset;
    font?: LookAsset;
  };
};

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

/** The stored-wallpaper id inside a `custom:<id>` background, if it is one. */
function storedBackgroundId(background: string): string | null {
  return background.startsWith('custom:') ? background.slice('custom:'.length) : null;
}

/**
 * The uploaded-font id inside a font family, if it is one.
 *
 * A built-in is a key of FONT_FAMILIES and a system font is tagged; anything
 * else is a record we hold in IndexedDB.
 */
function uploadedFontId(fontFamily: string): string | null {
  if (!fontFamily || fontFamily.startsWith('system:')) return null;
  if (Object.prototype.hasOwnProperty.call(FONT_FAMILIES, fontFamily)) return null;
  return fontFamily;
}

// ── Export ──────────────────────────────────────────────────────────────────

async function embedBackground(
  record: BackgroundRecord, warnings: string[],
): Promise<BackgroundAsset | undefined> {
  if (record.source === 'linked') {
    // Three separate reasons, any one of which is enough. The bytes are not
    // ours to copy, the size is uncapped where a stored one is not, and the
    // path names a folder on this machine - the one place this feature could
    // quietly put something private into a file meant for sharing.
    warnings.push('The wallpaper is linked to a file on your disk, so it cannot travel with this Look.');
    return undefined;
  }
  if (!(record.blob instanceof Blob)) {
    warnings.push('The wallpaper could not be read, so it is not in this file.');
    return undefined;
  }
  return {
    name: record.name,
    mime: record.mime || record.blob.type || 'application/octet-stream',
    kind: record.kind,
    width: record.width,
    height: record.height,
    ...(record.animated ? { animated: true } : {}),
    dataUrl: await blobToDataUrl(record.blob),
  };
}

export async function buildLookFile(look: Look): Promise<{ file: LookFile; warnings: string[] }> {
  const warnings: string[] = [];
  const assets: LookFile['assets'] = {};

  const bgId = storedBackgroundId(look.settings.background);
  if (bgId) {
    let record: BackgroundRecord | null = null;
    try {
      record = await backgroundStorage.get(bgId);
    } catch {
      record = null;
    }
    if (!record) warnings.push('The wallpaper could not be found, so it is not in this file.');
    else {
      const embedded = await embedBackground(record, warnings);
      if (embedded) assets.background = embedded;
    }
  }

  const fontId = uploadedFontId(look.settings.fontFamily);
  if (fontId) {
    try {
      const all = await fontStorage.getAll();
      const found = all.find(f => f.id === fontId);
      if (!found) warnings.push('The font could not be found, so it is not in this file.');
      else {
        assets.font = {
          name: found.name,
          mime: found.blob.type || 'font/woff2',
          dataUrl: await blobToDataUrl(found.blob),
        };
      }
    } catch {
      warnings.push('The font could not be read, so it is not in this file.');
    }
  }

  return {
    file: {
      format: LOOK_FORMAT,
      version: LOOK_FILE_VERSION,
      appVersion: APP_VERSION,
      exportedAt: new Date().toISOString(),
      look,
      assets,
    },
    warnings,
  };
}

/**
 * Whether the wallpaper a Look names is still on this device.
 *
 * A Look holds no bytes - it points at a record - so a wallpaper deleted after
 * the Look was saved leaves a reference to nothing. Applying that reference
 * paints no wallpaper at all and says nothing about why, which is the same
 * silent blanking the import path already refuses.
 */
export async function wallpaperIsPresent(background: string | undefined): Promise<boolean> {
  if (!background) return true;
  const id = storedBackgroundId(background);
  if (!id) return true; // a preset or 'none' is always present
  try {
    return (await backgroundStorage.get(id)) !== null;
  } catch {
    // Storage unreadable is not the same as the wallpaper being gone, and
    // dropping the field would be the more destructive guess.
    return true;
  }
}

/** `anamnesis-my-look-2026-08-31.look` */
export function lookFileName(look: Look): string {
  const safe = (look.name || 'look').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  return `anamnesis-${safe || 'look'}-${new Date().toISOString().slice(0, 10)}.look`;
}

// ── Parse ───────────────────────────────────────────────────────────────────
// Everything below this line came from a file someone else wrote.

/**
 * Whether a string is a data URL of a kind we are willing to hold.
 *
 * Checked as a string, and length-capped, before anything decodes it: a decoder
 * is the expensive thing to point at 60 MB of someone else's choosing.
 */
function isSafeDataUrl(value: unknown, allow: RegExp): value is string {
  if (typeof value !== 'string') return false;
  if (value.length > MAX_EMBEDDED_BYTES) return false;
  const head = value.slice(0, 120);
  const match = /^data:([a-z0-9.+-]+\/[a-z0-9.+-]+);base64,/i.exec(head);
  if (!match) return false;
  return allow.test(match[1]);
}

const IMAGE_OR_VIDEO = /^(image|video)\//i;
const FONT_MIME = /^(font\/|application\/(octet-stream|font-woff|x-font-))/i;

function parseBackgroundAsset(raw: unknown, warnings: string[]): BackgroundAsset | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const a = raw as Record<string, unknown>;
  if (!isSafeDataUrl(a.dataUrl, IMAGE_OR_VIDEO)) {
    warnings.push('The wallpaper in this file was not something this app can read, so it was left out.');
    return undefined;
  }
  const kind = a.kind === 'video' ? 'video' : 'image';
  return {
    name: typeof a.name === 'string' ? a.name.slice(0, 120) : 'Imported wallpaper',
    mime: typeof a.mime === 'string' ? a.mime.slice(0, 100) : 'application/octet-stream',
    kind,
    width: typeof a.width === 'number' && Number.isFinite(a.width) ? a.width : 0,
    height: typeof a.height === 'number' && Number.isFinite(a.height) ? a.height : 0,
    ...(a.animated === true ? { animated: true } : {}),
    dataUrl: a.dataUrl,
  };
}

function parseFontAsset(raw: unknown, warnings: string[]): LookAsset | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const a = raw as Record<string, unknown>;
  if (!isSafeDataUrl(a.dataUrl, FONT_MIME)) {
    warnings.push('The font in this file was not something this app can read, so it was left out.');
    return undefined;
  }
  return {
    name: typeof a.name === 'string' ? a.name.slice(0, 120) : 'Imported font',
    mime: typeof a.mime === 'string' ? a.mime.slice(0, 100) : 'font/woff2',
    dataUrl: a.dataUrl,
  };
}

export function parseLookFile(json: string): { file: LookFile; warnings: string[] } | null {
  let data: unknown;
  try {
    data = JSON.parse(json);
  } catch {
    return null;
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) return null;
  const d = data as Record<string, unknown>;
  if (d.format !== LOOK_FORMAT) return null;
  // Refused rather than best-effort parsed. A file claiming a version this app
  // has never seen was written by something newer, and guessing at a format
  // means applying a shape nobody here has read.
  if (d.version !== LOOK_FILE_VERSION) return null;

  const look = sanitizeLook(d.look);
  if (!look) return null;

  const warnings: string[] = [];
  const rawAssets = (d.assets && typeof d.assets === 'object' ? d.assets : {}) as Record<string, unknown>;
  const background = parseBackgroundAsset(rawAssets.background, warnings);
  const font = parseFontAsset(rawAssets.font, warnings);

  return {
    file: {
      format: LOOK_FORMAT,
      version: LOOK_FILE_VERSION,
      appVersion: typeof d.appVersion === 'string' ? d.appVersion.slice(0, 40) : 'unknown',
      exportedAt: typeof d.exportedAt === 'string' ? d.exportedAt.slice(0, 40) : '',
      look,
      assets: {
        ...(background ? { background } : {}),
        ...(font ? { font } : {}),
      },
    },
    warnings,
  };
}

// ── Install ─────────────────────────────────────────────────────────────────

const freshId = (prefix: string) =>
  `${prefix}-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;

async function dataUrlToBlob(dataUrl: string): Promise<Blob> {
  const res = await fetch(dataUrl);
  return res.blob();
}

/** Two custom themes are the same theme when every part a theme is made of matches. */
function sameTheme(a: CustomTheme, b: CustomTheme): boolean {
  return a.base === b.base && a.paper === b.paper && a.ink === b.ink
    && a.accent === b.accent && a.name === b.name;
}

function installCustomTheme(carried: CustomTheme): string {
  const themes = loadCustomThemes();
  const existing = themes.find(t => t.id === carried.id);
  if (existing) {
    // The same theme by another route: nothing to do, and adding a duplicate
    // card would be worse than useless.
    if (sameTheme(existing, carried)) return existing.id;
    // A different theme under the same id. Overwriting someone's own theme
    // because they opened a file is the worst outcome available here.
    const renamed = { ...carried, id: freshId('custom') };
    saveCustomThemes([...themes, renamed]);
    return renamed.id;
  }
  saveCustomThemes([...themes, carried]);
  return carried.id;
}

/**
 * Write what the file carried, then hand back a Look pointing at what was
 * actually written.
 *
 * Ids from the exporting machine are never reused: they mean nothing here and
 * may already be taken.
 */
export async function installLookFile(file: LookFile): Promise<{ look: Look; warnings: string[] }> {
  const warnings: string[] = [];
  const settings = { ...file.look.settings };
  const missing: LookField[] = [];

  const wantsWallpaper = storedBackgroundId(settings.background);
  if (wantsWallpaper) {
    const asset = file.assets.background;
    if (!asset) {
      // Never 'none', and never the default paper: leaving the field out keeps
      // whatever wallpaper is already on screen, which is the one outcome
      // nobody has to undo.
      missing.push('background');
      warnings.push('This Look came without its wallpaper, so your current one is kept.');
    } else {
      try {
        const blob = await dataUrlToBlob(asset.dataUrl);
        const id = freshId('bg');
        await backgroundStorage.put({
          id,
          name: asset.name,
          addedAt: new Date().toISOString(),
          kind: asset.kind,
          source: 'stored',
          blob,
          width: asset.width,
          height: asset.height,
          mime: asset.mime,
          ...(asset.animated ? { animated: true } : {}),
        });
        settings.background = `custom:${id}`;
      } catch {
        missing.push('background');
        warnings.push('The wallpaper in this file could not be saved, so your current one is kept.');
      }
    }
  }

  const wantsFont = uploadedFontId(settings.fontFamily);
  if (wantsFont) {
    const asset = file.assets.font;
    if (!asset) {
      missing.push('fontFamily');
      warnings.push('This Look came without its font, so your current one is kept.');
    } else {
      try {
        const blob = await dataUrlToBlob(asset.dataUrl);
        const id = freshId('font');
        await fontStorage.put(id, asset.name, blob);
        settings.fontFamily = id;
      } catch {
        missing.push('fontFamily');
        warnings.push('The font in this file could not be saved, so your current one is kept.');
      }
    }
  }

  // The theme goes in before the Look names it, or the picker points at
  // something that does not exist yet.
  let theme = file.look.theme;
  if (file.look.customTheme) theme = installCustomTheme(file.look.customTheme);

  return {
    look: {
      ...file.look,
      id: freshId('look'),
      theme,
      settings,
      ...(missing.length ? { missing } : {}),
    },
    warnings,
  };
}

