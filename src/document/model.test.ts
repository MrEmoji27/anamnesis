import { describe, it, expect } from 'vitest';
import {
  documentFromLegacy,
  documentToLegacy,
  documentText,
  serializeDocument,
  deserializeDocument,
  DOCUMENT_VERSION,
} from './model';
import type { MediaItem } from '../types';

const media = (id: string, anchor?: number, extra: Partial<MediaItem> = {}): MediaItem => ({
  id,
  entryId: 'e1',
  type: 'image',
  dataUrl: 'data:image/png;base64,x',
  caption: extra.caption ?? '',
  width: 100,
  height: 100,
  createdAt: '2026-06-12T00:00:00.000Z',
  ...(anchor !== undefined ? { anchorCharOffset: anchor } : {}),
  ...extra,
});

const roundTrip = (content: string, items: MediaItem[] = []) =>
  documentToLegacy(documentFromLegacy(content, items));

describe('documentFromLegacy → documentToLegacy round-trip', () => {
  const samples = [
    '',
    'plain text',
    'multi\nline\n\ntext with **bold** and _italic_',
    'unicode: émojis 🎉👨‍👩‍👧‍👦 and ÆØÅ\nCRLF\r\nline',
    '# heading\n\n- list\n- items\n\n> quote\n\n```\ncode\n```\n',
    ' leading and trailing whitespace ',
  ];

  for (const content of samples) {
    it(`is lossless for ${JSON.stringify(content.slice(0, 30))}…`, () => {
      expect(roundTrip(content).content).toBe(content);
    });
  }

  it('is lossless with media in the middle, preserving the anchor', () => {
    const content = 'before the image and after';
    const { content: out, anchors } = roundTrip(content, [media('m1', 10)]);
    expect(out).toBe(content);
    expect(anchors.get('m1')).toBe(10);
  });

  it('handles media at offset 0 and at the very end', () => {
    const content = 'abc';
    const { content: out, anchors } = roundTrip(content, [media('m0', 0), media('mEnd', 3)]);
    expect(out).toBe(content);
    expect(anchors.get('m0')).toBe(0);
    expect(anchors.get('mEnd')).toBe(3);
  });

  it('clamps out-of-range anchors instead of corrupting text', () => {
    const content = 'short';
    const { content: out, anchors } = roundTrip(content, [media('big', 9999), media('neg', -5)]);
    expect(out).toBe(content);
    expect(anchors.get('big')).toBe(5);
    expect(anchors.get('neg')).toBe(0);
  });

  it('appends unanchored media at the end', () => {
    const content = 'text';
    const doc = documentFromLegacy(content, [media('loose')]);
    expect(doc.blocks[doc.blocks.length - 1]).toMatchObject({ kind: 'media', mediaId: 'loose' });
    expect(documentToLegacy(doc).content).toBe(content);
  });

  it('keeps placement order for media sharing one anchor', () => {
    const doc = documentFromLegacy('xy', [media('m2', 1), media('m1', 1)]);
    const ids = doc.blocks.filter(b => b.kind === 'media').map(b => (b as { mediaId: string }).mediaId);
    expect(ids).toEqual(['m2', 'm1']); // original array order preserved
  });

  it('copies layout fields and caption onto the MediaBlock', () => {
    const doc = documentFromLegacy('t', [
      media('m1', 0, { posX: 12, posY: 34, layoutWidth: 45, wrapMode: 'wrap', zIndex: 2, caption: 'cap' }),
    ]);
    expect(doc.blocks[0]).toMatchObject({
      kind: 'media',
      mediaId: 'm1',
      caption: 'cap',
      layout: { posX: 12, posY: 34, width: 45, wrapMode: 'wrap', zIndex: 2 },
    });
  });

  it('an empty entry still has one (empty) text block', () => {
    const doc = documentFromLegacy('', []);
    expect(doc.blocks).toEqual([{ kind: 'text', id: expect.any(String), markdown: '' }]);
  });

  it('documentText concatenates only text blocks', () => {
    const doc = documentFromLegacy('hello world', [media('m1', 5)]);
    expect(documentText(doc)).toBe('hello world');
  });
});

describe('serialization', () => {
  it('serialize → deserialize is identity', () => {
    const doc = documentFromLegacy('some **content**', [media('m1', 4)]);
    expect(deserializeDocument(serializeDocument(doc))).toEqual(doc);
  });

  it('rejects unknown versions and malformed payloads', () => {
    expect(() => deserializeDocument('{"version":99,"blocks":[]}')).toThrow(/unsupported/);
    expect(() => deserializeDocument('{"version":1,"blocks":[{"kind":"nope"}]}')).toThrow(/unknown block kind/);
    expect(() => deserializeDocument('not json')).toThrow();
  });

  it('current version marker is 1', () => {
    expect(DOCUMENT_VERSION).toBe(1);
  });
});
