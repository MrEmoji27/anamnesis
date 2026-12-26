// ─────────────────────────────────────────────────────────────────────────────
// v0.7.6 — paste hardening helpers.
//
// TipTap already parses pasted *HTML* through the schema (unknown tags/scripts
// are dropped), so external rich paste lands cleanly. The gap is *markdown*
// pasted as plain text — without help it lands as a literal "# Heading". This
// detector lets RichEditor convert plain-text markdown to HTML on paste, but
// only when there's no real HTML on the clipboard (so native rich copies still
// paste verbatim).
// ─────────────────────────────────────────────────────────────────────────────

/** Heuristic: does this plain text contain enough markdown to be worth converting? */
export function looksLikeMarkdown(text: string): boolean {
  if (!text || !text.trim()) return false;
  const t = text.replace(/\r\n/g, '\n');
  const signals: RegExp[] = [
    /^#{1,6}\s+\S/m,                 // # heading
    /^\s*[-*+]\s+\S/m,               // - bullet list
    /^\s*\d+\.\s+\S/m,               // 1. ordered list
    /^\s*>\s+\S/m,                   // > blockquote
    /^\s*```/m,                      // ``` fenced code
    /^\s*\|.+\|\s*$/m,               // | a | table |
    /^\s*[-*_]{3,}\s*$/m,            // --- thematic break
    /\[[^\]]+\]\([^)]+\)/,           // [text](url)
    /\*\*[^*\n]+\*\*/,               // **bold**
    /(^|\s)\*[^*\s][^*\n]*\*(\s|$)/, // *italic*
    /(^|\s)_[^_\s][^_\n]*_(\s|$)/,   // _italic_
    /`[^`\n]+`/,                     // `code`
  ];
  return signals.some(re => re.test(t));
}
