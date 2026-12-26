// ─────────────────────────────────────────────────────────────────────────────
// Smart typography — makes prose read like print. Uses ProseMirror's own
// battle-tested input rules (no extra dependency): straight quotes become curly
// (“ ” ‘ ’, with apostrophes handled), `--` becomes an em dash (—), and `...`
// becomes an ellipsis (…). Rules fire as you type and are undone by Backspace.
// ─────────────────────────────────────────────────────────────────────────────

import { Extension } from '@tiptap/core';
import { inputRules, smartQuotes, ellipsis, emDash } from '@tiptap/pm/inputrules';

export const Typography = Extension.create({
  name: 'smartTypography',
  addProseMirrorPlugins() {
    return [inputRules({ rules: [...smartQuotes, ellipsis, emDash] })];
  },
});
