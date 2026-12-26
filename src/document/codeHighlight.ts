/**
 * v0.8.5 - syntax highlighting for code blocks.
 *
 * Registered by hand rather than through lowlight's `all`, which pulls in
 * nearly two hundred grammars. These are the seven a diary actually collects:
 * the command you ran, the snippet you were stuck on, the config you fixed.
 *
 * An unknown language still renders as a plain code block, so nothing is lost
 * by the list being short.
 */
import { createLowlight } from 'lowlight';
import bash from 'highlight.js/lib/languages/bash';
import javascript from 'highlight.js/lib/languages/javascript';
import typescript from 'highlight.js/lib/languages/typescript';
import json from 'highlight.js/lib/languages/json';
import python from 'highlight.js/lib/languages/python';
import sql from 'highlight.js/lib/languages/sql';
import markdown from 'highlight.js/lib/languages/markdown';

export const CODE_LANGUAGES = ['bash', 'javascript', 'typescript', 'json', 'python', 'sql', 'markdown'] as const;

export const codeHighlighter = createLowlight({
  bash, javascript, typescript, json, python, sql, markdown,
});
