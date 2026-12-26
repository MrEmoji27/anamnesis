// ─────────────────────────────────────────────────────────────────────────────
// Selection bubble — a small formatting toolbar that floats next to highlighted
// text, so common marks are one click away without reaching for the top toolbar.
// Mirrors the inline marks; block formatting stays in the top toolbar / slash menu.
// ─────────────────────────────────────────────────────────────────────────────

import { BubbleMenu } from '@tiptap/react/menus';
import type { Editor } from '@tiptap/react';
import { TextSelection } from '@tiptap/pm/state';
import { Bold, Italic, Underline, Strikethrough, Highlighter, Link as LinkIcon, Image as ImageIcon } from 'lucide-react';

export function SelectionBubble({ editor, onAttachMedia }: {
  editor: Editor | null;
  /** v0.7.8 — attach an image to the selected word(s): the primary annotation flow. */
  onAttachMedia?: () => void;
}) {
  if (!editor) return null;

  const chain = () => editor.chain().focus();
  const setLink = () => {
    const prev = editor.getAttributes('link').href as string | undefined;
    const url = window.prompt('Link URL', prev ?? 'https://');
    if (url === null) return;
    if (url === '') { chain().extendMarkRange('link').unsetLink().run(); return; }
    chain().extendMarkRange('link').setLink({ href: url }).run();
  };

  const Btn = ({ on, active, label, children }: {
    on: () => void; active?: boolean; label: string; children: React.ReactNode;
  }) => (
    <button
      type="button"
      className={`bubble-btn${active ? ' is-active' : ''}`}
      onMouseDown={e => e.preventDefault()}
      onClick={on}
      title={label}
      aria-label={label}
      aria-pressed={active}
    >
      {children}
    </button>
  );

  return (
    <BubbleMenu
      editor={editor}
      className="bubble-menu"
      // Only float over a real, non-empty TEXT selection. Without this the menu
      // also pops up when an atom node (an inline image / media-embed) is selected,
      // showing a text-formatting toolbar over the picture (v0.7.7 fix).
      shouldShow={() => {
        const sel = editor.state.selection;
        return editor.isEditable && sel instanceof TextSelection && !sel.empty;
      }}
    >
      <Btn on={() => chain().toggleBold().run()} active={editor.isActive('bold')} label="Bold"><Bold size={14} /></Btn>
      <Btn on={() => chain().toggleItalic().run()} active={editor.isActive('italic')} label="Italic"><Italic size={14} /></Btn>
      <Btn on={() => chain().toggleUnderline().run()} active={editor.isActive('underline')} label="Underline"><Underline size={14} /></Btn>
      <Btn on={() => chain().toggleStrike().run()} active={editor.isActive('strike')} label="Strikethrough"><Strikethrough size={14} /></Btn>
      <Btn on={() => chain().toggleHighlight().run()} active={editor.isActive('highlight')} label="Highlight"><Highlighter size={14} /></Btn>
      <Btn on={setLink} active={editor.isActive('link')} label="Link"><LinkIcon size={14} /></Btn>
      {onAttachMedia && (
        <Btn on={onAttachMedia} active={editor.isActive('mediaAnnotation')} label="Attach image to selection">
          <ImageIcon size={14} />
        </Btn>
      )}
    </BubbleMenu>
  );
}
