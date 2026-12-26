// ─────────────────────────────────────────────────────────────────────────────
// v0.7.6 (editor-core) — two container block types for the slash menu:
//
//   • Callout — an icon + colored panel wrapping block content. No node view:
//     a plain wrapper div + CSS, so it's robust and round-trips losslessly.
//   • Toggle  — a collapsible block. The first child is the summary; the rest is
//     a body hidden when collapsed. A small node view adds the chevron and
//     persists the collapsed state via a data attribute.
//
// Both serialize as <div class="…">…</div> through TipTap's HTML parser.
// ─────────────────────────────────────────────────────────────────────────────

import { Node, mergeAttributes } from '@tiptap/core';

export const Callout = Node.create({
  name: 'callout',
  group: 'block',
  content: 'block+',
  defining: true,

  parseHTML() {
    return [{ tag: 'div.callout' }];
  },
  renderHTML({ HTMLAttributes }) {
    return ['div', mergeAttributes(HTMLAttributes, { class: 'callout' }), 0];
  },
});

export const Toggle = Node.create({
  name: 'toggle',
  group: 'block',
  content: 'block+',
  defining: true,

  addAttributes() {
    return {
      collapsed: {
        default: false,
        parseHTML: (el: HTMLElement) => el.getAttribute('data-collapsed') === 'true',
        renderHTML: (attrs: Record<string, unknown>) =>
          attrs.collapsed ? { 'data-collapsed': 'true' } : {},
      },
    };
  },

  parseHTML() {
    return [{ tag: 'div.toggle-block' }];
  },
  renderHTML({ HTMLAttributes }) {
    return ['div', mergeAttributes(HTMLAttributes, { class: 'toggle-block' }), 0];
  },

  addNodeView() {
    return ({ node, getPos, editor }) => {
      const dom = document.createElement('div');
      dom.className = 'toggle-block';
      const setCollapsedAttr = (collapsed: boolean) => {
        if (collapsed) dom.setAttribute('data-collapsed', 'true');
        else dom.removeAttribute('data-collapsed');
      };
      setCollapsedAttr(!!node.attrs.collapsed);

      const chevron = document.createElement('button');
      chevron.type = 'button';
      chevron.className = 'toggle-block__chevron';
      chevron.setAttribute('contenteditable', 'false');
      chevron.setAttribute('aria-label', 'Toggle');
      chevron.textContent = node.attrs.collapsed ? '▸' : '▾';
      // Toggle on mousedown (fires before PM can re-render the node view, which
      // would otherwise swallow the subsequent click). stopPropagation + the
      // node view's stopEvent keep PM from also processing it.
      chevron.addEventListener('mousedown', e => {
        e.preventDefault();
        e.stopPropagation();
        const pos = typeof getPos === 'function' ? getPos() : null;
        if (pos == null) return;
        const cur = editor.state.doc.nodeAt(pos);
        if (!cur) return;
        editor.view.dispatch(
          editor.state.tr.setNodeMarkup(pos, undefined, { ...cur.attrs, collapsed: !cur.attrs.collapsed }),
        );
      });

      const content = document.createElement('div');
      content.className = 'toggle-block__content';

      dom.append(chevron, content);

      return {
        dom,
        contentDOM: content,
        // PM otherwise handles the mousedown on the chevron (a node-view widget)
        // and re-renders between mousedown/mouseup, so the native click never
        // fires. Tell PM to ignore chevron events so the click handler runs.
        stopEvent: (event: Event) => chevron.contains(event.target as globalThis.Node | null),
        update: (updated) => {
          if (updated.type.name !== node.type.name) return false;
          setCollapsedAttr(!!updated.attrs.collapsed);
          chevron.textContent = updated.attrs.collapsed ? '▸' : '▾';
          return true;
        },
      };
    };
  },
});
