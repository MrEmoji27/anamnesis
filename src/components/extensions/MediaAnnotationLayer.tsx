// ─────────────────────────────────────────────────────────────────────────────
// v0.7.7 — inline media as a word ANNOTATION (Wikipedia-style). The image is
// attached to a span of text via the MediaAnnotation mark; the text stays in the
// prose with a subtle marker. This layer adds the EDITOR interaction: hovering an
// annotated word shows a preview popover (thumbnail + View full size / Rename /
// Remove); clicking the popover's preview opens the full-size lightbox.
//
// v0.7.8 — the hover/popover mechanics are shared with the reader (see
// MediaAnnoPopover). This layer keeps the editor-only pieces: Rename / Remove
// (which edit the document), Ctrl/Cmd-click on an annotated word → lightbox
// (a plain click must keep placing the caret), and Alt+Enter with the caret
// inside an annotation → lightbox (keyboard access).
// ─────────────────────────────────────────────────────────────────────────────

import { useEffect } from 'react';
import type { Editor } from '@tiptap/react';
import type { MediaItem } from '../../types';
import { MediaAnnoPopover, useAnnotationHover } from '../MediaAnnoPopover';

/** First contiguous text range carrying a mediaAnnotation mark for `id`. Extends
 *  across adjacent text nodes (a word can be several nodes if it also has other
 *  marks), and stops at the first node past the run. */
function findAnnotationRange(editor: Editor, id: string): { from: number; to: number } | null {
  let from = -1;
  let to = -1;
  let done = false;
  editor.state.doc.descendants((node, pos) => {
    if (done) return false;
    const has = node.isText && node.marks.some(
      m => m.type.name === 'mediaAnnotation' && m.attrs.mediaId === id,
    );
    if (has) {
      if (from === -1) from = pos;
      to = pos + node.nodeSize;
      return false;
    }
    if (from !== -1) { done = true; return false; } // run ended
    return true;
  });
  return from === -1 ? null : { from, to };
}

/** The mediaId of the annotation at the current caret position, if any. */
function annotationIdAtCaret(editor: Editor): string | null {
  const { $from, empty } = editor.state.selection;
  const marks = empty ? ($from.marks() ?? []) : [];
  const mark = marks.find(m => m.type.name === 'mediaAnnotation');
  return (mark?.attrs.mediaId as string | undefined) ?? null;
}

export function MediaAnnotationLayer({ editor, media, onOpenMedia }: {
  editor: Editor;
  media: MediaItem[];
  onOpenMedia?: (item: MediaItem) => void;
}) {
  const byId = new Map(media.map(m => [m.id, m]));
  const { hover, keepOpen, close } = useAnnotationHover(editor.view.dom as HTMLElement);

  // v0.7.8 — Ctrl/Cmd-click an annotated word → open the media full size. A plain
  // click keeps its editing meaning (place the caret). Capture phase so the check
  // runs before ProseMirror's own mousedown handling.
  useEffect(() => {
    const dom = editor.view.dom as HTMLElement;
    const onClick = (e: MouseEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      const el = (e.target as HTMLElement)?.closest?.('.media-annotation[data-media-id]') as HTMLElement | null;
      if (!el) return;
      const item = media.find(m => m.id === el.getAttribute('data-media-id'));
      if (!item) return;
      e.preventDefault();
      e.stopPropagation();
      onOpenMedia?.(item);
    };
    dom.addEventListener('click', onClick, true);
    return () => dom.removeEventListener('click', onClick, true);
  }, [editor, media, onOpenMedia]);

  // v0.7.8 — keyboard access: Alt+Enter with the caret inside an annotated word
  // opens its media (parity with the mouse popover, no pointer needed).
  useEffect(() => {
    const dom = editor.view.dom as HTMLElement;
    const onKeyDown = (e: KeyboardEvent) => {
      if (!(e.altKey && e.key === 'Enter')) return;
      const id = annotationIdAtCaret(editor);
      if (!id) return;
      const item = media.find(m => m.id === id);
      if (!item) return;
      e.preventDefault();
      e.stopPropagation();
      onOpenMedia?.(item);
    };
    dom.addEventListener('keydown', onKeyDown, true);
    return () => dom.removeEventListener('keydown', onKeyDown, true);
  }, [editor, media, onOpenMedia]);

  if (!hover) return null;
  const item = byId.get(hover.id);
  if (!item) return null;

  const viewFull = () => { onOpenMedia?.(item); close(); };

  const rename = () => {
    const range = findAnnotationRange(editor, hover.id);
    if (!range) return;
    const current = editor.state.doc.textBetween(range.from, range.to).replace(/^<|>$/g, '');
    const next = window.prompt('Rename reference', current);
    if (next == null) return;
    const label = `<${next.replace(/[<>]/g, '').trim() || 'image'}>`;
    editor.chain().focus()
      .insertContentAt(range, { type: 'text', text: label, marks: [{ type: 'mediaAnnotation', attrs: { mediaId: hover.id } }] })
      .run();
    close();
  };

  const remove = () => {
    const range = findAnnotationRange(editor, hover.id);
    if (!range) return;
    editor.chain().focus().setTextSelection(range).unsetMark('mediaAnnotation').run();
    close();
  };

  return (
    <MediaAnnoPopover
      item={item}
      left={hover.left}
      top={hover.top}
      onViewFull={viewFull}
      onRename={rename}
      onRemove={remove}
      onKeepOpen={keepOpen}
      onClose={close}
    />
  );
}
