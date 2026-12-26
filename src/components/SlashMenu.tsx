// ─────────────────────────────────────────────────────────────────────────────
// v0.7.6 — slash menu. Typing "/" at the start of an empty paragraph
// opens an insert menu (headings, lists, table, divider, quote, code, media).
// Dependency-free: a positioned React overlay driven by RichEditor, which owns
// the trigger detection and keyboard handling. Selecting a command removes the
// "/query" and runs it.
// ─────────────────────────────────────────────────────────────────────────────

import { useEffect, useRef, type ReactNode } from 'react';
import type { Editor } from '@tiptap/react';
import {
  Heading1, Heading2, Heading3, List, ListOrdered, ListChecks,
  Quote, Minus, Table as TableIcon, Code, Lightbulb, ChevronRight, CalendarDays, Clock, Image as ImageIcon, Asterisk,
} from 'lucide-react';

export type SlashCommand = {
  id: string;
  label: string;
  hint: string;
  icon: ReactNode;
  keywords: string[];
  /** Run the command. `image` is special-cased by RichEditor (opens the picker). */
  run: (editor: Editor) => void;
};

export const SLASH_COMMANDS: SlashCommand[] = [
  { id: 'h1', label: 'Heading 1', hint: 'Big section heading', icon: <Heading1 size={15} />, keywords: ['h1', 'title', 'heading'], run: e => e.chain().focus().toggleHeading({ level: 1 }).run() },
  { id: 'h2', label: 'Heading 2', hint: 'Medium heading', icon: <Heading2 size={15} />, keywords: ['h2', 'heading', 'subtitle'], run: e => e.chain().focus().toggleHeading({ level: 2 }).run() },
  { id: 'h3', label: 'Heading 3', hint: 'Small heading', icon: <Heading3 size={15} />, keywords: ['h3', 'heading'], run: e => e.chain().focus().toggleHeading({ level: 3 }).run() },
  { id: 'bullet', label: 'Bulleted list', hint: 'Simple bullet list', icon: <List size={15} />, keywords: ['bullet', 'unordered', 'ul', 'list'], run: e => e.chain().focus().toggleBulletList().run() },
  { id: 'ordered', label: 'Numbered list', hint: 'Ordered 1. 2. 3.', icon: <ListOrdered size={15} />, keywords: ['number', 'ordered', 'ol', 'list'], run: e => e.chain().focus().toggleOrderedList().run() },
  { id: 'task', label: 'Task list', hint: 'Checkable to-dos', icon: <ListChecks size={15} />, keywords: ['task', 'todo', 'check', 'list'], run: e => e.chain().focus().toggleTaskList().run() },
  { id: 'quote', label: 'Quote', hint: 'Block quote', icon: <Quote size={15} />, keywords: ['quote', 'blockquote', 'cite'], run: e => e.chain().focus().toggleBlockquote().run() },
  { id: 'divider', label: 'Divider', hint: 'Horizontal rule', icon: <Minus size={15} />, keywords: ['divider', 'hr', 'rule', 'line', 'separator'], run: e => e.chain().focus().setHorizontalRule().run() },
  { id: 'table', label: 'Table', hint: '3×3 with header', icon: <TableIcon size={15} />, keywords: ['table', 'grid'], run: e => e.chain().focus().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run() },
  { id: 'code', label: 'Code block', hint: 'Monospace block', icon: <Code size={15} />, keywords: ['code', 'pre', 'monospace'], run: e => e.chain().focus().toggleCodeBlock().run() },
  { id: 'footnote', label: 'Footnote', hint: 'An aside that does not interrupt the line', icon: <Asterisk size={15} />, keywords: ['footnote', 'note', 'aside', 'reference'], run: e => e.chain().focus().insertFootnote('').run() },
  { id: 'image', label: 'Image / Video', hint: 'Place media in writing', icon: <ImageIcon size={15} />, keywords: ['image', 'media', 'photo', 'picture', 'video', 'gif', 'embed'], run: () => { /* special-cased by RichEditor → opens the file picker */ } },
  { id: 'callout', label: 'Callout', hint: 'Highlighted panel', icon: <Lightbulb size={15} />, keywords: ['callout', 'note', 'info', 'tip', 'panel'], run: e => e.chain().focus().wrapIn('callout').run() },
  { id: 'toggle', label: 'Toggle list', hint: 'Collapsible section', icon: <ChevronRight size={15} />, keywords: ['toggle', 'collapse', 'collapsible', 'details', 'accordion'], run: e => e.chain().focus().wrapIn('toggle').run() },
  { id: 'date', label: 'Date', hint: "Insert today's date", icon: <CalendarDays size={15} />, keywords: ['date', 'today', 'day'], run: e => e.chain().focus().insertContent(new Date().toLocaleDateString(undefined, { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' })).run() },
  { id: 'time', label: 'Time', hint: 'Insert the current time', icon: <Clock size={15} />, keywords: ['time', 'now', 'clock'], run: e => e.chain().focus().insertContent(new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })).run() },
];

export function filterSlashCommands(query: string): SlashCommand[] {
  const q = query.trim().toLowerCase();
  if (!q) return SLASH_COMMANDS;
  return SLASH_COMMANDS.filter(c =>
    c.label.toLowerCase().includes(q) || c.keywords.some(k => k.startsWith(q) || k.includes(q)),
  );
}

type SlashMenuProps = {
  items: SlashCommand[];
  index: number;
  left: number;
  top: number;
  onPick: (cmd: SlashCommand) => void;
  onHoverIndex: (i: number) => void;
};

export function SlashMenu({ items, index, left, top, onPick, onHoverIndex }: SlashMenuProps) {
  const activeRef = useRef<HTMLButtonElement | null>(null);

  /*
   * v0.8.8 - keep the highlighted command on screen.
   *
   * The menu is capped at 300px and scrolls, and sixteen commands are roughly
   * 540px, so the arrow keys used to walk the selection straight out of view.
   * The keys always worked; there was simply nothing to see, which reads as
   * the menu ignoring the keyboard.
   *
   * `block: 'nearest'` scrolls the least that works and leaves an item that is
   * already fully visible alone. That is what keeps the mouse out of a fight
   * with the list: hovering sets the index too, and a hovered item is by
   * definition already in view, so this does nothing on that path.
   *
   * `items` is a dependency as well as `index`, because typing narrows the
   * list and resets the index to 0 — when it was already 0 the index alone
   * would not change and the container would stay scrolled where the longer
   * list left it.
   */
  useEffect(() => {
    activeRef.current?.scrollIntoView({ block: 'nearest' });
  }, [index, items]);

  if (items.length === 0) return null;
  return (
    <div className="slash-menu" style={{ position: 'fixed', left, top }} role="listbox" aria-label="Insert block">
      {items.map((cmd, i) => (
        <button
          key={cmd.id}
          ref={i === index ? activeRef : undefined}
          type="button"
          role="option"
          aria-selected={i === index}
          className={`slash-menu__item${i === index ? ' is-active' : ''}`}
          onMouseEnter={() => onHoverIndex(i)}
          onMouseDown={e => { e.preventDefault(); onPick(cmd); }}
        >
          <span className="slash-menu__icon">{cmd.icon}</span>
          <span className="slash-menu__text">
            <span className="slash-menu__label">{cmd.label}</span>
            <span className="slash-menu__hint">{cmd.hint}</span>
          </span>
        </button>
      ))}
    </div>
  );
}
