/**
 * v0.8.5 - the shape of an entry.
 *
 * A long entry has headings and, until now, no way to see them. The reader got
 * pagination in 0.8.2; the editor still scrolled blind.
 *
 * Pure on purpose: it takes a ProseMirror document and returns a list. No
 * editor, no DOM, nothing to mock.
 */

export type OutlineItem = {
  level: number;
  text: string;
  /** Document position of the heading, for scrolling to it. */
  pos: number;
  /** Indent depth after skipped levels are folded out. See depthsOf. */
  depth: number;
};

/** The shape we read. Anything else is ignored rather than rejected. */
type Node = {
  type?: { name?: string } | string;
  attrs?: Record<string, unknown> | null;
  content?: Node[] | { content?: Node[] } | null;
  text?: string | null;
};

const nameOf = (node: Node): string => {
  if (typeof node.type === 'string') return node.type;
  return node.type?.name ?? '';
};

const childrenOf = (node: Node): Node[] => {
  const c = node.content;
  if (!c) return [];
  if (Array.isArray(c)) return c;
  return Array.isArray(c.content) ? c.content : [];
};

/** All the text inside a node, in order, with no marks. */
function textOf(node: Node): string {
  if (typeof node.text === 'string') return node.text;
  return childrenOf(node).map(textOf).join('');
}

/**
 * Fold skipped heading levels into consecutive indents.
 *
 * Someone who writes an h1 and then an h3 means "one level in", not "two". An
 * outline that renders the gap looks broken, and every real document has one.
 */
export function depthsOf(levels: number[]): number[] {
  const stack: number[] = [];
  return levels.map(level => {
    while (stack.length && stack[stack.length - 1] >= level) stack.pop();
    stack.push(level);
    return stack.length - 1;
  });
}

/**
 * Every heading in a document, in document order.
 *
 * Positions follow ProseMirror's own numbering: the document opens at 0 and
 * each top-level node occupies its own size, so a heading's position is the
 * running total of everything before it, plus one for the doc's own opening
 * token.
 */
export function outlineOf(doc: unknown): OutlineItem[] {
  if (!doc || typeof doc !== 'object') return [];
  const found: { level: number; text: string; pos: number }[] = [];

  const walk = (node: Node, start: number): number => {
    const name = nameOf(node);
    const isText = typeof node.text === 'string';
    if (isText) return node.text!.length;

    let inner = 0;
    for (const child of childrenOf(node)) {
      inner += walk(child, start + (name === 'doc' ? 0 : 1) + inner);
    }

    if (name === 'heading') {
      const raw = Number((node.attrs as { level?: unknown } | null)?.level);
      const level = Number.isFinite(raw) ? Math.min(6, Math.max(1, raw)) : 1;
      const text = textOf(node).trim();
      // A heading with nothing in it is a place the cursor has been, not a
      // section. Listing it gives an outline of blank rows.
      if (text) found.push({ level, text, pos: start });
    }

    return name === 'doc' ? inner : inner + 2;
  };

  walk(doc as Node, 0);

  const depths = depthsOf(found.map(f => f.level));
  return found.map((f, i) => ({ ...f, depth: depths[i] }));
}

/**
 * Which outline item the cursor is inside.
 *
 * The last heading at or before the selection, which is what "where am I"
 * means in a flat document. -1 when the cursor sits above the first heading.
 */
export function activeIndex(items: OutlineItem[], selectionPos: number): number {
  let active = -1;
  for (let i = 0; i < items.length; i++) {
    if (items[i].pos <= selectionPos) active = i;
    else break;
  }
  return active;
}
