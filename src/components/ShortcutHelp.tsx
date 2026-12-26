// ─────────────────────────────────────────────────────────────────────────────
// Keyboard-shortcut cheat sheet (opened with Ctrl/Cmd-/). Discoverability for the
// editor's keymap + slash menu. Only lists shortcuts that are actually bound.
// ─────────────────────────────────────────────────────────────────────────────

import { X } from 'lucide-react';

const GROUPS: { title: string; items: [string, string][] }[] = [
  {
    title: 'Formatting',
    items: [
      ['Bold', 'Ctrl B'],
      ['Italic', 'Ctrl I'],
      ['Underline', 'Ctrl U'],
      ['Strikethrough', 'Ctrl Shift S'],
      ['Highlight', 'Ctrl Shift H'],
      ['Inline code', 'Ctrl E'],
    ],
  },
  {
    title: 'Blocks',
    items: [
      ['Heading 1 / 2 / 3', 'Ctrl Alt 1/2/3'],
      ['Bulleted list', 'Ctrl Shift 8'],
      ['Numbered list', 'Ctrl Shift 7'],
      ['Task list', 'Ctrl Shift 9'],
      ['Quote', 'Ctrl Shift B'],
      ['Code block', 'Ctrl Alt C'],
      ['Insert menu', '/'],
    ],
  },
  {
    title: 'Editing',
    items: [
      ['Undo', 'Ctrl Z'],
      ['Redo', 'Ctrl Shift Z'],
      ['Find & replace', 'Ctrl F'],
      ['Select all', 'Ctrl A'],
      ['This help', 'Ctrl /'],
    ],
  },
  {
    title: 'Links & media',
    items: [
      ['Link selection', 'Ctrl Shift K'],
      ['Footnote', 'Ctrl Alt F'],
      ['Search your diary', 'Ctrl K'],
      ['Open annotated image', 'Alt Enter'],
      ['Open image full size', 'Ctrl Click'],
    ],
  },
];

export function ShortcutHelp({ onClose }: { onClose: () => void }) {
  return (
    <div className="shortcut-help__backdrop" onClick={onClose}>
      <div
        className="shortcut-help"
        onClick={e => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-label="Keyboard shortcuts"
      >
        <div className="shortcut-help__head">
          <span>Keyboard shortcuts</span>
          <button type="button" className="shortcut-help__close" onClick={onClose} aria-label="Close">
            <X size={16} />
          </button>
        </div>
        <div className="shortcut-help__grid">
          {GROUPS.map(g => (
            <div key={g.title} className="shortcut-help__group">
              <p className="shortcut-help__title">{g.title}</p>
              {g.items.map(([label, keys]) => (
                <div key={label} className="shortcut-help__row">
                  <span>{label}</span>
                  <kbd className="shortcut-help__keys">{keys}</kbd>
                </div>
              ))}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
