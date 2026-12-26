// @vitest-environment jsdom
/**
 * Highlighting in the editor is a ProseMirror decoration, so it exists only
 * while the editor is mounted. Everything that reads stored HTML -- the reader
 * above all -- needs the spans written in.
 */
import { describe, expect, it } from 'vitest';
import { highlightCodeBlocks } from './highlightHtml';

describe('highlightCodeBlocks', () => {
  it('adds spans to a block whose language it knows', () => {
    const out = highlightCodeBlocks('<pre><code class="language-js">const x = 1;</code></pre>');
    expect(out).toContain('hljs-keyword');
    expect(out).toContain('const');
  });

  it('leaves a language it has no grammar for exactly as it was', () => {
    // Unhighlighted code is fine. Mangled code is not.
    const html = '<pre><code class="language-brainfuck">+[-]</code></pre>';
    expect(highlightCodeBlocks(html)).toBe(html);
  });

  it('leaves a block with no language alone', () => {
    const html = '<pre><code>just words</code></pre>';
    expect(highlightCodeBlocks(html)).toBe(html);
  });

  it('does not touch html with no code in it at all', () => {
    const html = '<p>Coffee at the window</p>';
    expect(highlightCodeBlocks(html)).toBe(html);
  });

  it('keeps the code itself readable through the spans', () => {
    const out = highlightCodeBlocks('<pre><code class="language-js">const x = 1;</code></pre>');
    const holder = document.createElement('div');
    holder.innerHTML = out;
    expect(holder.querySelector('code')?.textContent).toBe('const x = 1;');
  });

  it('escapes what it writes back', () => {
    // The source is attacker-controlled in an imported entry.
    const out = highlightCodeBlocks('<pre><code class="language-js">const a = "&lt;img src=x onerror=1&gt;";</code></pre>');
    expect(out).not.toContain('<img src=x');
    expect(out).toContain('&lt;img');
  });

  it('re-reads from the text, so highlighting twice is not nested', () => {
    const once = highlightCodeBlocks('<pre><code class="language-js">const x = 1;</code></pre>');
    const twice = highlightCodeBlocks(once);
    const count = (s: string) => (s.match(/hljs-keyword/g) ?? []).length;
    expect(count(twice)).toBe(count(once));
  });

  it.each(['', '<pre></pre>'])('survives %p', html => {
    expect(() => highlightCodeBlocks(html)).not.toThrow();
  });
});
