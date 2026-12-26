/**
 * v0.8.3 - the custom theme editor.
 *
 * Three colours and a base. Everything else is derived (see
 * services/customTheme.ts) or inherited from the base theme's stylesheet block.
 *
 * The contrast readout uses the same maths the theme audit runs across all
 * forty-seven built-ins. It reports and never refuses: this is a diary nobody
 * else has to read, and the choice was deliberately left with the user.
 */
import { Trash2 } from 'lucide-react';
import {
  contrastReport, rebaseCustomTheme, type CustomTheme, type CustomThemeInput,
} from '../services/customTheme';
import { THEMES } from '../services/themeService';

type Draft = CustomThemeInput & { id?: string; name: string };

type Props = {
  draft: Draft;
  customThemes: CustomTheme[];
  onDraft: (d: Draft) => void;
  onSave: () => void;
  onCancel: () => void;
  onDelete?: () => void;
  onEditExisting: (id: string) => void;
};

const FIELDS: { key: 'paper' | 'ink' | 'accent'; label: string; hint: string }[] = [
  { key: 'paper', label: 'Paper', hint: 'The surface you write on.' },
  { key: 'ink', label: 'Ink', hint: 'Your words.' },
  { key: 'accent', label: 'Accent', hint: 'Highlights, buttons and the visualiser. Replaces the diary colour while this theme is on.' },
];

export function ThemeEditor({ draft, customThemes, onDraft, onSave, onCancel, onDelete, onEditExisting }: Props) {
  const report = contrastReport(draft.ink, draft.paper);
  const rows: { label: string; value: number; ok: boolean }[] = [
    { label: 'Your words', value: report.ink, ok: report.inkOk },
    { label: 'Labels and dates', value: report.muted, ok: report.mutedOk },
    { label: 'Hints and placeholders', value: report.faint, ok: report.faintOk },
  ];

  return (
    <div className="theme-editor">
      <div className="settings-row">
        <div className="settings-row__label">
          <span>Name</span>
          <small>What it will be called in the list above.</small>
        </div>
        <input
          className="settings-input"
          value={draft.name}
          placeholder="My theme"
          aria-label="Theme name"
          onChange={e => onDraft({ ...draft, name: e.target.value })}
        />
      </div>

      <div className="settings-row">
        <div className="settings-row__label">
          <span>Based on</span>
          <small>Everything you do not choose comes from here. Switching keeps the colours you picked.</small>
        </div>
        <select
          className="settings-select"
          aria-label="Based on"
          value={draft.base}
          onChange={e => {
            const to = THEMES.find(t => t.id === e.target.value);
            if (!to) return;
            // Colours you picked survive the switch; only the inherited half
            // moves. A saved theme keeps all three, since every one of them was
            // settled when it was saved, and so does one whose base is not a
            // theme any more: there is nothing to compare against, and the
            // switch has to work anyway. See rebaseCustomTheme.
            const from = THEMES.find(t => t.id === draft.base) ?? null;
            onDraft({ ...draft, ...rebaseCustomTheme(draft, from?.colors ?? null, to, !!draft.id) });
          }}
        >
          {THEMES.map(t => <option key={t.id} value={t.id}>{t.label}</option>)}
        </select>
      </div>

      {FIELDS.map(f => (
        <div className="settings-row" key={f.key}>
          <div className="settings-row__label">
            <span>{f.label}</span>
            <small>{f.hint}</small>
          </div>
          <div className="settings-row__pair">
            <input
              type="color"
              className="settings-color"
              value={draft[f.key]}
              aria-label={f.label}
              onChange={e => onDraft({ ...draft, [f.key]: e.target.value })}
            />
          </div>
        </div>
      ))}

      <div className="theme-editor__contrast">
        <p className="theme-editor__contrast-title">How readable this is</p>
        {rows.map(r => (
          <div className="theme-editor__reading" key={r.label}>
            <span>{r.label}</span>
            <strong data-ok={r.ok}>{r.value.toFixed(1)} to 1</strong>
          </div>
        ))}
        <p className="theme-editor__note">
          Comfortable reading starts around 4.5 to 1, and 3 to 1 for the faintest text.
          Nothing here stops you: it is your diary.
        </p>
      </div>

      <div className="theme-editor__actions">
        {onDelete && (
          <button type="button" className="theme-editor__delete" onClick={onDelete}>
            <Trash2 size={14} /> Delete
          </button>
        )}
        {customThemes.length > 0 && !draft.id && (
          <select
            className="settings-select"
            aria-label="Edit an existing theme"
            value=""
            onChange={e => e.target.value && onEditExisting(e.target.value)}
          >
            <option value="">Edit one of yours</option>
            {customThemes.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}
          </select>
        )}
        <span className="theme-editor__spacer" />
        <button type="button" className="theme-editor__btn" onClick={onCancel}>Cancel</button>
        <button type="button" className="theme-editor__btn theme-editor__save" onClick={onSave}>
          {draft.id ? 'Save changes' : 'Save theme'}
        </button>
      </div>
    </div>
  );
}
