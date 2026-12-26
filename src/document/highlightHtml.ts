/**
 * v0.8.5 - highlighting outside the editor.
 *
 * CodeBlockLowlight paints code through ProseMirror decorations, which exist
 * only while the editor is mounted. The HTML that reaches storage - and so the
 * reader - is a plain `<pre><code class="language-x">`, which meant a code
 * block was highlighted while you wrote it and grey the moment you read it
 * back.
 *
 * This walks the same lowlight instance over stored HTML and writes the spans
 * in. No new dependency: lowlight returns a hast tree, and turning that shape
 * into HTML is a dozen lines, where `hast-util-to-html` would be another
 * package for the same result.
 */
import { codeHighlighter } from './codeHighlight';

type HastNode = {
  type: string;
  tagName?: string;
  value?: string;
  properties?: { className?: string[] | string };
  children?: HastNode[];
};

const escapeHtml = (s: string): string =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** hast to HTML, for the only shape lowlight ever produces: spans and text. */
function hastToHtml(nodes: HastNode[]): string {
  return nodes.map(node => {
    if (node.type === 'text') return escapeHtml(node.value ?? '');
    if (node.type !== 'element' || node.tagName !== 'span') {
      return hastToHtml(node.children ?? []);
    }
    const raw = node.properties?.className;
    const classes = Array.isArray(raw) ? raw.join(' ') : (raw ?? '');
    const inner = hastToHtml(node.children ?? []);
    return classes ? `<span class="${escapeHtml(classes)}">${inner}</span>` : inner;
  }).join('');
}

/**
 * Add highlight spans to every code block in a piece of HTML.
 *
 * A block with no language, or one this app has no grammar for, is left
 * exactly as it was: unhighlighted code is fine, mangled code is not.
 */
export function highlightCodeBlocks(html: string): string {
  if (!html || typeof document === 'undefined' || !html.includes('<pre')) return html;
  const holder = document.createElement('div');
  holder.innerHTML = html;
  let touched = false;

  for (const code of holder.querySelectorAll('pre > code[class*="language-"]')) {
    const language = code.className.match(/language-([\w-]+)/)?.[1];
    if (!language || !codeHighlighter.registered(language)) continue;
    // textContent, so a block that somehow already carries spans is re-read
    // from its text rather than nested one highlight inside another.
    const source = code.textContent ?? '';
    if (!source) continue;
    try {
      const tree = codeHighlighter.highlight(language, source) as unknown as HastNode;
      code.innerHTML = hastToHtml(tree.children ?? []);
      touched = true;
    } catch {
      // An unhighlightable block stays a readable block.
    }
  }
  return touched ? holder.innerHTML : html;
}
