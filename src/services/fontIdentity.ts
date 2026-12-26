/**
 * v0.8.1 - font identity.
 *
 * Family names end up inside a CSS declaration built by string interpolation:
 * settingsService writes --editor-font-family as `"${name}", "Georgia", ...`.
 *
 * That has been safe so far only by accident. Custom font ids were stripped to
 * alphanumerics, so there was never anything dangerous to interpolate. System
 * fonts change that: several hundred arbitrary strings chosen by whoever
 * authored each font, read straight off the OS and handed to the same line.
 */

/**
 * Quote and escape a family name so it cannot end the declaration it sits in.
 *
 * Returns `inherit` rather than an empty quoted family for anything unusable.
 * An empty family is invalid CSS, so the browser drops the whole declaration
 * and the editor silently keeps whatever it inherited, with nothing on screen
 * to say why.
 */
export function cssFontFamily(name: string): string {
  if (typeof name !== 'string') return 'inherit';

  // Control characters and newlines are the cheapest way out of a quoted
  // string and no real family name contains one. Filtered by code point rather
  // than a regex range so nothing here depends on escape handling. Note that
  // the space survives: stripping it would turn "Cascadia Code" into
  // "CascadiaCode", which matches nothing installed and falls back silently.
  const cleaned = Array.from(name)
    .filter(ch => {
      const c = ch.charCodeAt(0);
      return c > 31 && c !== 127;
    })
    .join('')
    .trim();

  if (!cleaned) return 'inherit';

  // Backslash first. Escaping quotes before backslashes would let a trailing
  // backslash escape the closing quote we add.
  const escaped = cleaned.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
  return `"${escaped}"`;
}

/**
 * Id a font by its bytes, not by its file name.
 *
 * The old id sanitized the file name down to alphanumerics, so a font named
 * entirely in a non-Latin script produced a bare `custom-font-` prefix. Since
 * fontStorage.put is a put, importing a second such font silently replaced the
 * first and the original was gone.
 *
 * Content addressing also makes re-importing the same file a no-op instead of
 * a duplicate, and the id is hex, so it is safe as a CSS family name.
 */
export async function fontIdFor(bytes: ArrayBuffer): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  const hex = Array.from(new Uint8Array(digest).slice(0, 8))
    .map(b => b.toString(16).padStart(2, '0'))
    .join('');
  return `custom-font-${hex}`;
}
