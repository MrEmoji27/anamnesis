// ─────────────────────────────────────────────────────────────────────────────
// v0.7.6 — selection / range utilities. A small, tested surface that
// maps the current ProseMirror selection to a normalized range, the selected
// text, and the active top-level block. Reused by the slash menu, block handles,
// media annotations and find/replace.
// ─────────────────────────────────────────────────────────────────────────────

import type { EditorState } from '@tiptap/pm/state';
import type { Node as PMNode } from '@tiptap/pm/model';

export interface SelRange {
  from: number;
  to: number;
  empty: boolean;
}

/** Normalize a from/to pair into an ordered, flagged range. (Pure.) */
export function toRange(from: number, to: number): SelRange {
  const lo = Math.min(from, to);
  const hi = Math.max(from, to);
  return { from: lo, to: hi, empty: lo === hi };
}

/** The current selection as an ordered range. */
export function selectionRange(state: EditorState): SelRange {
  const { from, to } = state.selection;
  return toRange(from, to);
}

/** True when the selection is collapsed (a caret, no span). */
export function isSelectionEmpty(state: EditorState): boolean {
  return state.selection.empty;
}

/** Plain text covered by the current selection (blocks separated by spaces). */
export function selectedText(state: EditorState): string {
  const { from, to, empty } = selectionRange(state);
  if (empty) return '';
  return state.doc.textBetween(from, to, ' ', ' ');
}

export interface BlockInfo {
  node: PMNode;
  /** Position immediately before the block. */
  pos: number;
  from: number;
  to: number;
  depth: number;
}

/** The top-level block containing the selection head (for block handles / slash). */
export function activeBlock(state: EditorState): BlockInfo | null {
  const $from = state.selection.$from;
  if ($from.depth === 0) return null;
  const depth = 1; // direct child of the document
  const node = $from.node(depth);
  const pos = $from.before(depth);
  return { node, pos, from: pos, to: pos + node.nodeSize, depth };
}

/** True when the cursor sits in an empty textblock — the slash-menu trigger. */
export function inEmptyTextblock(state: EditorState): boolean {
  const { $from, empty } = state.selection;
  const parent = $from.parent;
  return empty && parent.isTextblock && parent.content.size === 0;
}
