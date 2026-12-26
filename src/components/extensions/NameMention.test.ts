// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { Editor } from '@tiptap/core';
import StarterKit from '@tiptap/starter-kit';
import { NodeSelection } from '@tiptap/pm/state';
import { NameMention, type NameLabelSource } from './NameMention';
import { onOpenNameRequest } from '../../document/dayLinkEvents';

function source(initial: Record<string, string>) {
  let labels = { ...initial };
  const subs = new Set<() => void>();
  const labelsSource: NameLabelSource = {
    labelOf: id => labels[id] ?? null,
    subscribe: fn => { subs.add(fn); return () => subs.delete(fn); },
  };
  return { labelsSource, set: (next: Record<string, string>) => { labels = next; subs.forEach(f => f()); } };
}

const make = (content: string, labels: NameLabelSource) => {
  const element = document.createElement('div');
  document.body.append(element);
  const editor = new Editor({ element, extensions: [StarterKit, NameMention.configure({ labels })], content });
  return { editor, element, done: () => { editor.destroy(); element.remove(); } };
};

describe('NameMention', () => {
  it('saves the current label, whatever words were stored', () => {
    const { labelsSource } = source({ n_mom: 'Mum' });
    const { editor, done } = make('<p>called <name-mention data-name-id="n_mom">Mom</name-mention></p>', labelsSource);
    expect(editor.getHTML()).toContain('<name-mention data-name-id="n_mom">Mum</name-mention>');
    done();
  });

  it('keeps the stored words for a name that is gone, marked as such', () => {
    const { labelsSource } = source({});
    const { editor, element, done } = make('<p><name-mention data-name-id="n_gone">Old friend</name-mention></p>', labelsSource);
    expect(editor.getHTML()).toContain('<name-mention data-name-id="n_gone">Old friend</name-mention>');
    const shown = element.querySelector('name-mention')!;
    expect(shown.textContent).toBe('Old friend');
    expect(shown.classList.contains('is-orphan')).toBe(true);
    done();
  });

  it('repaints in place on a rename, without changing the document', () => {
    const { labelsSource, set } = source({ n_mom: 'Mom' });
    const { editor, element, done } = make('<p>hi <name-mention data-name-id="n_mom">Mom</name-mention> there</p>', labelsSource);
    editor.commands.setTextSelection(3);
    const doc = editor.state.doc;
    const onUpdate = vi.fn();
    editor.on('update', onUpdate);
    set({ n_mom: 'Mum' });
    expect(element.querySelector('name-mention')!.textContent).toBe('Mum');
    expect(editor.state.doc).toBe(doc);
    expect(editor.state.selection.from).toBe(3);
    expect(onUpdate).not.toHaveBeenCalled();
    done();
  });

  it('shows a label with markup in it as plain characters', () => {
    const { labelsSource } = source({ n_odd: '<b>Tom</b> & "Jerry"' });
    const { editor, element, done } = make('<p><name-mention data-name-id="n_odd">x</name-mention></p>', labelsSource);
    expect(element.querySelector('name-mention b')).toBeNull();
    expect(element.querySelector('name-mention')!.textContent).toBe('<b>Tom</b> & "Jerry"');
    expect(editor.getHTML()).toContain('&lt;b&gt;Tom&lt;/b&gt;');
    done();
  });

  it('inserts from an id and deletes as one unit', () => {
    const { labelsSource } = source({ n_mom: 'Mom' });
    const { editor, done } = make('<p>see </p>', labelsSource);
    editor.chain().focus('end').insertNameMention('n_mom', 'Mom').run();
    expect(editor.getHTML()).toContain('data-name-id="n_mom"');
    editor.commands.deleteRange({ from: editor.state.selection.from - 1, to: editor.state.selection.from });
    expect(editor.getHTML()).not.toContain('name-mention');
    done();
  });

  it('asks to open the name on Enter while selected, but not a gone one', () => {
    const { labelsSource } = source({ n_mom: 'Mom' });
    const { editor, done } = make('<p>a <name-mention data-name-id="n_mom">x</name-mention> <name-mention data-name-id="n_gone">y</name-mention></p>', labelsSource);
    const seen = vi.fn();
    const off = onOpenNameRequest(seen);
    editor.view.dispatch(editor.state.tr.setSelection(NodeSelection.create(editor.state.doc, 3)));
    editor.view.dom.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    expect(seen).toHaveBeenCalledWith('n_mom');
    editor.view.dispatch(editor.state.tr.setSelection(NodeSelection.create(editor.state.doc, 5)));
    editor.view.dom.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    expect(seen).toHaveBeenCalledTimes(1);
    off();
    done();
  });

  it('degrades to its words in an editor that does not know it', () => {
    const element = document.createElement('div');
    const editor = new Editor({ element, extensions: [StarterKit], content: '<p>called <name-mention data-name-id="n_mom">Mom</name-mention></p>' });
    expect(editor.getText()).toContain('called Mom');
    editor.destroy();
  });
});
