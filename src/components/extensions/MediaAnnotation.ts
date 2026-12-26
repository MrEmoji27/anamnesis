// ─────────────────────────────────────────────────────────────────────────────
// v0.7.6 — annotation media. A TipTap *mark* that ties a
// span of text to a media id without taking the image out of the prose: the
// text stays readable and gets a subtle marker; hovering or clicking it reveals
// the media in a popover (handled in RichEditor) with a "view full size" action.
//
// Serializes losslessly as  <span class="media-annotation" data-media-id="ID">…
// so it round-trips through TipTap's HTML parser and exports. The blob itself
// still lives in IndexedDB (mediaStorage); the mark only carries the reference.
// ─────────────────────────────────────────────────────────────────────────────

import { Mark, mergeAttributes } from '@tiptap/core';

export const MEDIA_ANNOTATION_CLASS = 'media-annotation';

export const MediaAnnotation = Mark.create({
  name: 'mediaAnnotation',
  // Don't extend the mark when typing at its boundary — annotations are applied
  // to an explicit selection, not grown by adjacent typing.
  inclusive: false,
  excludes: '',

  addAttributes() {
    return {
      mediaId: {
        default: null as string | null,
        parseHTML: (el: HTMLElement) => el.getAttribute('data-media-id'),
        renderHTML: (attrs: Record<string, unknown>) =>
          attrs.mediaId ? { 'data-media-id': attrs.mediaId as string } : {},
      },
    };
  },

  parseHTML() {
    return [{ tag: `span.${MEDIA_ANNOTATION_CLASS}[data-media-id]` }];
  },

  renderHTML({ HTMLAttributes }) {
    return ['span', mergeAttributes({ class: MEDIA_ANNOTATION_CLASS }, HTMLAttributes), 0];
  },
});
