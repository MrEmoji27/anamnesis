// ─────────────────────────────────────────────────────────────────────────────
// Color highlight markers.
//
// The formatting toolbar wraps a selection as `%%color:text%%`. The editor
// renders the inner text in the chosen color (see MarkdownEditor) and exports
// render it as a colored <span>. Kept as the single source of truth for the
// palette so the editor, exporter and toolbar can't drift apart.
// ─────────────────────────────────────────────────────────────────────────────

export const COLOR_HEX: Record<string, string> = {
  red:    '#eb5757',
  orange: '#f5a623',
  yellow: '#f5d323',
  green:  '#50c864',
  blue:   '#5293eb',
  purple: '#a064eb',
  pink:   '#eb52b4',
  teal:   '#3cc8b4',
};

/** Global matcher for `%%color:text%%`. group1 = color id, group2 = inner text. */
export const COLOR_MARKER_RE = /%%([a-zA-Z]+):([\s\S]*?)%%/g;

/** Remove color markers, leaving only the inner text. */
export function stripColorMarkers(text: string): string {
  return text.replace(COLOR_MARKER_RE, (_m, _id: string, inner: string) => inner);
}
