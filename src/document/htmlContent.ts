// ─────────────────────────────────────────────────────────────────────────────
// v0.7.4 — content conversion utilities for the rich-text (TipTap) editor.
//
// The canonical entry content is now a rich **HTML** string (editor.getHTML()).
// This module is the single place that converts between formats:
//
//   • markdownToHtml()  — legacy markdown (incl. app markers %%color%%, <u>,
//                         ![[media:id]]) → TipTap-compatible HTML. Used by the
//                         lazy migration AND markdown import.
//   • htmlToText()      — rich HTML → cached plain text (search / AI indexing).
//   • htmlToMarkdown()  — rich HTML → best-effort markdown for the user's own
//                         external LLM ("AI-readable" export).
//   • inline media helpers — find media ids referenced inside the HTML so the
//                         board below the editor shows only the rest.
//   • sniffFormat()     — auto-detect HTML / Markdown / backup-JSON on import.
//
// Inline media is represented in the HTML as a single self-closing custom tag:
//   <media-embed data-id="ID"></media-embed>
// which round-trips losslessly through TipTap's HTML parser (see MediaEmbed
// node) and is swapped for the real <img>/<video> only in human-facing exports.
// ─────────────────────────────────────────────────────────────────────────────

import { COLOR_HEX, COLOR_MARKER_RE } from './colorMarkers';
import { MEDIA_MARKER_RE } from './mediaMarkers';
import { compositionAttrs, type CompositionAttrs } from './compositionMedia';

export const MEDIA_EMBED_TAG = 'media-embed';

/** Matches the inline media node as serialized by the MediaEmbed extension. */
export const MEDIA_EMBED_RE = /<media-embed[^>]*\bdata-id="([A-Za-z0-9_-]+)"[^>]*>\s*<\/media-embed>/gi;

function escHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

// ─── Inline markdown → HTML ──────────────────────────────────────────────────
// Applied to already block-stripped, NOT-yet-escaped text. We escape first,
// then re-introduce the small set of tags the app itself ever produced.
function inlineMdToHtml(text: string): string {
  let s = escHtml(text);

  // color highlight: %%color:text%% → colored span (escaped form of markers is
  // unchanged because % and : are not escaped).
  s = s.replace(COLOR_MARKER_RE, (full, id: string, inner: string) => {
    const hex = COLOR_HEX[id.toLowerCase()];
    return hex ? `<span style="color: ${hex}">${inner}</span>` : (inner ?? full);
  });

  // underline / sub / superscript: literal inline tags survive escaping as
  // &lt;u&gt; etc. — restore them so htmlToMarkdown's HTML round-trips (v0.7.5).
  s = s.replace(/&lt;u&gt;([\s\S]*?)&lt;\/u&gt;/gi, '<u>$1</u>');
  s = s.replace(/&lt;sub&gt;([\s\S]*?)&lt;\/sub&gt;/gi, '<sub>$1</sub>');
  s = s.replace(/&lt;sup&gt;([\s\S]*?)&lt;\/sup&gt;/gi, '<sup>$1</sup>');

  // bold / italic / strike / inline code
  s = s
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/(^|[^*])\*([^*\n]+)\*/g, '$1<em>$2</em>')
    .replace(/~~([^~]+)~~/g, '<s>$1</s>')
    .replace(/`([^`\n]+)`/g, '<code>$1</code>');

  // links [text](url)
  s = s.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_m, t: string, u: string) =>
    `<a href="${u.replace(/"/g, '%22')}">${t}</a>`);

  return s;
}

/**
 * Convert legacy app markdown (and the app-specific markers) into HTML that
 * TipTap can load with setContent(). Block-aware: headings, lists, blockquote,
 * horizontal rule, inline media markers (own paragraph), and paragraphs.
 */
export function markdownToHtml(md: string): string {
  if (!md || !md.trim()) return '';

  // Normalise standalone media markers onto their own lines so they become
  // their own block (they were inserted that way, but be defensive).
  const lines = md.replace(/\r\n/g, '\n').split('\n');

  const out: string[] = [];
  let listType: 'ul' | 'ol' | null = null;
  let paragraph: string[] = [];

  const flushParagraph = () => {
    if (paragraph.length) {
      out.push(`<p>${inlineMdToHtml(paragraph.join(' '))}</p>`);
      paragraph = [];
    }
  };
  const closeList = () => {
    if (listType) { out.push(`</${listType}>`); listType = null; }
  };

  for (const raw of lines) {
    const line = raw.replace(/\s+$/, '');

    // blank line → paragraph / list boundary
    if (!line.trim()) { flushParagraph(); closeList(); continue; }

    // inline-media marker on its own line → media-embed block
    const media = line.trim().match(/^!\[\[media:([A-Za-z0-9_-]+)\]\]$/);
    if (media) {
      flushParagraph(); closeList();
      out.push(`<${MEDIA_EMBED_TAG} data-id="${media[1]}"></${MEDIA_EMBED_TAG}>`);
      continue;
    }

    // horizontal rule
    if (/^---+$/.test(line.trim()) || /^\*\*\*+$/.test(line.trim())) {
      flushParagraph(); closeList();
      out.push('<hr>');
      continue;
    }

    // heading
    const h = line.match(/^(#{1,6})\s+(.*)$/);
    if (h) {
      flushParagraph(); closeList();
      const level = h[1].length;
      out.push(`<h${level}>${inlineMdToHtml(h[2])}</h${level}>`);
      continue;
    }

    // blockquote
    const q = line.match(/^>\s?(.*)$/);
    if (q) {
      flushParagraph(); closeList();
      out.push(`<blockquote><p>${inlineMdToHtml(q[1])}</p></blockquote>`);
      continue;
    }

    // bullet / ordered list item
    const bullet = line.match(/^\s*[-*•]\s+(.*)$/);
    const ordered = line.match(/^\s*\d+\.\s+(.*)$/);
    if (bullet || ordered) {
      flushParagraph();
      const want: 'ul' | 'ol' = bullet ? 'ul' : 'ol';
      if (listType !== want) { closeList(); out.push(`<${want}>`); listType = want; }
      const inner = (bullet ? bullet[1] : ordered![1]);
      out.push(`<li><p>${inlineMdToHtml(inner)}</p></li>`);
      continue;
    }

    // plain text → accumulate into the current paragraph
    closeList();
    paragraph.push(line);
  }

  flushParagraph();
  closeList();
  return out.join('');
}

// ─── HTML → plain text (cached content_text) ─────────────────────────────────

/** Strip all tags to a clean, single-spaced plain-text rendition. */
export function htmlToText(html: string): string {
  if (!html) return '';
  // Drop media-embed nodes entirely (no textual content).
  let s = html.replace(MEDIA_EMBED_RE, ' ');
  if (typeof DOMParser !== 'undefined') {
    try {
      const doc = new DOMParser().parseFromString(s, 'text/html');
      // Insert spaces at block boundaries so words don't run together.
      doc.querySelectorAll('p,div,li,h1,h2,h3,h4,h5,h6,br,blockquote,tr')
        .forEach(el => el.append(' '));
      const text = doc.body.textContent ?? '';
      return text.replace(/\s+/g, ' ').trim();
    } catch { /* fall through to regex */ }
  }
  s = s
    .replace(/<(br|\/p|\/div|\/li|\/h[1-6]|\/tr|\/blockquote)[^>]*>/gi, ' ')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&').replace(/&quot;/g, '"');
  return s.replace(/\s+/g, ' ').trim();
}

// ─── Inline media helpers ────────────────────────────────────────────────────

/** All media ids referenced inline in HTML content. */
export function inlineMediaIdsFromHtml(html: string): Set<string> {
  const ids = new Set<string>();
  if (!html) return ids;
  for (const m of html.matchAll(MEDIA_EMBED_RE)) ids.add(m[1]);
  // Tolerate legacy markdown markers too (an entry opened before migration).
  for (const m of html.matchAll(MEDIA_MARKER_RE)) ids.add(m[1]);
  // NOTE: media ANNOTATIONS (<span class="media-annotation" data-media-id>) are
  // intentionally NOT counted here — they don't render the image inline, so the
  // image must still appear in the export's attachments board (not be excluded).
  return ids;
}

/** Stable memo key for inline media ids. */
export function inlineMediaKeyFromHtml(html: string): string {
  return Array.from(inlineMediaIdsFromHtml(html)).sort().join(',');
}

// ─── Format detection (import) ───────────────────────────────────────────────

export type ContentFormat = 'json' | 'html' | 'markdown';

/** Best-effort sniff of an imported file's content. */
export function sniffFormat(raw: string, filename?: string): ContentFormat {
  const trimmed = raw.trimStart();
  const ext = filename?.toLowerCase().match(/\.([a-z0-9]+)$/)?.[1];

  if (ext === 'json') return 'json';
  if (ext === 'html' || ext === 'htm') return 'html';
  if (ext === 'md' || ext === 'markdown' || ext === 'txt') {
    // a .md that is actually our JSON backup is still JSON
    if (looksLikeJson(trimmed)) return 'json';
    return 'markdown';
  }

  if (looksLikeJson(trimmed)) return 'json';
  if (/^<!doctype html/i.test(trimmed) || /^<html[\s>]/i.test(trimmed) ||
      /<(p|div|h[1-6]|ul|ol|article|body|span|strong|em)[\s>]/i.test(trimmed)) {
    return 'html';
  }
  return 'markdown';
}

function looksLikeJson(s: string): boolean {
  if (!s.startsWith('{') && !s.startsWith('[')) return false;
  try { JSON.parse(s); return true; } catch { return false; }
}

// ─── HTML → Markdown (AI / portability export) ───────────────────────────────

/**
 * Best-effort, token-efficient markdown for feeding to an external LLM.
 * Rich-only styling (exact colors, font sizes, alignment) degrades gracefully —
 * HTML / JSON are the lossless paths.
 *
 * `mediaCaption(id)` lets the caller render inline media as an image reference
 * with its caption; omit it to drop inline media.
 */
export function htmlToMarkdown(
  html: string,
  mediaCaption?: (id: string) => string | undefined,
  /** v0.9.0 - what a mentioned name is called now; the saved words are used without it. */
  nameLabel?: (id: string) => string | null,
): string {
  if (!html) return '';
  if (typeof DOMParser === 'undefined') {
    // No DOM (shouldn't happen in app/jsdom) — strip to text as a last resort.
    return htmlToText(html);
  }
  const doc = new DOMParser().parseFromString(html, 'text/html');

  // v0.8.5 - footnotes. The marker carries its own text and the number is a CSS
  // counter on screen, so the number here is simply the position: walk them once
  // in document order and every [^n] agrees with what was rendered.
  const footnotes: string[] = [];
  const footnoteNumber = new Map<Element, number>();
  for (const el of doc.querySelectorAll('sup[data-footnote]')) {
    const note = (el.getAttribute('data-footnote') ?? '').trim();
    if (!note) continue;
    footnotes.push(note);
    footnoteNumber.set(el, footnotes.length);
  }

  // ── Inline marks ──────────────────────────────────────────────────────────
  const inline = (node: Node): string => {
    let s = '';
    node.childNodes.forEach(child => { s += serializeInline(child); });
    return s;
  };

  const serializeInline = (node: Node): string => {
    if (node.nodeType === Node.TEXT_NODE) return node.textContent ?? '';
    if (node.nodeType !== Node.ELEMENT_NODE) return '';
    const el = node as HTMLElement;
    const tag = el.tagName.toLowerCase();
    switch (tag) {
      case 'br': return '\n';
      case 'strong': case 'b': return `**${inline(el)}**`;
      case 'em': case 'i': return `*${inline(el)}*`;
      case 's': case 'strike': case 'del': return `~~${inline(el)}~~`;
      case 'u': return `<u>${inline(el)}</u>`;
      // Sub/superscript have no portable Markdown syntax — preserve as HTML so
      // the meaning round-trips (markdownToHtml passes raw inline HTML through).
      case 'sub': return `<sub>${inline(el)}</sub>`;
      case 'sup': {
        const n = footnoteNumber.get(el);
        // Real Markdown footnote syntax, so a note survives into anything that
        // reads Markdown rather than becoming a stray superscript.
        if (n) return `[^${n}]`;
        // A marker whose note was emptied is not a superscript, it is nothing.
        // Falling through would export <sup></sup>, which is visible as a gap.
        if (el.hasAttribute('data-footnote')) return '';
        return `<sup>${inline(el)}</sup>`;
      }
      case 'code': return `\`${inline(el)}\``;
      case 'a': return `[${inline(el)}](${el.getAttribute('href') ?? ''})`;
      case 'span': return inline(el); // colors/fonts dropped in markdown
      // v0.9.0 - links keep their meaning in Markdown: a day as a wiki link to
      // its date, a name as @ and what it is called now.
      case 'day-link': {
        const date = el.getAttribute('data-date') ?? '';
        return /^\d{4}-\d{2}-\d{2}$/.test(date) ? `[[${date}]]` : inline(el);
      }
      case 'name-mention': {
        const label = nameLabel?.(el.getAttribute('data-name-id') ?? '') ?? el.textContent ?? '';
        return label ? `@${label}` : '';
      }
      case MEDIA_EMBED_TAG: {
        const id = el.getAttribute('data-id') ?? '';
        const cap = el.getAttribute('data-caption') ?? mediaCaption?.(id);
        return cap !== undefined ? `\n\n![${cap}](media:${id})\n\n` : '';
      }
      case 'label': case 'input': return ''; // task-checkbox chrome
      default: return inline(el);
    }
  };

  // ── Block-level (recursive) ───────────────────────────────────────────────
  const serializeList = (listEl: HTMLElement, depth: number): string => {
    const isTask = listEl.getAttribute('data-type') === 'taskList';
    const ordered = listEl.tagName.toLowerCase() === 'ol';
    const indent = '  '.repeat(depth);
    const lines: string[] = [];
    let n = 0;
    listEl.querySelectorAll(':scope > li').forEach(li => {
      n += 1;
      let marker: string;
      if (isTask) {
        const checked = (li as HTMLElement).getAttribute('data-checked') === 'true';
        marker = `- [${checked ? 'x' : ' '}]`;
      } else {
        marker = ordered ? `${n}.` : '-';
      }
      // Split each item into its own inline text vs. nested sub-lists.
      const nested: HTMLElement[] = [];
      let text = '';
      li.childNodes.forEach(ch => {
        if (ch.nodeType === Node.ELEMENT_NODE) {
          const t = (ch as HTMLElement).tagName.toLowerCase();
          if (t === 'ul' || t === 'ol') { nested.push(ch as HTMLElement); return; }
          text += inline(ch);
        } else {
          text += ch.textContent ?? '';
        }
      });
      lines.push(`${indent}${marker} ${text.trim()}`);
      nested.forEach(nl => lines.push(serializeList(nl, depth + 1)));
    });
    return lines.join('\n');
  };

  const serializeBlocks = (parent: Node): string => {
    const blocks: string[] = [];
    parent.childNodes.forEach(node => {
      if (node.nodeType !== Node.ELEMENT_NODE) {
        const t = node.textContent?.trim();
        if (t) blocks.push(t);
        return;
      }
      const el = node as HTMLElement;
      const tag = el.tagName.toLowerCase();
      if (/^h[1-6]$/.test(tag)) {
        blocks.push(`${'#'.repeat(Number(tag[1]))} ${inline(el)}`);
      } else if (tag === 'p') {
        blocks.push(inline(el));
      } else if (tag === 'blockquote') {
        // Recurse so multi-paragraph quotes keep their paragraph breaks, each
        // line prefixed with "> " and a bare ">" between paragraphs.
        const inner = serializeBlocks(el);
        blocks.push(inner.split('\n').map(l => (l ? `> ${l}` : '>')).join('\n'));
      } else if (tag === 'hr') {
        blocks.push('---');
      } else if (tag === 'pre') {
        const codeEl = el.querySelector('code') ?? el;
        const lang = (codeEl.className.match(/language-([\w-]+)/)?.[1]) ?? '';
        const code = (codeEl.textContent ?? '').replace(/\n$/, '');
        blocks.push('```' + lang + '\n' + code + '\n```');
      } else if (tag === 'ul' || tag === 'ol') {
        blocks.push(serializeList(el, 0));
      } else if (tag === MEDIA_EMBED_TAG) {
        const out = serializeInline(el).trim();
        if (out) blocks.push(out);
      } else if (tag === 'table') {
        blocks.push(tableToMarkdown(el));
      } else if (tag === 'div' || tag === 'section' || tag === 'article') {
        const out = serializeBlocks(el).trim();
        if (out) blocks.push(out);
      } else {
        const out = inline(el).trim();
        if (out) blocks.push(out);
      }
    });
    const body = blocks.map(b => b.replace(/[ \t]+$/gm, '')).filter(Boolean).join('\n\n');
    // The notes themselves, once, at the end, in the order they were marked.
    if (!footnotes.length) return body;
    const notes = footnotes
      .map((note, i) => `[^${i + 1}]: ${note.replace(/\s*\n\s*/g, " ")}`)
      .join('\n');
    return body ? `${body}\n\n${notes}` : notes;
  };

  return serializeBlocks(doc.body).trim();
}

function tableToMarkdown(table: HTMLElement): string {
  const rows = Array.from(table.querySelectorAll('tr'));
  if (!rows.length) return '';
  const cellText = (r: Element) =>
    Array.from(r.querySelectorAll('th,td')).map(c => (c.textContent ?? '').replace(/\|/g, '\\|').trim());
  const header = cellText(rows[0]);
  const lines = [`| ${header.join(' | ')} |`, `| ${header.map(() => '---').join(' | ')} |`];
  rows.slice(1).forEach(r => lines.push(`| ${cellText(r).join(' | ')} |`));
  return lines.join('\n');
}

// ─── Export rendering ────────────────────────────────────────────────────────

/**
 * Replace inline media-embed nodes with caller-supplied HTML (real <img>/<video>
 * figures) for human-facing HTML/PDF exports. Everything else in the stored HTML
 * (marks, colors, tables, lists) is already export-ready.
 */
export function renderMediaEmbeds(
  html: string,
  renderEmbed: (id: string, layout: CompositionAttrs) => string,
): string {
  if (!html) return '';
  return html.replace(MEDIA_EMBED_RE, (match, id: string) => renderEmbed(id, compositionAttrs(match)));
}

/** Drop inline media-embed nodes entirely (e.g. when media isn't available). */
export function stripMediaEmbeds(html: string): string {
  return html ? html.replace(MEDIA_EMBED_RE, '') : '';
}
