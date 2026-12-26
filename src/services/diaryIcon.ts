/* ── The mark on a diary ──────────────────────────────────────────────────────
 *
 * Every diary shows a small square badge in the top left. By default it is the
 * initials of its name; a diary can also carry its own picture instead.
 *
 * The initials used to be `name.split(' ').map(w => w[0])`, which turns "My
 * Diary" into "MD" and then falls over on everything else: a double space gives
 * `undefined`, a name that starts with an emoji takes half a surrogate pair, and
 * a single word gives a lonely letter. The rules are spelled out here, with
 * tests, because this is the first thing anyone sees.
 */

/** Longest edge for a custom icon. It sits in a 40px box on a 2x display, so
 *  128 is already generous, and it is stored as a data URL in localStorage
 *  alongside the diary list. */
export const ICON_MAX_EDGE = 128;
/** Refuse before decoding: an icon this size means the wrong file was picked. */
export const ICON_MAX_UPLOAD_BYTES = 8 * 1024 * 1024;

/** Split on any run of whitespace, and treat punctuation between words as a
 *  separator so "Work / Life" reads as two words rather than three. */
const WORDS = /[\s/\\|,._-]+/;

/**
 * The letters to draw for a diary called `name`.
 *
 *  - two or more words: the first letter of the first two ("My Diary" -> "MD");
 *  - one word: its first letter ("Journal" -> "J");
 *  - a name starting with a picture character: that character, whole;
 *  - nothing usable: "An", for Anamnesis.
 */
export function diaryInitials(name: string | undefined | null): string {
  const trimmed = (name ?? '').trim();
  if (!trimmed) return 'An';

  // Take the first *grapheme*, so an emoji or an accented letter survives
  // intact rather than being cut in half by slice().
  const first = [...trimmed][0] ?? '';
  if (first && !/[\p{Letter}\p{Number}]/u.test(first)) return first;

  const words = trimmed.split(WORDS).filter(Boolean);
  if (words.length === 0) return 'An';
  if (words.length === 1) return ([...words[0]][0] ?? '').toUpperCase();

  return words
    .slice(0, 2)
    .map(w => [...w][0] ?? '')
    .join('')
    .toUpperCase();
}

/**
 * Downscale a picked image to a square-ish icon and return it as a data URL.
 * Small enough to live in localStorage next to the diary record, which keeps a
 * diary a single self-contained thing that backups already carry.
 */
export async function prepareDiaryIcon(file: File): Promise<string> {
  if (!file.type.startsWith('image/')) throw new Error('That file is not an image.');
  if (file.size > ICON_MAX_UPLOAD_BYTES) throw new Error('That image is too large (max 8 MB).');

  const bitmap = await createImageBitmap(file);
  try {
    const longest = Math.max(bitmap.width, bitmap.height);
    const scale = longest > ICON_MAX_EDGE ? ICON_MAX_EDGE / longest : 1;
    const w = Math.max(1, Math.round(bitmap.width * scale));
    const h = Math.max(1, Math.round(bitmap.height * scale));

    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Could not process that image.');
    ctx.drawImage(bitmap, 0, 0, w, h);

    // WebP where it exists, PNG otherwise: toDataURL falls back to PNG on its
    // own for an unsupported type, so the check is on what came back.
    const webp = canvas.toDataURL('image/webp', 0.9);
    return webp.startsWith('data:image/webp') ? webp : canvas.toDataURL('image/png');
  } finally {
    bitmap.close?.();
  }
}
