// ─────────────────────────────────────────────────────────────────────────────
// v0.7.4 — command-driven Word-like toolbar for the TipTap RichEditor.
// Re-renders with the editor (useEditor lives in the parent), so active states
// reflect the current selection.
// ─────────────────────────────────────────────────────────────────────────────

import {
  Bold, Italic, Underline, Strikethrough, List, ListOrdered, ListChecks,
  Quote, Link as LinkIcon, Highlighter, Palette, Table as TableIcon,
  AlignLeft, AlignCenter, AlignRight, AlignJustify, Subscript as SubIcon,
  Superscript as SupIcon, Undo2, Redo2, Code, Trash2, Image as ImageIcon, Asterisk,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { Editor } from '@tiptap/react';
import { COLOR_HEX } from '../document/colorMarkers';

const SWATCHES = Object.entries(COLOR_HEX).map(([id, hex]) => ({ id, hex }));

const FONT_FAMILIES: { label: string; value: string }[] = [
  { label: 'Default', value: '' },
  { label: 'Serif', value: 'Georgia, Cambria, serif' },
  { label: 'Sans', value: '"Aptos", "Segoe UI", system-ui, sans-serif' },
  { label: 'Mono', value: '"Cascadia Code", "Consolas", monospace' },
  { label: 'Arial', value: 'Arial, Helvetica, sans-serif' },
  { label: 'Times', value: '"Times New Roman", Times, serif' },
];

const FONT_SIZES = ['', '12px', '14px', '16px', '18px', '20px', '24px', '30px', '36px'];

interface Props {
  editor: Editor | null;
  /** v0.7.7 — open the media picker to attach an image to the selection (or
   *  insert a named reference). Omitted when inline media isn't available. */
  onInsertMedia?: () => void;
}

export function RichFormattingToolbar({ editor, onInsertMedia }: Props) {
  const [colorOpen, setColorOpen] = useState(false);
  const [hlOpen, setHlOpen] = useState(false);
  const colorWrap = useRef<HTMLDivElement>(null);
  const hlWrap = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!colorOpen && !hlOpen) return;
    const handler = (e: MouseEvent) => {
      if (colorWrap.current && !colorWrap.current.contains(e.target as Node)) setColorOpen(false);
      if (hlWrap.current && !hlWrap.current.contains(e.target as Node)) setHlOpen(false);
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, [colorOpen, hlOpen]);

  if (!editor || editor.isDestroyed) return <div className="formatting-toolbar" aria-hidden />;

  const chain = () => editor.chain().focus();
  const Btn = ({ on, active, title, children, disabled }: {
    on: () => void; active?: boolean; title: string; children: React.ReactNode; disabled?: boolean;
  }) => (
    <button
      type="button"
      className={`formatting-btn${active ? ' formatting-btn--active' : ''}`}
      onMouseDown={e => e.preventDefault()}
      onClick={on}
      title={title}
      aria-label={title}
      aria-pressed={active}
      disabled={disabled}
    >
      {children}
    </button>
  );
  const Sep = () => <div className="formatting-separator" />;

  const headingValue =
    editor.isActive('heading', { level: 1 }) ? 'h1' :
    editor.isActive('heading', { level: 2 }) ? 'h2' :
    editor.isActive('heading', { level: 3 }) ? 'h3' : 'p';

  const setLink = () => {
    const prev = editor.getAttributes('link').href as string | undefined;
    const url = window.prompt('Link URL', prev ?? 'https://');
    if (url === null) return;
    if (url === '') { chain().extendMarkRange('link').unsetLink().run(); return; }
    chain().extendMarkRange('link').setLink({ href: url }).run();
  };

  // v0.7.5: table edge cases. Deleting the last row or column would
  // otherwise leave a degenerate/empty table — instead remove the whole table.
  const tableDims = (): { rows: number; cols: number } | null => {
    const { $from } = editor.state.selection;
    for (let d = $from.depth; d > 0; d--) {
      const node = $from.node(d);
      if (node.type.name === 'table') {
        return { rows: node.childCount, cols: node.firstChild?.childCount ?? 0 };
      }
    }
    return null;
  };
  const smartDeleteRow = () => {
    const d = tableDims();
    if (d && d.rows <= 1) chain().deleteTable().run();
    else chain().deleteRow().run();
  };
  const smartDeleteColumn = () => {
    const d = tableDims();
    if (d && d.cols <= 1) chain().deleteTable().run();
    else chain().deleteColumn().run();
  };

  return (
    <div className="formatting-toolbar">
      {/* Block type */}
      <select
        className="formatting-select"
        value={headingValue}
        onMouseDown={e => e.stopPropagation()}
        onChange={e => {
          const v = e.target.value;
          if (v === 'p') chain().setParagraph().run();
          else chain().toggleHeading({ level: Number(v[1]) as 1 | 2 | 3 }).run();
        }}
        title="Paragraph style"
        aria-label="Paragraph style"
      >
        <option value="p">Body</option>
        <option value="h1">Heading 1</option>
        <option value="h2">Heading 2</option>
        <option value="h3">Heading 3</option>
      </select>

      {/* Font family */}
      <select
        className="formatting-select"
        value={(editor.getAttributes('textStyle').fontFamily as string) ?? ''}
        onChange={e => {
          const v = e.target.value;
          if (v) chain().setFontFamily(v).run(); else chain().unsetFontFamily().run();
        }}
        title="Font"
        aria-label="Font family"
      >
        {FONT_FAMILIES.map(f => <option key={f.label} value={f.value}>{f.label}</option>)}
      </select>

      {/* Font size */}
      <select
        className="formatting-select formatting-select--narrow"
        value={(editor.getAttributes('textStyle').fontSize as string) ?? ''}
        onChange={e => {
          const v = e.target.value;
          if (v) chain().setFontSize(v).run(); else chain().unsetFontSize().run();
        }}
        title="Font size"
        aria-label="Font size"
      >
        {FONT_SIZES.map(s => <option key={s || 'def'} value={s}>{s || 'Size'}</option>)}
      </select>

      <Sep />

      <Btn on={() => chain().toggleBold().run()} active={editor.isActive('bold')} title="Bold"><Bold size={14} /></Btn>
      <Btn on={() => chain().toggleItalic().run()} active={editor.isActive('italic')} title="Italic"><Italic size={14} /></Btn>
      <Btn on={() => chain().toggleUnderline().run()} active={editor.isActive('underline')} title="Underline"><Underline size={14} /></Btn>
      <Btn on={() => chain().toggleStrike().run()} active={editor.isActive('strike')} title="Strikethrough"><Strikethrough size={14} /></Btn>

      {/* Text color */}
      <div ref={colorWrap} style={{ position: 'relative' }}>
        <Btn on={() => { setColorOpen(o => !o); setHlOpen(false); }} active={colorOpen} title="Text color"><Palette size={14} /></Btn>
        {colorOpen && (
          <div className="color-picker-popover">
            {SWATCHES.map(c => (
              <button key={c.id} type="button" className="color-picker-swatch" style={{ background: c.hex }}
                onMouseDown={e => e.preventDefault()}
                onClick={() => { chain().setColor(c.hex).run(); setColorOpen(false); }}
                title={c.id} aria-label={`Text color ${c.id}`} />
            ))}
            <button type="button" className="color-picker-clear"
              onMouseDown={e => e.preventDefault()}
              onClick={() => { chain().unsetColor().run(); setColorOpen(false); }}>Clear</button>
          </div>
        )}
      </div>

      {/* Highlight */}
      <div ref={hlWrap} style={{ position: 'relative' }}>
        <Btn on={() => { setHlOpen(o => !o); setColorOpen(false); }} active={editor.isActive('highlight')} title="Highlight"><Highlighter size={14} /></Btn>
        {hlOpen && (
          <div className="color-picker-popover">
            {SWATCHES.map(c => (
              <button key={c.id} type="button" className="color-picker-swatch" style={{ background: c.hex }}
                onMouseDown={e => e.preventDefault()}
                onClick={() => { chain().toggleHighlight({ color: c.hex }).run(); setHlOpen(false); }}
                title={c.id} aria-label={`Highlight ${c.id}`} />
            ))}
            <button type="button" className="color-picker-clear"
              onMouseDown={e => e.preventDefault()}
              onClick={() => { chain().unsetHighlight().run(); setHlOpen(false); }}>Clear</button>
          </div>
        )}
      </div>

      <Sep />

      <Btn on={() => chain().toggleBulletList().run()} active={editor.isActive('bulletList')} title="Bullet list"><List size={14} /></Btn>
      <Btn on={() => chain().toggleOrderedList().run()} active={editor.isActive('orderedList')} title="Numbered list"><ListOrdered size={14} /></Btn>
      <Btn on={() => chain().toggleTaskList().run()} active={editor.isActive('taskList')} title="Task list"><ListChecks size={14} /></Btn>
      <Btn on={() => chain().toggleBlockquote().run()} active={editor.isActive('blockquote')} title="Quote"><Quote size={14} /></Btn>
      <Btn on={() => chain().toggleCodeBlock().run()} active={editor.isActive('codeBlock')} title="Code block"><Code size={14} /></Btn>

      <Sep />

      <Btn on={() => chain().setTextAlign('left').run()} active={editor.isActive({ textAlign: 'left' })} title="Align left"><AlignLeft size={14} /></Btn>
      <Btn on={() => chain().setTextAlign('center').run()} active={editor.isActive({ textAlign: 'center' })} title="Align center"><AlignCenter size={14} /></Btn>
      <Btn on={() => chain().setTextAlign('right').run()} active={editor.isActive({ textAlign: 'right' })} title="Align right"><AlignRight size={14} /></Btn>
      <Btn on={() => chain().setTextAlign('justify').run()} active={editor.isActive({ textAlign: 'justify' })} title="Justify"><AlignJustify size={14} /></Btn>

      <Sep />

      <Btn on={() => chain().toggleSubscript().run()} active={editor.isActive('subscript')} title="Subscript"><SubIcon size={14} /></Btn>
      <Btn on={() => chain().toggleSuperscript().run()} active={editor.isActive('superscript')} title="Superscript"><SupIcon size={14} /></Btn>
      {/* v0.8.5 - a footnote belongs at the end of a phrase, which is exactly
          where the slash menu cannot be reached: it only opens at the start of
          a paragraph. So the button is the way in. */}
      <Btn
        on={() => chain().insertFootnote('').run()}
        active={editor.isActive('footnote')}
        title="Footnote (Ctrl+Alt+F)"
      ><Asterisk size={14} /></Btn>

      <Sep />

      <Btn on={setLink} active={editor.isActive('link')} title="Insert link"><LinkIcon size={14} /></Btn>
      <Btn on={() => chain().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run()} title="Insert table"><TableIcon size={14} /></Btn>
      {onInsertMedia && (
          <Btn on={onInsertMedia} title="Attach image to selected text or insert image at caret"><ImageIcon size={14} /></Btn>
      )}

      {/* Table controls, only while the caret is inside a table */}
      {editor.isActive('table') && (
        <>
          <Sep />
          {([
            ['Add row below',    () => chain().addRowAfter().run(),     '+Row'],
            ['Delete row',       smartDeleteRow,                        '−Row'],
            ['Add column right', () => chain().addColumnAfter().run(),  '+Col'],
            ['Delete column',    smartDeleteColumn,                     '−Col'],
            ['Toggle header row',() => chain().toggleHeaderRow().run(), 'Header'],
          ] as [string, () => void, string][]).map(([title, on, label]) => (
            <button
              key={title}
              type="button"
              className="formatting-btn formatting-btn--text"
              onMouseDown={e => e.preventDefault()}
              onClick={on}
              title={title}
              aria-label={title}
            >
              {label}
            </button>
          ))}
          <Btn on={() => chain().deleteTable().run()} title="Delete table"><Trash2 size={14} /></Btn>
        </>
      )}

      <Sep />

      <Btn on={() => chain().undo().run()} disabled={!editor.can().undo()} title="Undo"><Undo2 size={14} /></Btn>
      <Btn on={() => chain().redo().run()} disabled={!editor.can().redo()} title="Redo"><Redo2 size={14} /></Btn>
    </div>
  );
}
