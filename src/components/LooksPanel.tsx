/**
 * v0.8.4 - Looks.
 *
 * The shelf. A Look is the whole rice - theme, wallpaper, sliders, fonts,
 * scrim, screensaver, reader - saved under a name, switched between, and
 * carried in a file.
 *
 * Applying one is not a new mechanism: it is a settings patch plus a theme id,
 * through the same two props the rest of this panel already uses. What this
 * component adds is the shelf, the file pickers, and the preview that stands
 * between opening someone else's file and letting it touch anything.
 */
import { useEffect, useRef, useState } from 'react';
import { Check, Download, Pencil, Trash2, Upload, X } from 'lucide-react';
import {
  captureLook, looksStorage, patchFor, RESTORE_POINT_ID, RESTORE_POINT_NAME,
  type Look,
} from '../services/looks';
import {
  buildLookFile, installLookFile, lookFileName, parseLookFile, wallpaperIsPresent, type LookFile,
} from '../services/lookFile';
import { loadCustomThemes, saveCustomThemes, type CustomTheme } from '../services/customTheme';
import { THEMES, type ThemeId } from '../services/themeService';
import { downloadText } from '../services/download';
import type { Settings } from '../services/settingsService';

type Props = {
  settings: Settings;
  activeTheme: string;
  customThemes: CustomTheme[];
  onChange: (patch: Partial<Settings>) => void;
  onThemeChange: (id: ThemeId) => void;
  /** Applying an imported Look can install a custom theme; the picker above
   *  holds its own copy of the list and has to hear about it. */
  onCustomThemesChanged: () => void;
};

type Preview = { file: LookFile; warnings: string[] };

/** The three colours a card draws, from whichever kind of theme it names. */
function swatchFor(look: Look, customThemes: CustomTheme[]): { paper: string; ink: string; accent: string } {
  if (look.customTheme) {
    return { paper: look.customTheme.paper, ink: look.customTheme.ink, accent: look.customTheme.accent };
  }
  const mine = customThemes.find(t => t.id === look.theme);
  if (mine) return { paper: mine.paper, ink: mine.ink, accent: mine.accent };
  const built = THEMES.find(t => t.id === look.theme) ?? THEMES[0];
  return { paper: built.colors.bg, ink: built.colors.ink, accent: built.colors.accent };
}

/**
 * What to call the theme a Look names.
 *
 * A Look that carries its theme knows the name whether or not this machine has
 * ever seen it, and saying "a theme you do not have" next to "comes with this
 * Look" is a straight contradiction.
 */
function themeLabel(look: Look, customThemes: CustomTheme[]): string {
  if (look.customTheme) return look.customTheme.name;
  return THEMES.find(t => t.id === look.theme)?.label
    ?? customThemes.find(t => t.id === look.theme)?.name
    ?? 'a theme you do not have';
}

export function LooksPanel({
  settings, activeTheme, customThemes, onChange, onThemeChange, onCustomThemesChanged,
}: Props) {
  const [looks, setLooks] = useState<Look[]>([]);
  const [name, setName] = useState('');
  const [renaming, setRenaming] = useState<{ id: string; value: string } | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [notice, setNotice] = useState<string[]>([]);
  const fileInput = useRef<HTMLInputElement>(null);

  useEffect(() => { setLooks(looksStorage.load()); }, []);

  /** Newest first, with the way back at the end where it stays out of the way. */
  const ordered = [
    ...looks.filter(l => l.id !== RESTORE_POINT_ID).sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
    ...looks.filter(l => l.id === RESTORE_POINT_ID),
  ];

  const save = () => {
    const look = captureLook(name, settings, activeTheme, customThemes);
    setLooks(looksStorage.upsert(look));
    setName('');
    setNotice([`Saved "${look.name}".`]);
  };

  const apply = async (look: Look, extraWarnings: string[] = []) => {
    // The way back, written before anything changes. One reserved slot rather
    // than a new card each time.
    const before = { ...captureLook(RESTORE_POINT_NAME, settings, activeTheme, customThemes), id: RESTORE_POINT_ID };
    const shelf = looksStorage.upsert(before);

    const warnings = [...extraWarnings];

    // A Look saved before its custom theme was deleted still carries the theme
    // body, so it can put it back rather than landing on a theme id nothing
    // knows about.
    if (look.customTheme && !loadCustomThemes().some(t => t.id === look.customTheme!.id)) {
      saveCustomThemes([...loadCustomThemes(), look.customTheme]);
      onCustomThemesChanged();
    }

    const known = THEMES.some(t => t.id === look.theme)
      || loadCustomThemes().some(t => t.id === look.theme);
    if (known) onThemeChange(look.theme as ThemeId);
    else warnings.push('The theme this Look wants is not on this device, so yours was kept.');

    const patch = patchFor(look);
    // A Look points at a wallpaper rather than owning one, so the wallpaper can
    // be deleted out from under it. Applying the dangling reference would paint
    // nothing and say nothing.
    if (!(await wallpaperIsPresent(patch.background))) {
      delete patch.background;
      warnings.push('The wallpaper this Look wants is not on this device any more, so yours was kept.');
    }
    onChange(patch);
    if (look.missing?.length) {
      warnings.push('Some of this Look did not travel, so those parts of yours were kept.');
    }

    setLooks(shelf);
    setNotice(warnings.length ? warnings : [`Applied "${look.name}".`]);
  };

  const remove = (look: Look) => {
    setLooks(looksStorage.remove(look.id));
    setNotice([`Deleted "${look.name}".`]);
  };

  const commitRename = () => {
    if (!renaming) return;
    const look = looks.find(l => l.id === renaming.id);
    if (look) setLooks(looksStorage.upsert({ ...look, name: renaming.value.trim() || look.name }));
    setRenaming(null);
  };

  const exportLook = async (look: Look) => {
    const { file, warnings } = await buildLookFile(look);
    downloadText(JSON.stringify(file), lookFileName(look), 'application/json');
    setNotice(warnings.length ? warnings : [`Exported "${look.name}".`]);
  };

  const pickFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = ''; // so picking the same file twice still fires
    if (!file) return;
    const parsed = parseLookFile(await file.text());
    if (!parsed) {
      setNotice(['That file is not a Look this version can read.']);
      return;
    }
    setNotice([]);
    setPreview(parsed);
  };

  /** Nothing has been written yet at this point. Cancel really does nothing. */
  const applyPreview = async () => {
    if (!preview) return;
    const { look, warnings } = await installLookFile(preview.file);
    setLooks(looksStorage.upsert(look));
    onCustomThemesChanged();
    setPreview(null);
    await apply(look, [...preview.warnings, ...warnings]);
  };

  return (
    <div className="looks">
      <div className="looks__row">
        <input
          className="settings-input looks__name"
          value={name}
          placeholder="Name this look"
          aria-label="Look name"
          maxLength={60}
          onChange={e => setName(e.target.value)}
          onKeyDown={e => { if (e.key === 'Enter') save(); }}
        />
        <button type="button" className="theme-editor__btn theme-editor__save" onClick={save}>
          Save this look
        </button>
        <span className="theme-editor__spacer" />
        <button
          type="button"
          className="theme-editor__btn"
          onClick={() => fileInput.current?.click()}
        >
          <Upload size={13} /> Import a Look
        </button>
        <input
          ref={fileInput}
          type="file"
          accept=".look,.json,application/json"
          aria-label="Import a Look"
          style={{ display: 'none' }}
          onChange={pickFile}
        />
      </div>

      {ordered.length === 0 && (
        <p className="looks__empty">
          Nothing saved yet. A Look keeps your theme, wallpaper, transparency, fonts and
          screensaver together, so you can go back to this one later.
        </p>
      )}

      <div className="looks__grid">
        {ordered.map(look => {
          const colors = swatchFor(look, customThemes);
          const isRestore = look.id === RESTORE_POINT_ID;
          return (
            <div className="look-card" key={look.id} data-restore={isRestore}>
              <button
                type="button"
                className="look-card__apply"
                onClick={() => { void apply(look); }}
                title={`Apply ${look.name}`}
                aria-label={`Apply ${look.name}`}
              >
                <span
                  className="look-card__swatch"
                  aria-hidden="true"
                  style={{ background: colors.paper, borderColor: colors.ink }}
                >
                  <span style={{ width: '64%', height: 2, borderRadius: 1, background: colors.ink, opacity: 0.75 }} />
                  <span style={{ width: '84%', height: 1.5, borderRadius: 1, background: colors.ink, opacity: 0.35 }} />
                  <span style={{ width: 12, height: 2, borderRadius: 1, background: colors.accent }} />
                </span>
                <span className="look-card__name">{look.name}</span>
                <span className="look-card__theme">{themeLabel(look, customThemes)}</span>
              </button>
              <div className="look-card__actions">
                {!isRestore && (
                  <button
                    type="button"
                    aria-label={`Rename ${look.name}`}
                    onClick={() => setRenaming({ id: look.id, value: look.name })}
                  >
                    <Pencil size={12} />
                  </button>
                )}
                <button type="button" aria-label={`Export ${look.name}`} onClick={() => exportLook(look)}>
                  <Download size={12} />
                </button>
                <button type="button" aria-label={`Delete ${look.name}`} onClick={() => remove(look)}>
                  <Trash2 size={12} />
                </button>
              </div>
            </div>
          );
        })}
      </div>

      {renaming && (
        <div className="looks__row">
          <input
            className="settings-input looks__name"
            value={renaming.value}
            aria-label="New name"
            maxLength={60}
            autoFocus
            onChange={e => setRenaming({ ...renaming, value: e.target.value })}
            onKeyDown={e => {
              if (e.key === 'Enter') commitRename();
              if (e.key === 'Escape') setRenaming(null);
            }}
          />
          <button type="button" className="theme-editor__btn theme-editor__save" onClick={commitRename}>
            <Check size={13} /> Rename
          </button>
          <button type="button" className="theme-editor__btn" onClick={() => setRenaming(null)}>
            Cancel
          </button>
        </div>
      )}

      {notice.length > 0 && (
        <ul className="looks__notice" role="status">
          {notice.map(line => <li key={line}>{line}</li>)}
        </ul>
      )}

      {preview && (
        <div className="looks__preview" role="dialog" aria-label="Look preview">
          <p className="looks__preview-title">{preview.file.look.name}</p>
          <p className="looks__preview-line">
            Theme: {themeLabel(preview.file.look, customThemes)}
            {preview.file.look.customTheme ? ' — it comes with this Look' : ''}
          </p>
          {preview.file.assets.background?.kind === 'image' && (
            <img
              className="looks__preview-shot"
              src={preview.file.assets.background.dataUrl}
              alt="The wallpaper this Look brings"
            />
          )}
          {preview.file.assets.background?.kind === 'video' && (
            <p className="looks__preview-line">It brings a video wallpaper.</p>
          )}
          {!preview.file.assets.background && (
            <p className="looks__preview-line">It brings no wallpaper, so yours is kept.</p>
          )}
          {preview.warnings.map(w => <p className="looks__preview-warn" key={w}>{w}</p>)}
          <div className="theme-editor__actions">
            <span className="theme-editor__spacer" />
            <button type="button" className="theme-editor__btn" onClick={() => setPreview(null)}>
              <X size={13} /> Cancel
            </button>
            <button type="button" className="theme-editor__btn theme-editor__save" onClick={applyPreview}>
              Apply this Look
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
