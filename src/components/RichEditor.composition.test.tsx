// @vitest-environment jsdom
import { act, fireEvent, render, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { Editor } from '@tiptap/react';
import type { DiaryName, MediaItem } from '../types';
import type { MentionNames } from './MentionMenu';
import { RichEditor } from './RichEditor';

// jsdom does no layout: Range has no getClientRects, which ProseMirror calls
// when a command scrolls the caret into view. An empty answer is what a
// zero-size layout would give.
if (!Range.prototype.getClientRects) {
  Range.prototype.getClientRects = () => ({ length: 0, item: () => null, [Symbol.iterator]: function* () {} }) as unknown as DOMRectList;
}
if (!Range.prototype.getBoundingClientRect) Range.prototype.getBoundingClientRect = () => new DOMRect();

describe('RichEditor composition insertion', () => {
  it('holds the paste position while media storage is pending', async () => {
    let finish!: (items: MediaItem[]) => void;
    const onInsertFiles = vi.fn(() => new Promise<MediaItem[]>(resolve => { finish = resolve; }));
    let editor: Editor | null = null;
    const { container, unmount } = render(
      <RichEditor value="<p>start</p>" onChange={() => {}} onInsertFiles={onInsertFiles}
        onEditorReady={value => { editor = value; }} fontFamily="Georgia" fontSize="15px" lineHeight={27} />,
    );
    await waitFor(() => expect(editor).not.toBeNull());
    act(() => { editor!.commands.setTextSelection(6); });
    const file = new File(['image'], 'coast.png', { type: 'image/png' });
    fireEvent.paste(container.querySelector('.ProseMirror')!, { clipboardData: { files: [file], getData: () => '' } });
    expect(editor!.getHTML()).toContain('pending-');
    act(() => { editor!.chain().focus('end').insertContent('tail').run(); });
    await act(async () => {
      finish([{ id: 'stored', entryId: 'entry', type: 'image', dataUrl: 'blob:coast', caption: 'Coast', width: 300, height: 200, createdAt: '' }]);
      await Promise.resolve();
    });
    const html = editor!.getHTML();
    expect(html).toContain('data-id="stored"');
    expect(html).not.toContain('pending-');
    expect(html.indexOf('data-id="stored"')).toBeLessThan(html.indexOf('tail'));
    unmount();
  });

  it('leaves the caret in text after a pasted image, so typing never replaces it', async () => {
    // Found in the running app: paste a photo at the end of an entry, keep
    // typing, and the image was selected and the first keystroke deleted it.
    const item = { id: 'stored', entryId: 'entry', type: 'image', dataUrl: 'blob:coast', caption: 'Coast', width: 300, height: 200, createdAt: '' } as MediaItem;
    let editor: Editor | null = null;
    const { container, unmount } = render(
      <RichEditor value="<p>One two three.</p>" onChange={() => {}} onInsertFiles={async () => [item]}
        onEditorReady={value => { editor = value; }} fontFamily="Georgia" fontSize="15px" lineHeight={27} />,
    );
    await waitFor(() => expect(editor).not.toBeNull());
    act(() => { editor!.commands.focus('end'); });
    const file = new File(['image'], 'coast.png', { type: 'image/png' });
    fireEvent.paste(container.querySelector('.ProseMirror')!, { clipboardData: { files: [file], getData: () => '' } });
    await waitFor(() => expect(editor!.getHTML()).toContain('data-id="stored"'));
    expect(editor!.state.selection.$from.parent.isTextblock).toBe(true);
    act(() => { editor!.view.dispatch(editor!.state.tr.insertText('Four')); });
    const html = editor!.getHTML();
    expect(html).toContain('data-id="stored"');
    expect(html.indexOf('data-id="stored"')).toBeLessThan(html.indexOf('Four'));
    unmount();
  });

  // v0.9.0 - where a new image lands, found by using the running app: every
  // image used to float right at 280px with its file name as a caption.
  const stored = (id: string) => ({ id, entryId: 'entry', type: 'image', dataUrl: `blob:${id}`, caption: 'IMG_0931', width: 300, height: 200, createdAt: '' }) as MediaItem;
  const pasteInto = async (value: string, names: string[]) => {
    let editor: Editor | null = null;
    let n = 0;
    const { container, unmount } = render(
      <RichEditor value={value} onChange={() => {}} onInsertFiles={async files => files.map(() => stored(`m${++n}`))}
        onEditorReady={v => { editor = v; }} fontFamily="Georgia" fontSize="15px" lineHeight={27} />,
    );
    await waitFor(() => expect(editor).not.toBeNull());
    act(() => { editor!.commands.focus('end'); });
    const files = names.map(name => new File(['image'], name, { type: 'image/png' }));
    fireEvent.paste(container.querySelector('.ProseMirror')!, { clipboardData: { files, getData: () => '' } });
    await waitFor(() => expect(editor!.getHTML()).toContain(`data-id="m${names.length}"`));
    const html = editor!.getHTML();
    unmount();
    return html;
  };

  it('puts one image beside the line being written', async () => {
    const html = await pasteInto('<p>One two three.</p>', ['a.png']);
    expect(html).toContain('data-mode="float-right"');
    expect(html).toContain('data-width="280"');
  });

  it('stands an image on its own when the line is empty', async () => {
    const html = await pasteInto('<p>Above.</p><p></p>', ['a.png']);
    expect(html).toContain('data-mode="inline"');
    expect(html).not.toContain('float');
  });

  it('stands several images one under the other instead of floating them all', async () => {
    const html = await pasteInto('<p>One two three.</p>', ['a.png', 'b.png', 'c.png']);
    expect(html.match(/data-mode="inline"/g)).toHaveLength(3);
    expect(html).not.toContain('float');
  });

  it('does not caption a new image with its file name', async () => {
    const html = await pasteInto('<p>One two three.</p>', ['IMG_0931.png']);
    expect(html).toContain('data-caption=""');
    expect(html).not.toContain('IMG_0931');
  });

  it('turns "@yesterday" + Enter into a link to the day before this entry', async () => {
    let editor: Editor | null = null;
    const { container, unmount } = render(
      <RichEditor value="<p></p>" onChange={() => {}} docDate="2026-09-03" hasEntryOn={() => false}
        onEditorReady={value => { editor = value; }} fontFamily="Georgia" fontSize="15px" lineHeight={27} />,
    );
    await waitFor(() => expect(editor).not.toBeNull());
    act(() => { editor!.chain().focus('end').insertContent('see @yesterday').run(); });
    await waitFor(() => expect(container.querySelector('.mention-menu')).not.toBeNull());
    fireEvent.keyDown(editor!.view.dom, { key: 'Enter' });
    const html = editor!.getHTML();
    expect(html).toContain('<day-link data-date="2026-09-02">');
    expect(html).not.toContain('@yesterday');
    unmount();
  });

  it('leaves "@text" as typed on Escape', async () => {
    let editor: Editor | null = null;
    const { container, unmount } = render(
      <RichEditor value="<p></p>" onChange={() => {}} docDate="2026-09-03"
        onEditorReady={value => { editor = value; }} fontFamily="Georgia" fontSize="15px" lineHeight={27} />,
    );
    await waitFor(() => expect(editor).not.toBeNull());
    act(() => { editor!.chain().focus('end').insertContent('see @yesterday').run(); });
    await waitFor(() => expect(container.querySelector('.mention-menu')).not.toBeNull());
    fireEvent.keyDown(editor!.view.dom, { key: 'Escape' });
    await waitFor(() => expect(container.querySelector('.mention-menu')).toBeNull());
    expect(editor!.getHTML()).toContain('see @yesterday');
    unmount();
  });

  it('stays closed after Escape while you keep typing', async () => {
    let editor: Editor | null = null;
    const { container, unmount } = render(
      <RichEditor value="<p></p>" onChange={() => {}} docDate="2026-09-03"
        onEditorReady={value => { editor = value; }} fontFamily="Georgia" fontSize="15px" lineHeight={27} />,
    );
    await waitFor(() => expect(editor).not.toBeNull());
    act(() => { editor!.chain().focus('end').insertContent('@jack').run(); });
    await waitFor(() => expect(container.querySelector('.mention-menu')).not.toBeNull());
    fireEvent.keyDown(editor!.view.dom, { key: 'Escape' });
    await waitFor(() => expect(container.querySelector('.mention-menu')).toBeNull());
    act(() => { editor!.chain().insertContent(' said').run(); });
    await new Promise(r => setTimeout(r, 30));
    expect(container.querySelector('.mention-menu')).toBeNull();
    unmount();
  });

  it('does not open in a code block, where @ is code', async () => {
    let editor: Editor | null = null;
    const { container, unmount } = render(
      <RichEditor value="<pre><code>class A {}</code></pre>" onChange={() => {}} docDate="2026-09-03"
        onEditorReady={value => { editor = value; }} fontFamily="Georgia" fontSize="15px" lineHeight={27} />,
    );
    await waitFor(() => expect(editor).not.toBeNull());
    act(() => { editor!.chain().focus('start').insertContent('@today').run(); });
    await new Promise(r => setTimeout(r, 30));
    expect(container.querySelector('.mention-menu')).toBeNull();
    unmount();
  });

  it('keeps selected-text attachment as an annotation', async () => {
    let editor: Editor | null = null;
    const item = { id: 'attached', entryId: 'entry', type: 'image', dataUrl: 'blob:attached', caption: 'Attached', width: 10, height: 10, createdAt: '' } as MediaItem;
    const { container, unmount } = render(
      <RichEditor value="<p>annotate me</p>" onChange={() => {}} onInsertFiles={async () => [item]}
        onEditorReady={value => { editor = value; }} fontFamily="Georgia" fontSize="15px" lineHeight={27} />,
    );
    await waitFor(() => expect(editor).not.toBeNull());
    act(() => { editor!.commands.setTextSelection({ from: 1, to: 9 }); });
    fireEvent.click(container.querySelector('button[title="Attach image to selected text or insert image at caret"]')!);
    const file = new File(['image'], 'attachment.png', { type: 'image/png' });
    fireEvent.change(container.querySelector('input[aria-label="Insert media"]')!, { target: { files: [file] } });
    await waitFor(() => expect(editor!.getHTML()).toContain('data-media-id="attached"'));
    expect(editor!.getHTML()).not.toContain('<media-embed');
    unmount();
  });

  const nameList = (names: DiaryName[], create = vi.fn((label: string) => ({
    id: 'n_new', diaryId: 'd1', label, kind: 'person' as const, mergedInto: null, createdAt: '', updatedAt: '',
  }))): MentionNames => ({ names, canCreate: true, usage: () => new Map(), create });

  it('turns "@Mom" + Enter into a new name and mentions it', async () => {
    let editor: Editor | null = null;
    const names = nameList([]);
    const { container, unmount } = render(
      <RichEditor value="<p></p>" onChange={() => {}} docDate="2026-09-03" mentionNames={names}
        onEditorReady={value => { editor = value; }} fontFamily="Georgia" fontSize="15px" lineHeight={27} />,
    );
    await waitFor(() => expect(editor).not.toBeNull());
    act(() => { editor!.chain().focus('end').insertContent('called @Mom').run(); });
    await waitFor(() => expect(container.querySelector('.mention-menu')?.textContent).toContain('Create “Mom”'));
    fireEvent.keyDown(editor!.view.dom, { key: 'Enter' });
    expect(names.create).toHaveBeenCalledWith('Mom');
    expect(editor!.getHTML()).toContain('<name-mention data-name-id="n_new">Mom</name-mention>');
    expect(editor!.getHTML()).not.toContain('@Mom');
    unmount();
  });

  it('picks an existing name first and makes nothing new', async () => {
    let editor: Editor | null = null;
    const names = nameList([{ id: 'n_mum', diaryId: 'd1', label: 'Mum', kind: 'person', mergedInto: null, createdAt: '', updatedAt: '' }]);
    const { container, unmount } = render(
      <RichEditor value="<p></p>" onChange={() => {}} docDate="2026-09-03" mentionNames={names}
        onEditorReady={value => { editor = value; }} fontFamily="Georgia" fontSize="15px" lineHeight={27} />,
    );
    await waitFor(() => expect(editor).not.toBeNull());
    act(() => { editor!.chain().focus('end').insertContent('@mu').run(); });
    await waitFor(() => expect(container.querySelector('.mention-menu')).not.toBeNull());
    fireEvent.keyDown(editor!.view.dom, { key: 'Enter' });
    expect(names.create).not.toHaveBeenCalled();
    expect(editor!.getHTML()).toContain('data-name-id="n_mum"');
    unmount();
  });

  it('lets Enter end a sentence after "@Mom went home" rather than make a name', async () => {
    let editor: Editor | null = null;
    const names = nameList([]);
    const { container, unmount } = render(
      <RichEditor value="<p></p>" onChange={() => {}} docDate="2026-09-03" mentionNames={names}
        onEditorReady={value => { editor = value; }} fontFamily="Georgia" fontSize="15px" lineHeight={27} />,
    );
    await waitFor(() => expect(editor).not.toBeNull());
    act(() => { editor!.chain().focus('end').insertContent('@Mom went home').run(); });
    await waitFor(() => expect(container.querySelector('.mention-menu')).not.toBeNull());
    fireEvent.keyDown(editor!.view.dom, { key: 'Enter' });
    expect(names.create).not.toHaveBeenCalled();
    expect(editor!.getHTML()).not.toContain('name-mention');
    expect(editor!.getHTML()).toContain('@Mom went home');
    unmount();
  });
});
