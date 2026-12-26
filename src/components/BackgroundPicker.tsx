import { Fragment, useCallback, useEffect, useRef, useState } from 'react';
import { SHAPES, type ShapeId } from '../services/asciiArt';
import { Link2, Trash2, Upload } from 'lucide-react';
import {
  BG_ACCEPT,
  BG_PRESETS,
  MAX_BG_BLUR,
  capsFrom,
  formatClipLimit,
  isTauriEnv,
  linkedFileUrl,
  parseBackgroundId,
  prefersReducedMotion,
  prepareBackground,
  pickLinkedBackground,
  type BgFit,
  type BgPosition,
} from '../services/backgroundService';
import { backgroundStorage, type BackgroundRecord } from '../services/mediaStorage';
import type { Settings } from '../services/settingsService';

/* v0.8.0 — the wallpaper picker (Settings → Appearance).
 *
 * Lives in its own file rather than inline in SettingsModal: it owns async
 * state (the IndexedDB list, one preview URL per record) that has to be
 * released on unmount, which is awkward inside a 2700-line component. */

const FITS: { value: BgFit; label: string; hint: string }[] = [
  { value: 'cover',   label: 'Fill', hint: 'Crop to fill the window' },
  { value: 'contain', label: 'Fit',  hint: 'Show the whole image' },
  { value: 'tile',    label: 'Tile', hint: 'Repeat at native size' },
];

const POSITION_GRID: BgPosition[] = [
  'top-left', 'top', 'top-right',
  'left', 'center', 'right',
  'bottom-left', 'bottom', 'bottom-right',
];

const SLIDE_SECONDS = [5, 10, 20, 30, 60, 300];

const secondsLabel = (s: number) => (s >= 60 ? `${s / 60} min` : `${s}s`);
const clipLength = (seconds?: number) =>
  seconds && Number.isFinite(seconds) ? `${Math.round(seconds)}s` : 'clip';

type Props = {
  settings: Settings;
  onChange: (patch: Partial<Settings>) => void;
  /**
   * v0.8.1 - render without a section wrapper of its own.
   *
   * Background and Transparency only make sense together: transparency does
   * nothing without a background, and a background is half invisible without
   * transparency. They are one Appearance flow now, so the picker drops its own
   * frame and heading and lets the parent own them.
   */
  embedded?: boolean;
  /** Handlers that fade the Settings panel while a control is being used. */
  peek?: Record<string, unknown>;
};

/*
 * A still frame of each shape, for the picker.
 *
 * The animated presets have no `image`, so their swatches were bare paper and
 * the whole group read as unimplemented. These are not mock-ups: they are the
 * real shape functions at swatch size, so a preview cannot drift from what
 * picking it actually draws.
 *
 * Coarse on purpose. A 96x54 swatch is nine or ten character rows however it
 * is sliced, which is far too few to read a glyph -- what carries at this size
 * is the tonal mass of the ramp, so the grid is chosen to make the silhouette
 * as large as it can be rather than to resolve detail.
 */
const PREVIEW_COLS = 34;
const PREVIEW_ROWS = 12;
/** 4.5px glyphs on a 4.5px line, so a cell is about 0.6 as wide as it is tall. */
const PREVIEW_ASPECT = 0.6;

/** An angle that shows each shape at its most recognisable, not its resting pose. */
const PREVIEW_POSE: Record<ShapeId, [number, number]> = {
  torus: [0.62, 0.90],
  globe: [0.12, 0.55],
  cube: [0.50, 0.62],
  heartbeat: [0.55, 0],
};

/** Cached: the picker re-renders on every settings change and these never vary. */
const previewCache = new Map<ShapeId, string>();

function shapePreview(shape: ShapeId): string {
  const hit = previewCache.get(shape);
  if (hit !== undefined) return hit;
  const [a, b] = PREVIEW_POSE[shape];
  const text = SHAPES[shape](PREVIEW_COLS, PREVIEW_ROWS, a, b, PREVIEW_ASPECT).text;
  previewCache.set(shape, text);
  return text;
}

export function BackgroundPicker({ settings, onChange, embedded, peek }: Props) {
  const [customs, setCustoms] = useState<BackgroundRecord[]>([]);
  const [thumbs, setThumbs] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  // Only the object URLs are ours to revoke; a linked file resolves to an
  // asset:// URL that must be left alone.
  const objectUrls = useRef<string[]>([]);

  const load = useCallback(async () => {
    try {
      const list = await backgroundStorage.list();
      const next: Record<string, string> = {};
      const minted: string[] = [];
      for (const rec of list) {
        // Prefer the poster: it is small, and for a clip it saves spinning up a
        // decoder just to draw a 96px thumbnail.
        const blob = rec.poster ?? rec.blob;
        if (blob) {
          const url = URL.createObjectURL(blob);
          minted.push(url);
          next[rec.id] = url;
        } else if (rec.source === 'linked' && rec.path) {
          try {
            next[rec.id] = await linkedFileUrl(rec.path);
          } catch {
            // File moved, or this is the browser dev build with no asset
            // protocol — the chip falls back to its label with no preview.
          }
        }
      }
      for (const url of objectUrls.current) URL.revokeObjectURL(url);
      objectUrls.current = minted;
      setCustoms(list);
      setThumbs(next);
    } catch (err) {
      console.error('[anamnesis] failed to list wallpapers', err);
      setCustoms([]);
    }
  }, []);

  useEffect(() => {
    void load();
    return () => {
      for (const url of objectUrls.current) URL.revokeObjectURL(url);
      objectUrls.current = [];
    };
  }, [load]);

  const target = parseBackgroundId(settings.background);
  // v0.8.8 - the copy limits are settings now, so the prose below quotes the
  // user's own numbers instead of the constants it used to hardcode.
  const caps = capsFrom(settings);
  const hasBackground = target.kind !== 'none';
  const isSlideshow = target.kind === 'slideshow';
  const patternPreset =
    target.kind === 'preset' && BG_PRESETS.find(p => p.id === target.id)?.size !== undefined;
  const active = target.kind === 'custom' ? customs.find(r => r.id === target.id) : undefined;
  const isVideo = active?.kind === 'video';
  // A clip cannot tile — there is no repeating <video>.
  const fits = isVideo ? FITS.filter(f => f.value !== 'tile') : FITS;
  const reducedMotion = prefersReducedMotion();
  const stills = customs.filter(r => r.kind === 'image');
  const slideIds = settings.slideshowIds ?? [];
  // Anything that moves gets the Play toggle: a clip, a GIF, a slideshow with
  // something to rotate through, or one of the presets that drifts on its own.
  const movingPreset =
    target.kind === 'preset' && BG_PRESETS.find(p => p.id === target.id)?.motion !== undefined;
  const canAnimate = isSlideshow ? slideIds.length > 1 : (!!active?.animated || movingPreset);

  const select = (value: string) => {
    setError(null);
    onChange({ background: value });
  };

  const runPick = async (pick: () => Promise<BackgroundRecord | null>) => {
    setBusy(true);
    setError(null);
    try {
      const rec = await pick();
      if (!rec) return;
      await backgroundStorage.put(rec);
      await load();
      onChange({ background: `custom:${rec.id}` });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not add that file.');
    } finally {
      setBusy(false);
      if (fileRef.current) fileRef.current.value = '';
    }
  };

  const remove = async (rec: BackgroundRecord) => {
    try {
      // For a linked wallpaper this forgets the reference only — the file on
      // disk is the user's, and we never picked it up in the first place.
      await backgroundStorage.delete(rec.id);
      if (settings.background === `custom:${rec.id}`) onChange({ background: 'none' });
      if (slideIds.includes(rec.id)) {
        onChange({ slideshowIds: slideIds.filter(id => id !== rec.id) });
      }
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not remove that wallpaper.');
    }
  };

  const toggleSlide = (id: string) => {
    const next = slideIds.includes(id) ? slideIds.filter(x => x !== id) : [...slideIds, id];
    onChange({ slideshowIds: next });
  };

  const Frame = embedded ? Fragment : 'section';
  const frameProps = embedded ? {} : { className: 'settings-section' };

  return (
    <Frame {...frameProps}>
      {!embedded && (
        <>
          <p className="settings-section-title">Background</p>
          <p className="settings-section-hint">
            A wallpaper behind the whole window. Turn down <strong>Transparency</strong> below
            to let it show through your panels.
          </p>
        </>
      )}

      <div className="bg-grid">
        <button
          type="button"
          className={`bg-chip ${!hasBackground ? 'bg-chip--active' : ''}`}
          onClick={() => select('none')}
          aria-pressed={!hasBackground}
        >
          <span className="bg-chip__swatch bg-chip__swatch--none" aria-hidden="true" />
          <span className="bg-chip__label">None</span>
        </button>

        {stills.length > 0 && (
          <button
            type="button"
            className={`bg-chip ${isSlideshow ? 'bg-chip--active' : ''}`}
            onClick={() => select('slideshow')}
            aria-pressed={isSlideshow}
          >
            <span className="bg-chip__swatch bg-chip__swatch--stack" aria-hidden="true" />
            <span className="bg-chip__label">Slideshow</span>
          </button>
        )}

      </div>

      {/* Each group owns its own grid and sits beside the one above, never
          inside it. Nested, a group became a single grid cell: its chips
          stacked into one narrow column and the None and Slideshow chips
          stretched to match the tallest column. */}
      {(['pattern', 'wash', 'motion', 'animated'] as const).map(group => {
        const presetsInGroup = BG_PRESETS.filter(p => p.group === group);
        // "Animated" is its own heading rather than more of "Moving" on
        // purpose: these run a render loop instead of a compositor transform,
        // and that is a real difference in what the app is doing while you
        // write, not a stylistic one.
        const label = group === 'pattern' ? 'Patterns'
          : group === 'wash' ? 'Washes'
          : group === 'motion' ? 'Moving'
          : 'Animated';
        return (
          <div key={group} className="bg-preset-group">
            <p className="bg-preset-group__label">{label}</p>
            <div className="bg-grid">
              {presetsInGroup.map(preset => {
                const on = settings.background === `preset:${preset.id}`;
                return (
                  <button
                    type="button"
                    key={preset.id}
                    className={`bg-chip ${on ? 'bg-chip--active' : ''}`}
                    onClick={() => select(`preset:${preset.id}`)}
                    aria-pressed={on}
                  >
                    <span
                      className="bg-chip__swatch"
                      aria-hidden="true"
                      style={{
                        backgroundImage: preset.image === 'none'
                          ? (preset.preview ?? 'none')
                          : preset.image,
                        backgroundSize: preset.size ?? 'cover',
                        backgroundRepeat: preset.repeat ?? 'no-repeat',
                      }}
                    >
                      {preset.shape && (
                        <pre className="bg-chip__ascii">{shapePreview(preset.shape)}</pre>
                      )}
                    </span>
                    <span className="bg-chip__label">{preset.label}</span>
                  </button>
                );
              })}
            </div>
          </div>
        );
      })}

      {customs.length > 0 && (
        <div className="bg-preset-group">
          <p className="bg-preset-group__label">Yours</p>
          <div className="bg-grid">
            {customs.map(rec => {
          const on = settings.background === `custom:${rec.id}`;
          return (
            <div key={rec.id} className={`bg-chip bg-chip--custom ${on ? 'bg-chip--active' : ''}`}>
              <button
                type="button"
                className="bg-chip__pick"
                onClick={() => select(`custom:${rec.id}`)}
                aria-pressed={on}
                title={rec.source === 'linked' ? rec.path : `${rec.name} · ${rec.width}×${rec.height}`}
              >
                <span
                  className="bg-chip__swatch"
                  aria-hidden="true"
                  style={thumbs[rec.id]
                    ? { backgroundImage: `url("${thumbs[rec.id]}")`, backgroundSize: 'cover' }
                    : undefined}
                />
                <span className="bg-chip__label">{rec.name}</span>
              </button>
              <span className="bg-chip__tags" aria-hidden="true">
                {rec.source === 'linked' && <span className="bg-chip__badge">link</span>}
                {rec.animated && (
                  <span className="bg-chip__badge">
                    {rec.kind === 'video' ? clipLength(rec.duration) : 'gif'}
                  </span>
                )}
              </span>
              <button
                type="button"
                className="bg-chip__delete"
                onClick={() => void remove(rec)}
                title={rec.source === 'linked' ? 'Forget this file (the file itself stays)' : 'Remove wallpaper'}
                aria-label={`Remove ${rec.name}`}
              >
                <Trash2 size={13} />
              </button>
              </div>
            );
          })}
          </div>
        </div>
      )}

      <div className="settings-row settings-row--wrap">
        <div className="settings-row__label">
          <span>Add your own</span>
          <small>
            <strong>Link</strong> uses the file where it already is. Nothing is copied and
            there is no size limit. <strong>Copy in</strong> keeps it inside the app: stills
            up to {caps.imageMB > 0 ? `${caps.imageMB} MB` : 'any size'}, clips up to{' '}
            {caps.clipMB > 0 ? `${caps.clipMB} MB` : 'any size'} and{' '}
            {formatClipLimit(caps.clipSeconds)} long.
            Change any of these in Settings.
          </small>
        </div>
        <div className="settings-row__actions">
          <input
            ref={fileRef}
            type="file"
            accept={BG_ACCEPT}
            style={{ display: 'none' }}
            onChange={e => {
              const file = e.target.files?.[0];
              if (file) void runPick(() => prepareBackground(file, caps));
            }}
            aria-label="Choose a wallpaper image or clip"
          />
          {isTauriEnv() && (
            <button
              type="button"
              className="font-size-btn font-size-btn--wide"
              disabled={busy}
              onClick={() => void runPick(() => pickLinkedBackground(caps))}
            >
              <Link2 size={13} />
              Link
            </button>
          )}
          <button
            type="button"
            className="font-size-btn font-size-btn--wide"
            disabled={busy}
            onClick={() => fileRef.current?.click()}
          >
            <Upload size={13} />
            {busy ? 'Adding…' : 'Copy in'}
          </button>
        </div>
      </div>

      {error && (
        <p className="settings-section-hint" style={{ color: 'var(--danger-text)' }} role="alert">
          {error}
        </p>
      )}

      {isSlideshow && (
        <>
          <div className="settings-row settings-row--wrap">
            <div className="settings-row__label">
              <span>In the rotation</span>
              <small>
                {slideIds.length === 0
                  ? 'Pick at least one still. Clips are left out to keep this light.'
                  : `${slideIds.length} of ${stills.length} selected`}
              </small>
            </div>
            <div className="bg-slide-list">
              {stills.map(rec => {
                const on = slideIds.includes(rec.id);
                return (
                  <button
                    type="button"
                    key={rec.id}
                    className={`bg-slide-item ${on ? 'bg-slide-item--on' : ''}`}
                    onClick={() => toggleSlide(rec.id)}
                    aria-pressed={on}
                    title={rec.name}
                  >
                    <span
                      className="bg-slide-item__thumb"
                      aria-hidden="true"
                      style={thumbs[rec.id] ? { backgroundImage: `url("${thumbs[rec.id]}")` } : undefined}
                    />
                  </button>
                );
              })}
            </div>
          </div>

          <div className="settings-row">
            <div className="settings-row__label">
              <span>Each slide lasts</span>
              <small>Crossfades to the next one</small>
            </div>
            <select
              className="settings-select"
              value={settings.slideshowSeconds ?? 20}
              onChange={e => onChange({ slideshowSeconds: parseInt(e.target.value, 10) })}
              aria-label="Seconds per slide"
            >
              {SLIDE_SECONDS.map(s => (
                <option key={s} value={s}>{secondsLabel(s)}</option>
              ))}
            </select>
          </div>
        </>
      )}

      {hasBackground && !patternPreset && !isSlideshow && (
        <>
          <div className="settings-row">
            <div className="settings-row__label">
              <span>Fit</span>
              <small>{FITS.find(f => f.value === (settings.bgFit || 'cover'))?.hint}</small>
            </div>
            <div className="font-size-group">
              {fits.map(f => (
                <button
                  type="button"
                  key={f.value}
                  className="font-size-btn font-size-btn--wide"
                  data-active={(settings.bgFit || 'cover') === f.value}
                  onClick={() => onChange({ bgFit: f.value })}
                >
                  {f.label}
                </button>
              ))}
            </div>
          </div>

          {settings.bgFit !== 'tile' && (
            <div className="settings-row">
              <div className="settings-row__label">
                <span>Position</span>
                <small>Which part of the image stays in view</small>
              </div>
              <div className="bg-pos-grid" role="group" aria-label="Background position">
                {POSITION_GRID.map(pos => (
                  <button
                    type="button"
                    key={pos}
                    className={`bg-pos-cell ${(settings.bgPosition || 'center') === pos ? 'bg-pos-cell--active' : ''}`}
                    onClick={() => onChange({ bgPosition: pos })}
                    aria-label={pos.replace('-', ' ')}
                    aria-pressed={(settings.bgPosition || 'center') === pos}
                  />
                ))}
              </div>
            </div>
          )}
        </>
      )}

      {canAnimate && (
        <div className="settings-row">
          <div className="settings-row__label">
            <span>{isSlideshow ? 'Rotate slides' : 'Play animation'}</span>
            <small>
              {reducedMotion
                ? 'Held on one frame. Your system is set to reduce motion.'
                : isSlideshow
                  ? 'Turn off to stay on the first slide.'
                  : movingPreset
                    ? 'Turn off to hold it still.'
                    : 'Off shows one frame and runs no video at all.'}
            </small>
          </div>
          <button
            type="button"
            className="settings-toggle"
            role="switch"
            aria-checked={settings.bgMotion !== false && !reducedMotion}
            data-active={settings.bgMotion !== false && !reducedMotion}
            disabled={reducedMotion}
            onClick={() => onChange({ bgMotion: settings.bgMotion === false })}
            aria-label={isSlideshow ? 'Rotate slides' : 'Play animation'}
          />
        </div>
      )}

      {hasBackground && (
        <>
          <div className="settings-row">
            <div className="settings-row__label">
              <span>Dim</span>
              <small>Tone it down behind your text &middot; {settings.bgDim ?? 0}%</small>
            </div>
            <input
              type="range"
              className="settings-range" {...peek}
              min="0"
              max="100"
              step="1"
              value={settings.bgDim ?? 0}
              onChange={e => onChange({ bgDim: parseInt(e.target.value, 10) })}
            />
          </div>

          <div className="settings-row">
            <div className="settings-row__label">
              <span>Blur</span>
              <small>Soften a busy image &middot; {settings.bgBlur ?? 0}px</small>
            </div>
            <input
              type="range"
              className="settings-range" {...peek}
              min="0"
              max={MAX_BG_BLUR}
              step="1"
              value={settings.bgBlur ?? 0}
              onChange={e => onChange({ bgBlur: parseInt(e.target.value, 10) })}
            />
          </div>
        </>
      )}
    </Frame>
  );
}
