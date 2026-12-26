// ─────────────────────────────────────────────────────────────────────────────
// v0.7.6 — active-line decoration for typewriter / focus mode. Marks the
// top-level block containing the selection with `tt-active-line`; CSS dims the
// rest only when the editor is in typewriter mode (.rich-editor.typewriter), so
// the decoration is harmless when the mode is off. One node decoration, rebuilt
// on selection/doc change — cheap.
// ─────────────────────────────────────────────────────────────────────────────

import { Extension } from '@tiptap/core';
import { Plugin, PluginKey, type EditorState } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';

export const ACTIVE_LINE_CLASS = 'tt-active-line';

function build(state: EditorState): DecorationSet {
  const $from = state.selection.$from;
  if ($from.depth === 0) return DecorationSet.empty;
  const pos = $from.before(1);
  const node = state.doc.nodeAt(pos);
  if (!node) return DecorationSet.empty;
  return DecorationSet.create(state.doc, [
    Decoration.node(pos, pos + node.nodeSize, { class: ACTIVE_LINE_CLASS }),
  ]);
}

export const ActiveLine = Extension.create({
  name: 'activeLine',
  addProseMirrorPlugins() {
    const key = new PluginKey<DecorationSet>('activeLine');
    return [
      new Plugin<DecorationSet>({
        key,
        state: {
          init: (_cfg, state) => build(state),
          apply: (tr, old, _oldState, newState) =>
            (tr.selectionSet || tr.docChanged) ? build(newState) : old,
        },
        props: {
          decorations(state) { return key.getState(state); },
        },
      }),
    ];
  },
});
