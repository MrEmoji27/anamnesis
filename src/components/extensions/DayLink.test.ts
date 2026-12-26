// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { Editor } from '@tiptap/core';
import StarterKit from '@tiptap/starter-kit';
import { NodeSelection } from '@tiptap/pm/state';
import { DayLink } from './DayLink';
import { onOpenDayRequest, requestOpenDay } from '../../document/dayLinkEvents';

const make = (content: string) => {
  const element = document.createElement('div');
  document.body.append(element);
  const editor = new Editor({ element, extensions: [StarterKit, DayLink], content });
  return { editor, done: () => { editor.destroy(); element.remove(); } };
};

describe('DayLink', () => {
  it('round-trips as an absolute date', () => {
    const { editor, done } = make('<p>see <day-link data-date="2026-09-12">whatever</day-link> ok</p>');
    const html = editor.getHTML();
    expect(html).toContain('<day-link data-date="2026-09-12">Sat 12 September 2026</day-link>');
    done();
  });

  it('inserts from a date and deletes as one unit', () => {
    const { editor, done } = make('<p>see </p>');
    editor.chain().focus('end').insertDayLink('2026-09-02').run();
    expect(editor.getHTML()).toContain('data-date="2026-09-02"');
    editor.commands.deleteRange({ from: editor.state.selection.from - 1, to: editor.state.selection.from });
    expect(editor.getHTML()).not.toContain('day-link');
    done();
  });

  it('refuses a malformed date', () => {
    const { editor, done } = make('<p>x</p>');
    expect(editor.commands.insertDayLink('12/9/2026')).toBe(false);
    done();
  });

  it('asks to open the day on Enter while selected', () => {
    const { editor, done } = make('<p>a <day-link data-date="2026-09-12">x</day-link> b</p>');
    const seen = vi.fn();
    const off = onOpenDayRequest(seen);
    let pos = -1;
    editor.state.doc.descendants((n, p) => { if (n.type.name === 'dayLink') pos = p; });
    editor.view.dispatch(editor.state.tr.setSelection(NodeSelection.create(editor.state.doc, pos)));
    editor.view.dom.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    expect(seen).toHaveBeenCalledWith('2026-09-12');
    off();
    done();
  });
});

describe('DayLink clicks', () => {
  const clickProp = (editor: Editor) => {
    const plugin = editor.state.plugins.find(p => (p as unknown as { key: string }).key.startsWith('dayLinkOpen'))!;
    return plugin.props.handleClickOn!.bind(plugin);
  };
  const linkAt = (editor: Editor) => {
    let pos = -1;
    editor.state.doc.descendants((n, p) => { if (n.type.name === 'dayLink') pos = p; });
    return { pos, node: editor.state.doc.nodeAt(pos)! };
  };

  it('a plain click in an editable entry does not leave the day', () => {
    const { editor, done } = make('<p>a <day-link data-date="2026-09-12">x</day-link></p>');
    const seen = vi.fn(); const off = onOpenDayRequest(seen);
    const { pos, node } = linkAt(editor);
    clickProp(editor)(editor.view, pos, node, pos, new MouseEvent('click'), true);
    expect(seen).not.toHaveBeenCalled();
    off(); done();
  });

  it('Ctrl+click opens the day', () => {
    const { editor, done } = make('<p>a <day-link data-date="2026-09-12">x</day-link></p>');
    const seen = vi.fn(); const off = onOpenDayRequest(seen);
    const { pos, node } = linkAt(editor);
    clickProp(editor)(editor.view, pos, node, pos, new MouseEvent('click', { ctrlKey: true }), true);
    expect(seen).toHaveBeenCalledWith('2026-09-12');
    off(); done();
  });

  it('a plain click opens the day in a read-only entry', () => {
    const { editor, done } = make('<p>a <day-link data-date="2026-09-12">x</day-link></p>');
    editor.setEditable(false);
    const seen = vi.fn(); const off = onOpenDayRequest(seen);
    const { pos, node } = linkAt(editor);
    clickProp(editor)(editor.view, pos, node, pos, new MouseEvent('click'), true);
    expect(seen).toHaveBeenCalledWith('2026-09-12');
    off(); done();
  });
});

describe('opening a day', () => {
  it('ignores anything that is not a real date', () => {
    const seen = vi.fn(); const off = onOpenDayRequest(seen);
    requestOpenDay('x');
    requestOpenDay('2026-02-30');
    requestOpenDay('2026-09-12');
    expect(seen.mock.calls).toEqual([['2026-09-12']]);
    off();
  });
});
