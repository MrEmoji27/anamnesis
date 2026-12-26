// @vitest-environment jsdom
import { describe, it, expect } from 'vitest';
import { parseDocumentImport } from './contentImport';
import { buildCollectionHtml } from './exportService';
import { normalizeEntry } from './backup';
import type { Entry } from '../types';

describe('parseDocumentImport', () => {
  it('imports a single-entry HTML export losslessly into one entry', () => {
    const html = '<!DOCTYPE html><html><head><title>My Day</title></head><body>' +
      '<h1>My Day</h1><p class="meta">2026-06-01</p>' +
      '<div class="content"><p>Hello <strong>world</strong></p></div></body></html>';
    const parsed = parseDocumentImport(html, 'anamnesis-2026-06-01.html')!;
    expect(parsed).toBeTruthy();
    expect(parsed.entries).toHaveLength(1);
    const e = parsed.entries[0];
    expect(e.documentFormat).toBe('html');
    expect(e.content).toContain('<strong>world</strong>');
    expect(e.date).toBe('2026-06-01');
    expect(e.title).toBe('My Day');
    expect(e.contentText).toBe('Hello world');
  });

  it('imports markdown as a best-effort HTML entry', () => {
    const parsed = parseDocumentImport('# Trip\n\n**great** day', 'trip.md')!;
    expect(parsed.entries).toHaveLength(1);
    expect(parsed.entries[0].documentFormat).toBe('html');
    expect(parsed.entries[0].content).toContain('<strong>great</strong>');
  });

  it('removes executable markup from imported HTML', () => {
    const parsed = parseDocumentImport(
      '<div class="content"><p onclick="alert(1)">Safe</p><script>alert(2)</script><a href="javascript:alert(3)">link</a></div>',
      'unsafe.html',
    )!;
    expect(parsed.entries[0].content).toContain('Safe');
    expect(parsed.entries[0].content).not.toContain('<script');
    expect(parsed.entries[0].content).not.toContain('onclick');
    expect(parsed.entries[0].content).not.toContain('javascript:');
  });

  it('returns null for JSON (handled by the backup importer)', () => {
    expect(parseDocumentImport('{"version":4,"entries":[]}', 'backup.json')).toBeNull();
  });
});

describe('parseDocumentImport — collection (multi-entry) HTML', () => {
  const entry = (id: string, date: string, content: string, title: string): Entry => ({
    id, date, title, content, tags: ['x'], bookmarked: false,
    createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z',
    documentFormat: 'html', contentText: '', contentMdBackup: null,
  });

  it('round-trips a multi-entry HTML export into one entry per article', () => {
    const html = buildCollectionHtml('Diary', [
      entry('a', '2026-06-01', '<p>first <strong>day</strong></p>', 'Day One'),
      entry('b', '2026-06-02', '<p>second day</p>', 'Day Two'),
    ], []);
    const parsed = parseDocumentImport(html, 'anamnesis-2026.html')!;
    expect(parsed.entries).toHaveLength(2);
    const dates = parsed.entries.map(e => e.date).sort();
    expect(dates).toEqual(['2026-06-01', '2026-06-02']);
    const one = parsed.entries.find(e => e.date === '2026-06-01')!;
    expect(one.documentFormat).toBe('html');
    expect(one.content).toContain('<strong>day</strong>');
    expect(one.title).toBe('Day One');
  });
});

describe('normalizeEntry preserves v0.7.4 storage fields', () => {
  it('keeps documentFormat / contentText / contentMdBackup on restore', () => {
    const e = normalizeEntry({
      id: 'e1', date: '2026-06-01', title: 'T', content: '<p>hi</p>',
      documentFormat: 'html', contentText: 'hi', contentMdBackup: 'hi-md',
      createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z',
    });
    expect(e.documentFormat).toBe('html');
    expect(e.contentText).toBe('hi');
    expect(e.contentMdBackup).toBe('hi-md');
  });

  it('leaves documentFormat null for a legacy (pre-0.7.4) backup entry', () => {
    const e = normalizeEntry({ id: 'e2', date: '2026-06-02', content: '**md**' });
    expect(e.documentFormat).toBeNull();
  });
});
