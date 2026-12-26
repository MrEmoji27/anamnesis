// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { displayLinks, onOpenNameRequest, openNameMentionAt, requestOpenName, withCurrentNames } from './dayLinkEvents';

const labels: Record<string, string> = { n_mom: 'Mum', n_odd: '<b>Tom</b> & "Jerry"' };
const labelOf = (id: string) => labels[id] ?? null;

describe('displayLinks', () => {
  it('shows a name by its current label and makes it reachable with Tab', () => {
    const out = displayLinks('<p><name-mention data-name-id="n_mom">Mom</name-mention></p>', labelOf);
    expect(out).toBe('<p><name-mention tabindex="0" role="link" data-name-id="n_mom">Mum</name-mention></p>');
  });

  it('escapes a label, so a name is never markup', () => {
    const out = displayLinks('<name-mention data-name-id="n_odd">x</name-mention>', labelOf);
    expect(out).toContain('&lt;b&gt;Tom&lt;/b&gt; &amp; &quot;Jerry&quot;');
    expect(out).not.toContain('<b>');
  });

  it('keeps a deleted name as its stored words, not a link', () => {
    const out = displayLinks('<name-mention data-name-id="n_gone">Old friend</name-mention>', labelOf);
    expect(out).toBe('<name-mention data-name-id="n_gone" class="is-orphan">Old friend</name-mention>');
  });

  it('still makes day links focusable', () => {
    expect(displayLinks('<day-link data-date="2026-09-01">x</day-link>', labelOf)).toContain('<day-link tabindex="0" role="link" ');
  });
});

describe('opening a name', () => {
  it('asks for a known name under the pointer, and ignores a gone one', () => {
    const seen = vi.fn();
    const off = onOpenNameRequest(seen);
    const host = document.createElement('div');
    host.innerHTML = displayLinks('<name-mention data-name-id="n_mom">Mom</name-mention><name-mention data-name-id="n_gone">x</name-mention>', labelOf);
    const [known, gone] = host.querySelectorAll('name-mention');
    expect(openNameMentionAt(known)).toBe(true);
    expect(openNameMentionAt(gone)).toBe(false);
    expect(seen).toHaveBeenCalledWith('n_mom');
    requestOpenName('');
    expect(seen).toHaveBeenCalledTimes(1);
    off();
  });
});

describe('withCurrentNames', () => {
  it('relabels names for export and changes nothing else', () => {
    const html = '<p><name-mention data-name-id="n_mom">Mom</name-mention> <name-mention data-name-id="n_gone">Old friend</name-mention> <day-link data-date="2026-09-01">x</day-link></p>';
    expect(withCurrentNames(html, labelOf)).toBe(
      '<p><name-mention data-name-id="n_mom">Mum</name-mention> <name-mention data-name-id="n_gone">Old friend</name-mention> <day-link data-date="2026-09-01">x</day-link></p>',
    );
  });
});
