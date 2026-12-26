// @vitest-environment jsdom
import { describe, it, expect } from 'vitest';
import { Editor } from '@tiptap/core';
import StarterKit from '@tiptap/starter-kit';
import { toRange, selectionRange, selectedText, isSelectionEmpty, activeBlock, inEmptyTextblock } from './selection';

describe('toRange (pure)', () => {
  it('orders the pair and flags empty', () => {
    expect(toRange(3, 3)).toEqual({ from: 3, to: 3, empty: true });
    expect(toRange(5, 2)).toEqual({ from: 2, to: 5, empty: false });
    expect(toRange(2, 5)).toEqual({ from: 2, to: 5, empty: false });
  });
});

function makeEditor(content: string): Editor {
  return new Editor({ extensions: [StarterKit], content });
}

describe('selection helpers over a real editor', () => {
  it('reads selected text and range', () => {
    const editor = makeEditor('<p>hello world</p>');
    editor.commands.setTextSelection({ from: 1, to: 6 }); // "hello"
    expect(isSelectionEmpty(editor.state)).toBe(false);
    expect(selectedText(editor.state)).toBe('hello');
    const r = selectionRange(editor.state);
    expect(r.from).toBe(1); expect(r.to).toBe(6); expect(r.empty).toBe(false);
    editor.destroy();
  });

  it('reports the active top-level block', () => {
    const editor = makeEditor('<h1>Title</h1><p>Body</p>');
    editor.commands.setTextSelection(2); // inside the heading
    const block = activeBlock(editor.state);
    expect(block?.node.type.name).toBe('heading');
    editor.destroy();
  });

  it('detects an empty textblock (slash trigger)', () => {
    const editor = makeEditor('<p></p>');
    editor.commands.setTextSelection(1);
    expect(inEmptyTextblock(editor.state)).toBe(true);
    editor.destroy();
  });
});
