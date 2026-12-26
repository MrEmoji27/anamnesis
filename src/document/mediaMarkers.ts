// ─────────────────────────────────────────────────────────────────────────────
// v0.7.0 — inline media markers.
//
// Media placed INSIDE the text is referenced by a lightweight marker in the
// plain markdown — `![[media:<id>]]` — while the blob itself stays in
// IndexedDB. Entries therefore remain plain text, backups
// carry the marker naturally, and deleting a marker simply returns the media
// to the entry's board instead of destroying it.
// ─────────────────────────────────────────────────────────────────────────────

export const MEDIA_MARKER_RE = /!\[\[media:([A-Za-z0-9_-]+)\]\]/g;

export const makeMediaMarker = (id: string): string => `![[media:${id}]]`;

/** All media ids referenced inline in the given text. */
export function findInlineMediaIds(text: string): Set<string> {
  const ids = new Set<string>();
  for (const m of text.matchAll(MEDIA_MARKER_RE)) ids.add(m[1]);
  return ids;
}

/** Stable key for memoization: sorted ids joined. */
export function inlineMediaKey(text: string): string {
  return Array.from(findInlineMediaIds(text)).sort().join(',');
}

/** Strip markers (used by word counts, previews, search snippets, TTS). */
export function stripMediaMarkers(text: string): string {
  return text.replace(MEDIA_MARKER_RE, ' ');
}

/**
 * Build the insertion snippet for one or more markers at a document position:
 * markers always sit on their own lines, so the rendered image becomes its
 * own paragraph between text blocks.
 */
export function markerInsertion(ids: string[], docText: string, at: number): string {
  const before = docText.slice(0, at);
  const after = docText.slice(at);
  const needsLeadingNewline = before.length > 0 && !before.endsWith('\n');
  const needsTrailingNewline = !after.startsWith('\n');
  return (
    (needsLeadingNewline ? '\n' : '') +
    ids.map(makeMediaMarker).join('\n') +
    (needsTrailingNewline ? '\n' : '')
  );
}
