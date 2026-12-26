/**
 * v0.8.5 - the outline.
 *
 * A long entry has headings and nothing that shows them. The reader learned to
 * paginate in 0.8.2; the editor still scrolled blind.
 *
 * The thinking is in document/outline.ts, which is pure. This is the list, the
 * highlight, and the jump.
 */
import { useEffect, useState } from 'react';
import type { Editor } from '@tiptap/react';
import { activeIndex, outlineOf, type OutlineItem } from '../document/outline';

type Props = { editor: Editor | null };

export function DocumentOutline({ editor }: Props) {
  const [items, setItems] = useState<OutlineItem[]>([]);
  const [active, setActive] = useState(-1);

  useEffect(() => {
    if (!editor) return;
    const read = () => {
      const next = outlineOf(editor.getJSON());
      setItems(next);
      setActive(activeIndex(next, editor.state.selection.from));
    };
    read();
    editor.on('update', read);
    editor.on('selectionUpdate', read);
    return () => {
      editor.off('update', read);
      editor.off('selectionUpdate', read);
    };
  }, [editor]);

  // Nothing to show is the common case for a short entry, and an empty box
  // saying "no headings" is worse than no box.
  if (!editor || items.length === 0) return null;

  const jump = (item: OutlineItem) => {
    editor.chain().focus().setTextSelection(item.pos + 1).scrollIntoView().run();
  };

  return (
    <nav className="outline" aria-label="Entry outline">
      <p className="outline__title">In this entry</p>
      <ul className="outline__list">
        {items.map((item, i) => (
          <li key={`${item.pos}-${item.text}`}>
            <button
              type="button"
              className="outline__item"
              style={{ paddingLeft: 8 + item.depth * 12 }}
              data-active={i === active}
              data-level={item.level}
              onClick={() => jump(item)}
            >
              {item.text}
            </button>
          </li>
        ))}
      </ul>
    </nav>
  );
}
