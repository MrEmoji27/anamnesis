// ─────────────────────────────────────────────────────────────────────────────
// v0.7.5 — find & replace for the current entry. Operates on the
// ProseMirror document (positions, not serialized HTML), so marks/structure are
// never corrupted. Ctrl/Cmd-F opens it scoped to the editor (see RichEditor).
// ─────────────────────────────────────────────────────────────────────────────

import { useCallback, useEffect, useMemo, useState } from 'react';
import { X, ChevronUp, ChevronDown, CaseSensitive } from 'lucide-react';
import type { Editor } from '@tiptap/react';
import { matchIndices } from '../document/findReplace';

type Range = { from: number; to: number };

/** Walk the PM doc's text nodes and map in-run offsets to document positions. */
function collectMatches(editor: Editor, query: string, caseSensitive: boolean): Range[] {
  if (!query) return [];
  const ranges: Range[] = [];
  editor.state.doc.descendants((node, pos) => {
    if (node.isText && node.text) {
      for (const i of matchIndices(node.text, query, caseSensitive)) {
        ranges.push({ from: pos + i, to: pos + i + query.length });
      }
    }
    return true;
  });
  return ranges;
}

export function FindReplace({ editor, onClose }: { editor: Editor; onClose: () => void }) {
  const [find, setFind] = useState('');
  const [replace, setReplace] = useState('');
  const [caseSensitive, setCaseSensitive] = useState(false);
  const [active, setActive] = useState(0);
  const [version, setVersion] = useState(0); // bump to recompute after an edit

  const matches = useMemo(
    () => collectMatches(editor, find, caseSensitive),
    [editor, find, caseSensitive, version],
  );

  const select = useCallback((i: number) => {
    if (!matches.length) return;
    const m = matches[((i % matches.length) + matches.length) % matches.length];
    editor.chain().setTextSelection({ from: m.from, to: m.to }).scrollIntoView().run();
  }, [editor, matches]);

  // Reset to the first hit whenever the query or case-mode changes.
  useEffect(() => {
    setActive(0);
    if (find && matches.length) select(0);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [find, caseSensitive]);

  const go = (delta: number) => {
    if (!matches.length) return;
    const next = (((active + delta) % matches.length) + matches.length) % matches.length;
    setActive(next);
    select(next);
  };

  const replaceRange = (m: Range) => {
    const c = editor.chain().focus();
    return replace ? c.insertContentAt({ from: m.from, to: m.to }, replace).run()
                   : c.deleteRange({ from: m.from, to: m.to }).run();
  };

  const doReplace = () => {
    if (!matches.length) return;
    replaceRange(matches[active % matches.length]);
    setVersion((v) => v + 1);
  };

  const doReplaceAll = () => {
    if (!matches.length) return;
    // Apply last → first so earlier positions stay valid as the doc shifts.
    [...matches].reverse().forEach(replaceRange);
    setVersion((v) => v + 1);
    setActive(0);
  };

  const count = matches.length ? `${(active % matches.length) + 1}/${matches.length}` : '0/0';

  return (
    <div
      className="find-replace"
      role="search"
      aria-label="Find and replace"
      onKeyDown={(e) => { if (e.key === 'Escape') { e.preventDefault(); onClose(); } }}
    >
      <div className="find-replace__row">
        <input
          autoFocus
          className="find-replace__input"
          value={find}
          onChange={(e) => setFind(e.target.value)}
          placeholder="Find"
          aria-label="Find"
          onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); go(e.shiftKey ? -1 : 1); } }}
        />
        <span className="find-replace__count" aria-live="polite">{count}</span>
        <button type="button" className="icon-button" onClick={() => go(-1)} disabled={!matches.length} title="Previous (Shift+Enter)" aria-label="Previous match"><ChevronUp size={14} /></button>
        <button type="button" className="icon-button" onClick={() => go(1)} disabled={!matches.length} title="Next (Enter)" aria-label="Next match"><ChevronDown size={14} /></button>
        <button type="button" className={`icon-button${caseSensitive ? ' is-active' : ''}`} onClick={() => setCaseSensitive((c) => !c)} title="Match case" aria-label="Match case" aria-pressed={caseSensitive}><CaseSensitive size={15} /></button>
        <button type="button" className="icon-button" onClick={onClose} title="Close (Esc)" aria-label="Close find"><X size={14} /></button>
      </div>
      <div className="find-replace__row">
        <input
          className="find-replace__input"
          value={replace}
          onChange={(e) => setReplace(e.target.value)}
          placeholder="Replace with"
          aria-label="Replace with"
        />
        <button type="button" className="find-replace__btn" onClick={doReplace} disabled={!matches.length}>Replace</button>
        <button type="button" className="find-replace__btn" onClick={doReplaceAll} disabled={!matches.length}>All</button>
      </div>
    </div>
  );
}
