// ─────────────────────────────────────────────────────────────────────────────
// v0.7.5 — find & replace helpers.
//
// The UI operates on the ProseMirror document (never the serialized HTML), so
// the only piece that needs to be pure/portable is locating match offsets
// within a single text run. `collectMatches` (in the FindReplace component)
// walks the PM doc's text nodes and maps these offsets to document positions.
// ─────────────────────────────────────────────────────────────────────────────

/**
 * All start offsets of `needle` within `haystack`, non-overlapping, left to
 * right. Returns [] for an empty needle. When `caseSensitive` is false, both
 * sides are lower-cased before matching (offsets still index the original).
 */
export function matchIndices(haystack: string, needle: string, caseSensitive = false): number[] {
  if (!needle) return [];
  const hay = caseSensitive ? haystack : haystack.toLowerCase();
  const ndl = caseSensitive ? needle : needle.toLowerCase();
  const out: number[] = [];
  let from = 0;
  for (;;) {
    const i = hay.indexOf(ndl, from);
    if (i === -1) break;
    out.push(i);
    from = i + ndl.length; // non-overlapping
  }
  return out;
}

/** Total number of non-overlapping matches across a list of text runs. */
export function countMatches(texts: string[], needle: string, caseSensitive = false): number {
  return texts.reduce((sum, t) => sum + matchIndices(t, needle, caseSensitive).length, 0);
}
