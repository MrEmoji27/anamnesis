// @vitest-environment jsdom
import { describe, it, expect } from 'vitest';
import {
  markdownToHtml, htmlToText, htmlToMarkdown, sniffFormat,
  inlineMediaIdsFromHtml, renderMediaEmbeds, MEDIA_EMBED_TAG,
} from './htmlContent';

describe('markdownToHtml', () => {
  it('converts headings, bold/italic, links and lists', () => {
    const html = markdownToHtml('# Title\n\n**b** and *i* and [x](https://x.test)\n\n- a\n- b');
    expect(html).toContain('<h1>Title</h1>');
    expect(html).toContain('<strong>b</strong>');
    expect(html).toContain('<em>i</em>');
    expect(html).toContain('<a href="https://x.test">x</a>');
    expect(html).toContain('<ul>');
    expect(html).toContain('<li><p>a</p></li>');
  });

  it('converts app-specific markers: %%color%%, <u>, ![[media:id]]', () => {
    const html = markdownToHtml('say %%red:hi%% and <u>under</u>\n\n![[media:abc123]]');
    expect(html).toContain('color:');
    expect(html).toContain('<u>under</u>');
    expect(html).toContain(`<${MEDIA_EMBED_TAG} data-id="abc123"></${MEDIA_EMBED_TAG}>`);
  });

  it('escapes raw HTML in the source', () => {
    expect(markdownToHtml('a <script>x</script>')).not.toContain('<script>');
  });
});

describe('htmlToText', () => {
  it('strips tags and media, collapses whitespace', () => {
    const t = htmlToText('<h1>Hi</h1><p>one <strong>two</strong></p><media-embed data-id="m"></media-embed>');
    expect(t).toBe('Hi one two');
  });
});

describe('inlineMediaIdsFromHtml', () => {
  it('finds media-embed ids (and legacy markers)', () => {
    const ids = inlineMediaIdsFromHtml('<media-embed data-id="x1"></media-embed> and ![[media:y2]]');
    expect([...ids].sort()).toEqual(['x1', 'y2']);
  });
});

describe('renderMediaEmbeds', () => {
  it('replaces embeds with caller HTML', () => {
    const out = renderMediaEmbeds('<p>a</p><media-embed data-id="z"></media-embed>', id => `<img data-x="${id}">`);
    expect(out).toBe('<p>a</p><img data-x="z">');
  });
});

describe('sniffFormat', () => {
  it('detects json / html / markdown by content and extension', () => {
    expect(sniffFormat('{"version":4,"entries":[]}')).toBe('json');
    expect(sniffFormat('<!DOCTYPE html><html><body><p>hi</p></body></html>')).toBe('html');
    expect(sniffFormat('# Heading\n\ntext')).toBe('markdown');
    expect(sniffFormat('<p>x</p>', 'note.md')).toBe('markdown'); // extension wins for .md non-json
    expect(sniffFormat('plain', 'page.html')).toBe('html');
  });
});

describe('htmlToMarkdown', () => {
  it('exports composition images as plain Markdown images with their caption', () => {
    const html = '<p>Before</p><media-embed data-id="m1" data-mode="float-right" data-caption="Coast"></media-embed><p>After</p>';
    expect(htmlToMarkdown(html, () => 'old')).toContain('![Coast](media:m1)');
  });
  it('produces readable markdown from rich HTML', () => {
    const md = htmlToMarkdown('<h2>T</h2><p><strong>b</strong> <em>i</em> <a href="u">l</a></p><ul><li><p>x</p></li></ul>');
    expect(md).toContain('## T');
    expect(md).toContain('**b**');
    expect(md).toContain('*i*');
    expect(md).toContain('[l](u)');
    expect(md).toContain('- x');
  });

  it('round-trips markdown → html → markdown for core constructs', () => {
    const src = '# Title\n\n**bold** text\n\n- one\n- two';
    const back = htmlToMarkdown(markdownToHtml(src));
    expect(back).toContain('# Title');
    expect(back).toContain('**bold** text');
    expect(back).toContain('- one');
    expect(back).toContain('- two');
  });
});

describe('htmlToMarkdown — v0.7.5 fidelity (task lists, code, sub/sup, nesting, quotes)', () => {
  it('serializes task lists with [x] / [ ] checkboxes', () => {
    const html =
      '<ul data-type="taskList">' +
      '<li data-type="taskItem" data-checked="true"><label><input type="checkbox" checked></label><div><p>done</p></div></li>' +
      '<li data-type="taskItem" data-checked="false"><label><input type="checkbox"></label><div><p>todo</p></div></li>' +
      '</ul>';
    expect(htmlToMarkdown(html)).toBe('- [x] done\n- [ ] todo');
  });

  it('fences code blocks with the language hint', () => {
    const html = '<pre><code class="language-js">const x = 1;\n</code></pre>';
    expect(htmlToMarkdown(html)).toBe('```js\nconst x = 1;\n```');
  });

  it('preserves sub/superscript as HTML (no portable markdown)', () => {
    const html = '<p>H<sub>2</sub>O and x<sup>2</sup></p>';
    expect(htmlToMarkdown(html)).toBe('H<sub>2</sub>O and x<sup>2</sup>');
  });

  it('indents nested lists by two spaces per level', () => {
    const html = '<ul><li><p>a</p><ul><li><p>a1</p></li></ul></li><li><p>b</p></li></ul>';
    expect(htmlToMarkdown(html)).toBe('- a\n  - a1\n- b');
  });

  it('keeps paragraph breaks in multi-paragraph blockquotes', () => {
    const html = '<blockquote><p>one</p><p>two</p></blockquote>';
    expect(htmlToMarkdown(html)).toBe('> one\n>\n> two');
  });

  it('renders a table as a GFM pipe table', () => {
    const html = '<table><tbody><tr><th>H1</th><th>H2</th></tr><tr><td>a</td><td>b</td></tr></tbody></table>';
    const md = htmlToMarkdown(html);
    expect(md).toContain('| H1 | H2 |');
    expect(md).toContain('| --- | --- |');
    expect(md).toContain('| a | b |');
  });

  it('round-trips a checked task item through markdownToHtml inline HTML for sub/sup', () => {
    // sub/sup survive because markdownToHtml passes inline HTML through.
    const md = htmlToMarkdown('<p>x<sub>i</sub></p>');
    expect(markdownToHtml(md)).toContain('<sub>i</sub>');
  });
});

describe('code blocks survive the round trip to Markdown', () => {
  // v0.8.5 added syntax highlighting, which wraps the code in <span class="hljs-*">
  // elements. The Markdown exporter reads textContent, so the spans are
  // invisible to it -- but nothing said so until this test.
  it('keeps the language and drops the highlight spans', () => {
    const html = '<pre><code class="language-js">'
      + '<span class="hljs-keyword">const</span> x = <span class="hljs-number">42</span>'
      + '</code></pre>';
    expect(htmlToMarkdown(html)).toBe('```js\nconst x = 42\n```');
  });

  it('still handles a block with no language', () => {
    expect(htmlToMarkdown('<pre><code>plain text</code></pre>')).toBe('```\nplain text\n```');
  });

  it('passes layout metadata and keeps older embeds full width', () => {
    const html = '<media-embed data-id="new" data-mode="float-left" data-width="390" data-caption="A &amp; B"></media-embed><media-embed data-id="old"></media-embed>';
    const layouts: unknown[] = [];
    renderMediaEmbeds(html, (_id, layout) => { layouts.push(layout); return ''; });
    expect(layouts).toEqual([
      { mode: 'float-left', width: 390, caption: 'A & B' },
      { mode: 'full-width', width: 280, caption: null },
    ]);
  });
});

describe('footnotes reach Markdown as footnotes', () => {
  const ref = (note: string) => `<sup data-footnote="${note}" class="footnote-ref"></sup>`;

  it('numbers them by position and lists them at the end', () => {
    const html = `<p>Coffee${ref('the good one')} and rain${ref('all afternoon')}.</p>`;
    expect(htmlToMarkdown(html)).toBe(
      'Coffee[^1] and rain[^2].\n\n[^1]: the good one\n[^2]: all afternoon',
    );
  });

  it('renumbers from position rather than from anything stored', () => {
    // The whole point of keeping the note on the marker: delete the first and
    // the second becomes [^1] with nothing to update.
    const html = `<p>Rain${ref('all afternoon')}.</p>`;
    expect(htmlToMarkdown(html)).toBe('Rain[^1].\n\n[^1]: all afternoon');
  });

  it('leaves an ordinary superscript alone', () => {
    expect(htmlToMarkdown('<p>x<sup>2</sup></p>')).toBe('x<sup>2</sup>');
  });

  it('ignores a marker with an empty note', () => {
    expect(htmlToMarkdown(`<p>Coffee${ref('')}.</p>`)).toBe('Coffee.');
  });

  it('flattens a note written across several lines', () => {
    expect(htmlToMarkdown(`<p>a${ref('one\ntwo')}</p>`)).toBe('a[^1]\n\n[^1]: one two');
  });
});

describe('links in exports (0.9.0)', () => {
  const html = '<p>Tea with <name-mention data-name-id="n_1">Mom</name-mention> on <day-link data-date="2026-09-12">Sat 12 September 2026</day-link>.</p>';

  it('writes a day as a wiki link and a name as @ with its current label', () => {
    expect(htmlToMarkdown(html, undefined, id => (id === 'n_1' ? 'Mum' : null))).toContain('Tea with @Mum on [[2026-09-12]].');
  });

  it('falls back to the saved words for a name that is gone, or with no names to ask', () => {
    expect(htmlToMarkdown(html, undefined, () => null)).toContain('@Mom');
    expect(htmlToMarkdown(html)).toContain('@Mom on [[2026-09-12]]');
  });

  it('keeps the visible words in plain text', () => {
    expect(htmlToText(html)).toContain('Tea with Mom on Sat 12 September 2026.');
  });
});
