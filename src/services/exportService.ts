import type { Entry, AudioNote, MediaItem } from '../types';
import JSZip from 'jszip';
import { settingsService } from './settingsService';
import { audioStorage } from './mediaStorage';
import { buildFullBackup } from './backup';
import { encryptString } from './cryptoService';
import { downloadBlob, downloadText } from './download';
import {
  htmlToMarkdown, htmlToText, renderMediaEmbeds, inlineMediaIdsFromHtml,
} from '../document/htmlContent';
import { entryHtml as storedEntryHtml } from './entryContent';
import { withCurrentNames } from '../document/dayLinkEvents';
import { storeLabels } from './names';

// v0.9.0 - every export reads an entry with its names as they are called now.
const entryHtml = (entry: Parameters<typeof storedEntryHtml>[0]): string =>
  withCurrentNames(storedEntryHtml(entry), storeLabels.labelOf);
import type { CompositionAttrs } from '../document/compositionMedia';

// v0.7.5 N4 — print the themed export HTML to PDF via the browser print dialog.
// Opens a new window, writes the HTML, and prints on load; the user chooses
// "Save as PDF" as the destination. Returns false if the popup was blocked.
function printHtml(html: string): boolean {
  const w = window.open('', '_blank');
  if (!w) return false;
  const withPrint = html.replace(
    '</body>',
    '<script>window.onload=function(){setTimeout(function(){window.focus();window.print();},300);};<\/script></body>',
  );
  w.document.open();
  w.document.write(withPrint);
  w.document.close();
  return true;
}

function dataUrlToBlob(dataUrl: string): Blob {
  const parts = dataUrl.split(',');
  const mime = parts[0].match(/:(.*?);/)?.[1] || '';
  const bstr = atob(parts[1]);
  let n = bstr.length;
  const u8arr = new Uint8Array(n);
  while (n--) {
    u8arr[n] = bstr.charCodeAt(n);
  }
  return new Blob([u8arr], { type: mime });
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

/** Single-entry downloads must not contain session-only blob: URLs. */
async function portableMedia(media: MediaItem[] | undefined): Promise<MediaItem[]> {
  return Promise.all((media ?? []).map(async item => {
    if (item.dataUrl?.startsWith('data:')) return item;
    const blob = item.dataUrl?.startsWith('blob:')
      ? await fetch(item.dataUrl).then(response => response.blob())
      : item.blob;
    return blob ? { ...item, dataUrl: await blobToDataUrl(blob) } : item;
  }));
}

function toMarkdownWithRelativePaths(entry: Entry, mediaList: { id: string, filename: string, caption: string }[]): string {
  const tags     = entry.tags.length ? `\n**Tags:** ${entry.tags.join(', ')}` : '';
  const bookmark = entry.bookmarked ? '\n⭐ **Bookmarked**' : '';
  let mediaSec = '';
  const inlineIds = inlineMediaIdsFromHtml(entryHtml(entry));
  const attachments = mediaList.filter(m => !inlineIds.has(m.id));
  if (attachments.length) {
    mediaSec = '\n\n### Attachments\n' + attachments.map(m => `![${m.caption}](./${m.filename})`).join('\n');
  }
  const paths = new Map(mediaList.map(m => [m.id, m]));
  const body = entryBodyMarkdown(entry, new Map(mediaList.map(m => [m.id, { caption: m.caption }])))
    .replace(/\]\(media:([A-Za-z0-9_-]+)\)/g, (match, id: string) => paths.has(id) ? `](./${paths.get(id)!.filename})` : match);
  return `# ${entry.title || 'Untitled'}\n\n**Date:** ${entry.date}${tags}${bookmark}\n\n---\n\n${body}${mediaSec}`;
}

function toMarkdown(entry: Entry, allMedia?: MediaItem[]): string {
  const media = exportableMedia(allMedia);
  const tags     = entry.tags.length ? `\n**Tags:** ${entry.tags.join(', ')}` : '';
  const bookmark = entry.bookmarked ? '\n⭐ **Bookmarked**' : '';
  const mediaById = new Map((media ?? []).map(m => [m.id, m]));
  let mediaSec = '';
  const inlineIds = inlineMediaIdsFromHtml(entryHtml(entry));
  const attachments = media.filter(m => !inlineIds.has(m.id));
  if (attachments.length) {
    mediaSec = '\n\n### Attachments\n' + attachments.map(m => `![${m.caption || 'Attachment'}](${m.dataUrl})`).join('\n');
  }
  const body = entryBodyMarkdown(entry, mediaById)
    .replace(/\]\(media:([A-Za-z0-9_-]+)\)/g, (match, id: string) => {
      const url = mediaById.get(id)?.dataUrl;
      return url ? `](${url})` : match;
    });
  return `# ${entry.title || 'Untitled'}\n\n**Date:** ${entry.date}${tags}${bookmark}\n\n---\n\n${body}${mediaSec}`;
}

function esc(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

/**
 * v0.8.0 — recorded video stays inside the app.
 *
 * An HTML or Markdown export embeds every attachment as a data URL, so a video
 * entry would leave the app as a file anyone can open, with none of the
 * encryption the diary itself has. When "Keep videos inside the app" is on, the
 * clips are dropped from the export and the entry says so instead of quietly
 * losing content. Backups are a separate matter and still carry them, or a
 * restore would come back without them.
 */
export function exportableMedia<T extends MediaItem>(media: T[] | undefined): T[] {
  if (!media?.length) return media ?? [];
  let keepVideo = false;
  try {
    keepVideo = settingsService.load().videoPrivateOnly === false;
  } catch {
    keepVideo = false;
  }
  return keepVideo ? media : media.filter(m => m.type !== 'video');
}

/** Shown where a clip would have been, so the gap is explained. */
const VIDEO_WITHHELD =
  '<figure class="video-withheld"><p>A video recording is part of this entry. '
  + 'It stays inside the app, so it is not included in this file.</p></figure>';

function withheldNote(original: MediaItem[] | undefined, kept: MediaItem[]): string {
  const dropped = (original?.length ?? 0) - kept.length;
  return dropped > 0 ? VIDEO_WITHHELD : '';
}

// v0.7.4 — entries store rich HTML. These helpers render the stored HTML for
// export, swapping inline media-embed nodes for real figures. Legacy markdown
// entries are converted to HTML first (entryHtml).
function inlineFigure(m: MediaItem | undefined, layout: CompositionAttrs): string {
  if (!m) return '';
  const caption = layout.caption ?? m.caption ?? '';
  const cap = caption ? `<figcaption>${esc(caption)}</figcaption>` : '';
  const width = layout.mode === 'full-width' ? '' : ` style="width:min(100%,${layout.width}px)"`;
  const figure = `class="inline-media composition-media" data-mode="${layout.mode}"${width}`;
  return m.type === 'video'
    ? `<figure ${figure}><video src="${esc(m.dataUrl)}" controls></video>${cap}</figure>`
    : `<figure ${figure}><img src="${esc(m.dataUrl)}" alt="${esc(caption)}">${cap}</figure>`;
}
function entryBodyHtml(entry: Entry, mediaById: Map<string, MediaItem>): string {
  return renderMediaEmbeds(entryHtml(entry), (id, layout) => inlineFigure(mediaById.get(id), layout));
}
function entryBodyMarkdown(entry: Entry, mediaById?: Map<string, { caption?: string }>): string {
  return htmlToMarkdown(entryHtml(entry), id => mediaById?.get(id)?.caption ?? '', storeLabels.labelOf);
}

function toHTML(entry: Entry, allMedia?: MediaItem[]): string {
  const media = exportableMedia(allMedia);
  const withheld = withheldNote(allMedia, media);
  const title   = esc(entry.title || 'Untitled');
  const mediaById = new Map(media.map(m => [m.id, m]));
  const content = entryBodyHtml(entry, mediaById);
  const tags    = entry.tags.length ? `<p class="tags"><strong>Tags:</strong> ${entry.tags.map(esc).join(', ')}</p>` : '';
  
  let mediaHtml = '';
  const inlineIds = inlineMediaIdsFromHtml(entryHtml(entry));
  const attachments = media.filter(m => !inlineIds.has(m.id));
  if (attachments.length) {
    mediaHtml = '<div class="media-attachments">' + attachments.map(m => {
      const cap = m.caption ? `<figcaption>${esc(m.caption)}</figcaption>` : '';
      if (m.type === 'video') {
        return `<figure><video src="${m.dataUrl}" controls></video>${cap}</figure>`;
      } else {
        return `<figure><img src="${m.dataUrl}" alt="${esc(m.caption || '')}">${cap}</figure>`;
      }
    }).join('') + '</div>';
  }
  mediaHtml += withheld;

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<title>${title}</title>
<style>
  body { max-width:700px; margin:60px auto; padding:0 24px; font-family:Georgia,serif; font-size:17px; line-height:1.7; color:#1a1209; background:#fffdf5; }
  h1 { font-size:2.2em; font-weight:600; margin-bottom:4px; }
  .meta { color:#888; font-size:.85em; margin-top:0; }
  .tags { color:#555; font-size:.9em; }
  hr { border:none; border-top:1px solid #ddd; margin:28px 0; }
  .content { margin:0; }
  .content p { margin:0 0 0.6em; }
  .content h1,.content h2,.content h3 { margin:.6em 0 .2em; }
  .content ul,.content ol { padding-left:1.4em; }
  .content blockquote { border-left:3px solid #ccc; margin:.5em 0; padding-left:.8em; color:#555; }
  .content table { border-collapse:collapse; }
  .content th,.content td { border:1px solid #ddd; padding:4px 8px; }
  .media-attachments { margin-top:28px; display:grid; gap:16px; }
  figure { margin:0; padding:8px; border:1px solid #eee; background:#fff; border-radius:4px; }
  .composition-media[data-mode="float-left"] { float:left; margin:0 18px 12px 0; }
  .composition-media[data-mode="float-right"] { float:right; margin:0 0 12px 18px; }
  .composition-media[data-mode="inline"] { margin:14px 0; }
  .composition-media[data-mode="full-width"] { clear:both; margin:16px 0; }
  .content::after { content:""; display:block; clear:both; }
  img, video { max-width:100%; height:auto; display:block; }
  figcaption { font-size:12px; color:#666; margin-top:4px; text-align:center; }
</style>
</head>
<body>
<h1>${title}</h1>
<p class="meta">${entry.date}${entry.bookmarked ? ' · ⭐ Bookmarked' : ''}</p>
${tags}
<hr>
<div class="content">${content}</div>
${mediaHtml}
</body>
</html>`;
}


// ─────────────────────────────────────────────────────────────────────────────
// v0.7.0 — themed HTML collection export + password protection
// ─────────────────────────────────────────────────────────────────────────────

/** Read the active theme's CSS variables so HTML exports match the app. */
function themeVars(): Record<string, string> {
  const fallback: Record<string, string> = {
    paper: '#fffdf5', ink: '#1a1209', inkMuted: '#6b6257', accent: '#b3592a',
    border: '#e4ddcf', font: 'Georgia, Cambria, serif',
  };
  try {
    const cs = getComputedStyle(document.documentElement);
    const read = (name: string, fb: string) => (cs.getPropertyValue(name).trim() || fb);
    return {
      paper:    read('--paper', fallback.paper),
      ink:      read('--ink', fallback.ink),
      inkMuted: read('--ink-muted', fallback.inkMuted),
      accent:   read('--accent', fallback.accent),
      border:   read('--border', fallback.border),
      font:     read('--editor-font-family', fallback.font),
    };
  } catch {
    return fallback;
  }
}

/** Themed multi-entry HTML document with embedded media. */
export function buildCollectionHtml(
  title: string,
  entries: Entry[],
  everyMedia: MediaItem[],
): string {
  const allMedia = exportableMedia(everyMedia);
  const v = themeVars();
  const mediaByEntry = new Map<string, MediaItem[]>();
  const mediaById = new Map(allMedia.map(m => [m.id, m]));
  for (const m of allMedia) {
    const list = mediaByEntry.get(m.entryId) ?? [];
    list.push(m);
    mediaByEntry.set(m.entryId, list);
  }

  const sections = [...entries]
    .sort((a, b) => a.date.localeCompare(b.date))
    .map(e => {
      const inlineIds = inlineMediaIdsFromHtml(entryHtml(e));
      const boardMedia = (mediaByEntry.get(e.id) ?? []).filter(m => !inlineIds.has(m.id));
      const boardHtml = boardMedia.length
        ? '<div class="board">' + boardMedia.map(m => {
            const cap = m.caption ? `<figcaption>${esc(m.caption)}</figcaption>` : '';
            return m.type === 'video'
              ? `<figure><video src="${m.dataUrl}" controls></video>${cap}</figure>`
              : `<figure><img src="${m.dataUrl}" alt="${esc(m.caption || '')}">${cap}</figure>`;
          }).join('') + '</div>'
        : '';
      const tags = e.tags.length ? `<p class="tags">${e.tags.map(esc).join(' · ')}</p>` : '';
      return `<article>
<h2>${esc(e.title || 'Untitled')}</h2>
<p class="meta">${e.date}${e.bookmarked ? ' · ⭐' : ''}</p>
${tags}
<div class="content">${entryBodyHtml(e, mediaById)}</div>
${boardHtml}
</article>`;
    })
    .join('\n<hr>\n');

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<style>
  :root { color-scheme: light dark; }
  body { max-width:720px; margin:48px auto; padding:0 24px; font-family:${v.font};
         font-size:17px; line-height:1.75; color:${v.ink}; background:${v.paper}; }
  h1 { font-size:1.9em; color:${v.ink}; border-bottom:2px solid ${v.accent}; padding-bottom:8px; }
  h2 { font-size:1.35em; margin:0 0 2px; }
  .meta { color:${v.inkMuted}; font-size:.82em; margin:0 0 4px; }
  .tags { color:${v.accent}; font-size:.85em; margin:0 0 10px; }
  .content { white-space:normal; }
  .composition-media { box-sizing:border-box; max-width:100%; }
  .composition-media[data-mode="float-left"] { float:left; margin:0 18px 12px 0; }
  .composition-media[data-mode="float-right"] { float:right; margin:0 0 12px 18px; }
  .composition-media[data-mode="inline"] { clear:both; margin:14px 0; }
  .composition-media[data-mode="full-width"] { clear:both; width:100%; margin:16px 0; }
  .content::after { content:""; display:block; clear:both; }
  a { color:${v.accent}; }
  hr { border:none; border-top:1px solid ${v.border}; margin:36px 0; }
  figure { margin:14px 0; }
  figure img, figure video { max-width:100%; border-radius:10px; border:1px solid ${v.border}; display:block; }
  figcaption { font-size:12px; color:${v.inkMuted}; margin-top:4px; }
  .board { display:grid; grid-template-columns:repeat(auto-fill, minmax(220px, 1fr)); gap:12px;
           margin-top:18px; padding-top:12px; border-top:1px dashed ${v.border}; }
  li { margin-left: 1.2em; }
</style>
</head>
<body>
<h1>${esc(title)}</h1>
${sections}
</body>
</html>`;
}

/**
 * Wrap an HTML document in a self-decrypting page (staticrypt-style): the
 * content is AES-GCM encrypted inside a single portable .html that prompts
 * for the password in any modern browser. Same KDF as encrypted backups.
 */
export async function protectHtml(html: string, password: string, title = 'Protected diary export'): Promise<string> {
  const container = await encryptString(html, password, 'export-html');
  // </ inside the JSON would close the script tag early; escape it.
  const safe = container.replace(/<\//g, '<\\/');
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<style>
  body { display:flex; align-items:center; justify-content:center; min-height:100vh; margin:0;
         font-family:Georgia,serif; background:#171411; color:#efe9df; }
  form { max-width:340px; padding:34px; border:1px solid #3a342c; border-radius:14px; text-align:center; }
  h1 { font-size:1.1em; margin:0 0 6px; }
  p  { font-size:.85em; color:#a89e8e; margin:0 0 18px; }
  input { width:100%; box-sizing:border-box; padding:10px 12px; border-radius:8px; border:1px solid #4a4338;
          background:#211d18; color:#efe9df; font-size:15px; margin-bottom:12px; }
  button { width:100%; padding:10px; border:none; border-radius:8px; background:#b3592a; color:#fff;
           font-weight:700; font-size:14px; cursor:pointer; }
  #err { color:#e06c5a; min-height:1.2em; margin-top:10px; }
</style>
</head>
<body>
<form id="f">
  <h1>${esc(title)}</h1>
  <p>This export is encrypted. Enter its password to read it. Decryption happens entirely in your browser.</p>
  <input id="pw" type="password" placeholder="Password" autofocus>
  <button type="submit">Unlock</button>
  <p id="err"></p>
</form>
<script>
const CONTAINER = ${safe};
const b64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
document.getElementById('f').addEventListener('submit', async (e) => {
  e.preventDefault();
  const err = document.getElementById('err');
  err.textContent = '';
  try {
    const pw = document.getElementById('pw').value;
    const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(pw), 'PBKDF2', false, ['deriveKey']);
    const key = await crypto.subtle.deriveKey(
      { name: 'PBKDF2', hash: 'SHA-256', salt: b64(CONTAINER.kdf.salt), iterations: CONTAINER.kdf.iterations },
      base, { name: 'AES-GCM', length: 256 }, false, ['decrypt']);
    const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: b64(CONTAINER.cipher.iv) }, key, b64(CONTAINER.data));
    const html = new TextDecoder().decode(plain);
    document.open(); document.write(html); document.close();
  } catch {
    err.textContent = 'Wrong password.';
  }
});
</script>
</body>
</html>`;
}

export const exportService = {
  async entryAsMarkdown(entry: Entry, media?: MediaItem[]) {
    downloadText(toMarkdown(entry, await portableMedia(media)), `${entry.date}-anamnesis.md`, 'text/markdown');
  },

  entryAsText(entry: Entry) {
    const tags = entry.tags.length ? `\nTags: ${entry.tags.join(', ')}` : '';
    downloadText(
      `${entry.title || 'Untitled'}\n${entry.date}${tags}\n\n${htmlToText(entryHtml(entry))}`,
      `${entry.date}-anamnesis.txt`,
      'text/plain',
    );
  },

  async entryAsHTML(entry: Entry, media?: MediaItem[]) {
    downloadText(toHTML(entry, await portableMedia(media)), `${entry.date}-anamnesis.html`, 'text/html');
  },

  /**
   * v0.7.5 N4 — "Save as PDF". Opens the themed export HTML in a new window and
   * triggers the print dialog, where the user picks "Save as PDF". Reuses the
   * existing single-entry export HTML (no new format). Returns false if the
   * popup was blocked.
   */
  entryAsPdf(entry: Entry, media?: MediaItem[]): boolean {
    return printHtml(toHTML(entry, media));
  },

  /** Returns the number of exported entries (0 = nothing to export). */
  allAsMarkdown(entries: Entry[]): number {
    if (!entries.length) return 0;
    const content = [...entries]
      .sort((a, b) => a.date.localeCompare(b.date))
      .map(e => toMarkdown(e))
      .join('\n\n---\n\n');
    downloadText(content, 'anamnesis-diary.md', 'text/markdown');
    return entries.length;
  },

  yearAsMarkdown(entries: Entry[], year: string): number {
    const filtered = entries.filter(e => e.date.startsWith(year));
    if (!filtered.length) return 0;
    const content = [...filtered]
      .sort((a, b) => a.date.localeCompare(b.date))
      .map(e => toMarkdown(e))
      .join('\n\n---\n\n');
    downloadText(content, `anamnesis-${year}.md`, 'text/markdown');
    return filtered.length;
  },

  byTagAsMarkdown(entries: Entry[], tag: string): number {
    const filtered = entries.filter(e => e.tags.includes(tag));
    if (!filtered.length) return 0;
    const content = [...filtered]
      .sort((a, b) => a.date.localeCompare(b.date))
      .map(e => toMarkdown(e))
      .join('\n\n---\n\n');
    const safeTag = tag.replace(/[^a-zA-Z0-9_-]/g, '_');
    downloadText(content, `anamnesis-tag-${safeTag}.md`, 'text/markdown');
    return filtered.length;
  },

  bookmarkedAsMarkdown(entries: Entry[]): number {
    const filtered = entries.filter(e => e.bookmarked);
    if (!filtered.length) return 0;
    const content = [...filtered]
      .sort((a, b) => a.date.localeCompare(b.date))
      .map(e => toMarkdown(e))
      .join('\n\n---\n\n');
    downloadText(content, 'anamnesis-bookmarks.md', 'text/markdown');
    return filtered.length;
  },

  dateRangeAsMarkdown(entries: Entry[], from: string, to: string): number {
    // Tolerate reversed inputs instead of silently exporting nothing.
    const [lo, hi] = from <= to ? [from, to] : [to, from];
    const filtered = entries.filter(e => e.date >= lo && e.date <= hi);
    if (!filtered.length) return 0;
    const content = [...filtered]
      .sort((a, b) => a.date.localeCompare(b.date))
      .map(e => toMarkdown(e))
      .join('\n\n---\n\n');
    downloadText(content, `anamnesis-${lo}-to-${hi}.md`, 'text/markdown');
    return filtered.length;
  },

  /** Themed HTML export of a date range with embedded media (incl. inline). */
  async dateRangeAsHTML(entries: Entry[], from: string, to: string, allMedia: MediaItem[], password?: string): Promise<number> {
    const [lo, hi] = from <= to ? [from, to] : [to, from];
    const filtered = entries.filter(e => e.date >= lo && e.date <= hi);
    if (!filtered.length) return 0;
    let html = buildCollectionHtml(`Diary · ${lo} to ${hi}`, filtered, allMedia);
    if (password) html = await protectHtml(html, password);
    downloadText(html, `anamnesis-${lo}-to-${hi}${password ? '-protected' : ''}.html`, 'text/html');
    return filtered.length;
  },

  /** Themed HTML export of all entries carrying a tag. */
  async tagAsHTML(entries: Entry[], tag: string, allMedia: MediaItem[], password?: string): Promise<number> {
    const filtered = entries.filter(e => e.tags.includes(tag));
    if (!filtered.length) return 0;
    let html = buildCollectionHtml(`Diary · #${tag}`, filtered, allMedia);
    if (password) html = await protectHtml(html, password);
    const safeTag = tag.replace(/[^a-zA-Z0-9_-]/g, '_');
    downloadText(html, `anamnesis-tag-${safeTag}${password ? '-protected' : ''}.html`, 'text/html');
    return filtered.length;
  },

  /** Wrap any markdown export in the encrypted container (plain text has no
   *  native protection). */
  async markdownProtected(content: string, filename: string, password: string): Promise<void> {
    const wrapped = await encryptString(content, password, 'export-markdown');
    downloadText(wrapped, filename.replace(/\.md$/, '') + '.md.encrypted.json', 'application/json');
  },

  /**
   * Exports the diary as a ZIP of per-date folders (markdown + JSON + media +
   * voice notes + transcripts) and embeds a complete restorable v3 backup as
   * `anamnesis-backup.json` at the root. Returns the entry count.
   */
  async diaryAsZIP(
    diaryId: string,
    diaryName: string,
    entries: Entry[],
    audioNotes: AudioNote[],
    allMedia: MediaItem[],
  ): Promise<number> {
    if (!entries.length) return 0;
    const zip = new JSZip();

    for (const entry of entries) {
      const folder = zip.folder(entry.date);
      if (!folder) continue;

      const entryMedia = allMedia.filter(m => m.entryId === entry.id);
      const mediaList: { id: string; filename: string; caption: string }[] = [];

      for (const item of entryMedia) {
        let ext = 'png';
        if (item.type === 'video') ext = 'mp4';
        else if (item.type === 'gif') ext = 'gif';
        else if (item.dataUrl.includes('image/jpeg')) ext = 'jpg';
        else if (item.dataUrl.includes('image/webp')) ext = 'webp';

        const safeCaption = (item.caption || 'attachment').replace(/[^a-zA-Z0-9_.-]/g, '_');
        const filename = `${safeCaption}_${item.id.slice(0, 8)}.${ext}`;
        mediaList.push({ id: item.id, filename, caption: item.caption || 'Attachment' });

        try {
          const blob = await (await fetch(item.dataUrl)).blob();
          folder.file(filename, blob);
        } catch (err) {
          console.error(`Failed to export media ${item.id}`, err);
        }
      }

      const entryAudioNotes = audioNotes.filter(n => n.entryId === entry.id);
      for (const note of entryAudioNotes) {
        try {
          // Audio may live in IndexedDB (audioStorage) or inline on the note.
          let blob: Blob | null = null;
          const storedBlob = await audioStorage.get(note.id);
          if (storedBlob) {
            blob = storedBlob;
          } else if (note.audioUrl && note.audioUrl.startsWith('data:')) {
            blob = dataUrlToBlob(note.audioUrl);
          }
          if (blob) {
            folder.file(`voice_note_${note.id.slice(0, 8)}.webm`, blob);
          }
          if (note.transcript) {
            folder.file(`voice_note_${note.id.slice(0, 8)}_transcript.txt`, note.transcript);
          }
        } catch (err) {
          console.error(`Failed to export audio note ${note.id}`, err);
        }
      }

      const markdownContent = toMarkdownWithRelativePaths(entry, mediaList);
      folder.file('entry.md', markdownContent);
      folder.file('entry.json', JSON.stringify(entry, null, 2));
    }

    // Embed a complete machine-restorable backup alongside the human-readable
    // files, so a ZIP export is also a real backup.
    try {
      const full = await buildFullBackup(diaryId, diaryName, entries, audioNotes);
      zip.file('anamnesis-backup.json', JSON.stringify(full));
    } catch (err) {
      console.error('Failed to embed backup JSON in ZIP', err);
    }

    const content = await zip.generateAsync({ type: 'blob' });
    const safeName = (diaryName || 'diary').replace(/[^a-zA-Z0-9_-]/g, '_');
    downloadBlob(content, `anamnesis-${safeName}-export-${new Date().toISOString().slice(0, 10)}.zip`);
    return entries.length;
  },
};
