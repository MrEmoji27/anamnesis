// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { Editor } from '@tiptap/core';
import StarterKit from '@tiptap/starter-kit';
import { CompositionMedia } from './CompositionMedia';

describe('composition media document node', () => {
  it('opens a legacy media-embed and keeps it on save', () => {
    const editor = new Editor({
      extensions: [StarterKit, CompositionMedia],
      content: '<p>before</p><media-embed data-id="old"></media-embed><p>after</p>',
    });
    expect(editor.state.doc.child(1).type.name).toBe('mediaEmbed');
    expect(editor.state.doc.child(1).attrs.mode).toBe('full-width');
    expect(editor.getHTML()).toContain('data-id="old"');
    editor.destroy();
  });

  it('round-trips placement, size and caption without image bytes', () => {
    const editor = new Editor({
      extensions: [StarterKit, CompositionMedia],
      content: '<media-embed data-id="m1" data-mode="float-left" data-width="370" data-caption="Coast"></media-embed>',
    });
    const html = editor.getHTML();
    expect(html).toContain('data-mode="float-left"');
    expect(html).toContain('data-width="370"');
    expect(html).toContain('data-caption="Coast"');
    expect(html).not.toContain('data:image');
    editor.destroy();
  });
});

describe('composition media controls', () => {
  const item = { id: 'm1', entryId: 'e', type: 'image', dataUrl: 'blob:m1', caption: 'Coast', width: 800, height: 600, createdAt: '' } as const;

  function mount(content: string) {
    const element = document.createElement('div');
    document.body.append(element);
    const editor = new Editor({
      element,
      extensions: [StarterKit, CompositionMedia.configure({ provider: { getMedia: id => (id === 'm1' ? item : undefined) } })],
      content,
    });
    return { editor, element, cleanup: () => { editor.destroy(); element.remove(); } };
  }

  const key = (el: Element, k: string, shift = false) =>
    el.dispatchEvent(new KeyboardEvent('keydown', { key: k, shiftKey: shift, bubbles: true, cancelable: true }));

  it('exposes the resize handle as a slider with the current width', () => {
    const { element, cleanup } = mount('<media-embed data-id="m1" data-mode="float-left" data-width="280"></media-embed>');
    const handle = element.querySelector('.tt-media__resize')!;
    expect(handle.getAttribute('role')).toBe('slider');
    expect(handle.getAttribute('aria-valuenow')).toBe('280');
    expect(handle.getAttribute('aria-valuemin')).toBe('96');
    cleanup();
  });

  it('resizes from the keyboard: arrows, Shift for bigger steps, Home and End', () => {
    const { editor, element, cleanup } = mount('<media-embed data-id="m1" data-mode="float-left" data-width="280"></media-embed>');
    const handle = () => element.querySelector('.tt-media__resize')!;
    key(handle(), 'ArrowRight');
    expect(editor.getHTML()).toContain('data-width="296"');
    key(handle(), 'ArrowLeft', true);
    expect(editor.getHTML()).toContain('data-width="232"');
    key(handle(), 'Home');
    expect(editor.getHTML()).toContain('data-width="96"');
    key(handle(), 'End');
    expect(editor.getHTML()).not.toContain('data-width="96"');
    cleanup();
  });

  it('undoes a placement change', () => {
    const { editor, element, cleanup } = mount('<p>text</p><media-embed data-id="m1" data-mode="full-width" data-width="280"></media-embed>');
    (element.querySelector('button[title="Left placement"]') as HTMLButtonElement).click();
    expect(editor.getHTML()).toContain('data-mode="float-left"');
    editor.commands.undo();
    expect(editor.getHTML()).toContain('data-mode="full-width"');
    cleanup();
  });
});
