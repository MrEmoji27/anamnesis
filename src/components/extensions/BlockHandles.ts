// ─────────────────────────────────────────────────────────────────────────────
// v0.7.6 — block handles. A hover affordance in the editor's left
// gutter that selects and deletes the top-level block under the pointer (and
// sets up block-aware layout for the page model). A single reused DOM handle is
// positioned on mousemove and never dispatches a transaction while hovering, so
// the typing perf contract is preserved. The grip is also a ProseMirror
// node-drag source (reorder) via view.dragging — PM's native drop moves the node.
// ─────────────────────────────────────────────────────────────────────────────

import { Extension } from '@tiptap/core';
import { Plugin, PluginKey, NodeSelection } from '@tiptap/pm/state';
import type { EditorView } from '@tiptap/pm/view';

function topLevelBlockAt(view: EditorView, left: number, top: number): { pos: number; size: number } | null {
  const found = view.posAtCoords({ left, top });
  if (!found) return null;
  try {
    const $pos = view.state.doc.resolve(found.pos);
    if ($pos.depth === 0) return null;
    const pos = $pos.before(1);
    const node = view.state.doc.nodeAt(pos);
    return node ? { pos, size: node.nodeSize } : null;
  } catch {
    return null;
  }
}

export const BlockHandles = Extension.create({
  name: 'blockHandles',

  addProseMirrorPlugins() {
    return [
      new Plugin({
        key: new PluginKey('blockHandles'),
        view(view) {
          // Anchor to the position:relative wrapper (not view.dom.parentElement,
          // which is TipTap's scrollable .rich-editor__content) so absolute
          // offsets line up with the element the handle is positioned within.
          const wrap = (view.dom.closest('.rich-editor__content-wrap') as HTMLElement | null)
            ?? view.dom.parentElement;
          if (!wrap) return {};

          const handle = document.createElement('div');
          handle.className = 'block-handle';
          handle.setAttribute('contenteditable', 'false');
          const grip = document.createElement('span');
          grip.className = 'block-handle__grip';
          grip.textContent = '⠿';
          grip.draggable = true;
          grip.title = 'Drag to move · click to select (Delete removes)';
          const del = document.createElement('button');
          del.type = 'button';
          del.className = 'block-handle__del';
          del.title = 'Delete block';
          del.setAttribute('aria-label', 'Delete block');
          del.textContent = '×';
          handle.append(grip, del);
          handle.style.display = 'none';
          wrap.appendChild(handle);

          let pos: number | null = null;

          const reposition = (e: MouseEvent) => {
            if (!view.editable) { handle.style.display = 'none'; return; }
            const block = topLevelBlockAt(view, e.clientX, e.clientY);
            if (!block) return;
            pos = block.pos;
            const dom = view.nodeDOM(block.pos);
            if (!(dom instanceof HTMLElement)) return;
            const wrapRect = wrap.getBoundingClientRect();
            const rect = dom.getBoundingClientRect();
            handle.style.display = 'flex';
            handle.style.top = `${rect.top - wrapRect.top}px`;
          };
          const hide = () => { handle.style.display = 'none'; };

          const selectBlock = () => {
            if (pos == null) return;
            try {
              const sel = NodeSelection.create(view.state.doc, pos);
              view.dispatch(view.state.tr.setSelection(sel));
              view.focus();
            } catch { /* node not selectable */ }
          };
          const deleteBlock = () => {
            if (pos == null) return;
            const node = view.state.doc.nodeAt(pos);
            if (!node) return;
            view.dispatch(view.state.tr.delete(pos, pos + node.nodeSize));
            view.focus();
            handle.style.display = 'none';
          };

          view.dom.addEventListener('mousemove', reposition);
          view.dom.addEventListener('mouseleave', hide);
          grip.addEventListener('mousedown', () => { selectBlock(); });
          grip.addEventListener('dragstart', e => {
            if (pos == null) return;
            try {
              const sel = NodeSelection.create(view.state.doc, pos);
              view.dispatch(view.state.tr.setSelection(sel));
              const slice = view.state.selection.content();
              (view as unknown as { dragging: unknown }).dragging = { slice, move: true };
              e.dataTransfer?.setData('text/plain', '');
              if (e.dataTransfer) e.dataTransfer.effectAllowed = 'move';
            } catch { /* block not draggable */ }
          });
          del.addEventListener('mousedown', e => { e.preventDefault(); e.stopPropagation(); });
          del.addEventListener('click', e => { e.preventDefault(); deleteBlock(); });
          // Keep the handle visible while the pointer is on it.
          handle.addEventListener('mouseenter', () => { handle.style.display = 'flex'; });


          return {
            destroy() {
              view.dom.removeEventListener('mousemove', reposition);
              view.dom.removeEventListener('mouseleave', hide);
              handle.remove();
            },
          };
        },
      }),
    ];
  },
});
