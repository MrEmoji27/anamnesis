// ─────────────────────────────────────────────────────────────────────────────
// v0.7.8 — always keep an empty trailing paragraph after the last block when
// that block is "atomic-ish" (table, callout, toggle, code block, list, hr…),
// so the caret can never get stuck: there is always a plain place to click or
// arrow into and keep writing. Complements StarterKit's gap cursor.
// ─────────────────────────────────────────────────────────────────────────────

import { Extension } from '@tiptap/core';
import { Plugin, PluginKey } from '@tiptap/pm/state';

/** Node types after which typing can continue naturally (no trailing p needed). */
const TEXTBLOCK_ENDINGS = new Set(['paragraph', 'heading']);

export const TrailingNode = Extension.create({
  name: 'trailingNode',

  addProseMirrorPlugins() {
    const key = new PluginKey('trailingNode');
    return [
      new Plugin({
        key,
        appendTransaction: (_transactions, _oldState, newState) => {
          const { doc, schema } = newState;
          const last = doc.lastChild;
          if (!last) return null;
          if (TEXTBLOCK_ENDINGS.has(last.type.name)) return null;
          const paragraph = schema.nodes.paragraph;
          if (!paragraph) return null;
          return newState.tr.insert(doc.content.size, paragraph.create());
        },
      }),
    ];
  },
});
