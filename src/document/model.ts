// ─────────────────────────────────────────────────────────────────────────────
// v0.7.0 — block-based document model
//
//   Entry.document = Block[]
//   Block = TextBlock  { id, markdown }
//         | MediaBlock { id, mediaId, layout, caption }
//
// The raw markdown string is kept verbatim inside TextBlocks: concatenating
// all TextBlock markdown reproduces the legacy `Entry.content` exactly, which
// is what makes the legacy → document migration lossless and reversible.
// Media anchors to its position between text blocks instead of a character
// offset, so edits elsewhere can no longer invalidate anchors.
// ─────────────────────────────────────────────────────────────────────────────

import type { LayoutMode, MediaItem, MediaWrapMode } from '../types';

export type MediaLayout = {
  mode: LayoutMode;
  posX?: number;        // 0–100, % of container width
  posY?: number;        // px offset from content top
  width?: number;       // display width as % of container
  wrapMode?: MediaWrapMode;
  zIndex?: number;
};

export type TextBlock = {
  kind: 'text';
  id: string;
  markdown: string;
};

export type MediaBlock = {
  kind: 'media';
  id: string;
  mediaId: string;
  layout: MediaLayout;
  caption: string;
};

export type Block = TextBlock | MediaBlock;

export const DOCUMENT_VERSION = 1 as const;

export type EntryDocument = {
  version: typeof DOCUMENT_VERSION;
  blocks: Block[];
};

let idCounter = 0;
export function newBlockId(): string {
  // Time-prefixed for rough ordering; counter guards same-millisecond calls.
  return `b${Date.now().toString(36)}${(idCounter++ % 1296).toString(36).padStart(2, '0')}`;
}

// ─────────────────────────────────────────────────────────────────────────────
// Legacy ⇄ document conversion
// ─────────────────────────────────────────────────────────────────────────────

const clamp = (n: number, lo: number, hi: number) => Math.min(Math.max(n, lo), hi);

/**
 * Convert a legacy entry (markdown string + media items with
 * `anchorCharOffset`) into an EntryDocument.
 *
 * Lossless: the markdown is split at media anchor offsets, never altered —
 * `documentToLegacy(documentFromLegacy(content, media)).content === content`
 * for every input. Media without an anchor is appended at the end of the
 * document; out-of-range anchors are clamped.
 */
export function documentFromLegacy(content: string, media: MediaItem[]): EntryDocument {
  // Stable sort by anchor (unanchored last, then placement order preserved).
  const anchored = media
    .map((m, i) => ({
      m,
      i,
      at: typeof m.anchorCharOffset === 'number' ? clamp(m.anchorCharOffset, 0, content.length) : Number.POSITIVE_INFINITY,
    }))
    .sort((a, b) => a.at - b.at || a.i - b.i);

  const blocks: Block[] = [];
  let cursor = 0;
  for (const { m, at } of anchored) {
    const cut = at === Number.POSITIVE_INFINITY ? content.length : at;
    if (cut > cursor) {
      blocks.push({ kind: 'text', id: newBlockId(), markdown: content.slice(cursor, cut) });
      cursor = cut;
    }
    blocks.push(mediaBlockFromItem(m));
  }
  if (cursor < content.length || blocks.length === 0) {
    blocks.push({ kind: 'text', id: newBlockId(), markdown: content.slice(cursor) });
  }
  return { version: DOCUMENT_VERSION, blocks };
}

export function mediaBlockFromItem(m: MediaItem): MediaBlock {
  const layout: MediaLayout = { mode: 'freeform' };
  if (m.posX !== undefined) layout.posX = m.posX;
  if (m.posY !== undefined) layout.posY = m.posY;
  if (m.layoutWidth !== undefined) layout.width = m.layoutWidth;
  if (m.wrapMode !== undefined) layout.wrapMode = m.wrapMode;
  if (m.zIndex !== undefined) layout.zIndex = m.zIndex;
  return { kind: 'media', id: newBlockId(), mediaId: m.id, layout, caption: m.caption };
}

export type LegacyProjection = {
  content: string;
  /** mediaId → char offset in `content` equivalent to the block position. */
  anchors: Map<string, number>;
};

/**
 * Project a document back onto the legacy shape (markdown string + per-media
 * char anchors). Used by the round-trip tests and as the compatibility path
 * that keeps `Entry.content` populated for one release.
 */
export function documentToLegacy(doc: EntryDocument): LegacyProjection {
  let content = '';
  const anchors = new Map<string, number>();
  for (const block of doc.blocks) {
    if (block.kind === 'text') content += block.markdown;
    else anchors.set(block.mediaId, content.length);
  }
  return { content, anchors };
}

/** Full markdown text of a document (ignores media). */
export function documentText(doc: EntryDocument): string {
  return doc.blocks.reduce((acc, b) => (b.kind === 'text' ? acc + b.markdown : acc), '');
}

// ─────────────────────────────────────────────────────────────────────────────
// (De)serialization — stored as JSON in the entry row (schema v2)
// ─────────────────────────────────────────────────────────────────────────────

export function serializeDocument(doc: EntryDocument): string {
  return JSON.stringify(doc);
}

export function deserializeDocument(json: string): EntryDocument {
  const parsed = JSON.parse(json) as EntryDocument;
  if (parsed?.version !== DOCUMENT_VERSION || !Array.isArray(parsed.blocks)) {
    throw new Error(`[anamnesis/document] unsupported document payload (version ${String(parsed?.version)})`);
  }
  for (const b of parsed.blocks) {
    if (b.kind !== 'text' && b.kind !== 'media') {
      throw new Error(`[anamnesis/document] unknown block kind: ${String((b as { kind?: unknown }).kind)}`);
    }
  }
  return parsed;
}
