// @vitest-environment jsdom
import { describe, it, expect, vi } from 'vitest';
import { buildCollectionHtml, exportService, protectHtml } from './exportService';
import { downloadText } from './download';
import { decryptString } from './cryptoService';
import { makeMediaMarker } from '../document/mediaMarkers';
import type { Entry, MediaItem } from '../types';

vi.mock('./download', () => ({ downloadText: vi.fn(), downloadBlob: vi.fn() }));

const entry = (id: string, date: string, content: string, extra: Partial<Entry> = {}): Entry => ({
  id, date, title: extra.title ?? 'Trip', content, tags: extra.tags ?? [],
  bookmarked: false, createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z', ...extra,
});

const media = (id: string, entryId: string, caption = ''): MediaItem => ({
  id, entryId, type: 'image', dataUrl: `data:image/png;base64,${id}`, caption,
  width: 10, height: 10, createdAt: '2026-01-01T00:00:00Z',
});

describe('buildCollectionHtml', () => {
  it('renders entries in date order with escaped content', () => {
    const html = buildCollectionHtml('Test', [
      entry('b', '2026-06-02', 'second <script>alert(1)</script>'),
      entry('a', '2026-06-01', 'first'),
    ], []);
    expect(html.indexOf('first')).toBeLessThan(html.indexOf('second'));
    expect(html).not.toContain('<script>alert(1)</script>');
    expect(html).toContain('&lt;script&gt;');
  });

  it('renders inline media markers as embedded figures, and the rest as board', () => {
    const inline = media('inlineimg', 'e1', 'at the beach');
    const board = media('boardimg', 'e1');
    const html = buildCollectionHtml('T', [
      entry('e1', '2026-06-01', `before\n${makeMediaMarker('inlineimg')}\nafter`),
    ], [inline, board]);
    expect(html).toContain('class="inline-media composition-media"');
    expect(html).toContain(inline.dataUrl);
    expect(html).toContain('at the beach');
    expect(html).toContain('class="board"');
    expect(html).toContain(board.dataUrl);
    expect(html).not.toContain('![[media:');
  });

  it('converts basic markdown (bold/italic/links/bullets)', () => {
    const html = buildCollectionHtml('T', [
      entry('e1', '2026-06-01', '**bold** and *it* and [x](https://x.test)\n- item'),
    ], []);
    expect(html).toContain('<strong>bold</strong>');
    expect(html).toContain('<em>it</em>');
    expect(html).toContain('<a href="https://x.test">x</a>');
    expect(html).toContain('<li><p>item</p></li>');
  });

  it('keeps image placement, size and caption in HTML export', () => {
    const image = media('m1', 'e1', 'old caption');
    const html = buildCollectionHtml('T', [entry('e1', '2026-06-01',
      '<media-embed data-id="m1" data-mode="float-left" data-width="310" data-caption="new caption"></media-embed>',
      { documentFormat: 'html' },
    )], [image]);
    expect(html).toContain('data-mode="float-left"');
    expect(html).toContain('width:min(100%,310px)');
    expect(html).toContain('<figcaption>new caption</figcaption>');
  });
});

describe('protectHtml (self-decrypting export)', () => {
  it('embeds an encrypted container that decrypts back to the original html', async () => {
    const original = buildCollectionHtml('Secret', [entry('e1', '2026-06-01', 'private words')], []);
    const protectedPage = await protectHtml(original, 'pw123');

    expect(protectedPage).not.toContain('private words');
    expect(protectedPage).toContain('CONTAINER');
    expect(protectedPage).toContain('crypto.subtle');

    const match = protectedPage.match(/const CONTAINER = (\{.*?\});\n/s)!;
    expect(match).toBeTruthy();
    const containerJson = match[1].replace(/<\\\//g, '</');
    expect(await decryptString(containerJson, 'pw123')).toBe(original);
    await expect(decryptString(containerJson, 'wrong')).rejects.toThrow();
  });
});

describe('single-entry media downloads', () => {
  it('replaces temporary blob URLs with portable image bytes', async () => {
    // The desktop policy refuses fetch on a blob: URL. The export must not need it.
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new TypeError('Failed to fetch'));
    try {
      const image = {
        ...media('m1', 'e1', 'Coast'), dataUrl: 'blob:temporary',
        blob: new Blob(['image bytes'], { type: 'image/png' }),
      };
      const page = entry('e1', '2026-06-01', '<media-embed data-id="m1" data-mode="float-right"></media-embed>', { documentFormat: 'html' });
      await exportService.entryAsMarkdown(page, [image]);
      expect(vi.mocked(downloadText).mock.lastCall?.[0]).toContain('![Coast](data:image/png;base64,');
      await exportService.entryAsHTML(page, [image]);
      const html = String(vi.mocked(downloadText).mock.lastCall?.[0]);
      expect(html).toContain('data:image/png;base64,');
      expect(html).not.toContain('blob:temporary');
    } finally {
      fetchMock.mockRestore();
    }
  });
});
