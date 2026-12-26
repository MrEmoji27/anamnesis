import type { MediaItem } from '../types';
import { renderMediaEmbeds } from './htmlContent';

const escapeHtml = (value: string) => value.replace(/&/g, '&amp;').replace(/</g, '&lt;')
  .replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** Shared display HTML for the entry reader and every full reader mode. */
export function renderReaderComposition(html: string, media: MediaItem[]): string {
  const byId = new Map(media.map(item => [item.id, item]));
  return renderMediaEmbeds(html, (id, layout) => {
    const item = byId.get(id);
    if (!item) return '';
    const caption = escapeHtml(layout.caption ?? item.caption ?? '');
    const src = escapeHtml(item.dataUrl);
    const visual = item.type === 'video'
      ? `<video src="${src}" preload="metadata" controls playsinline></video>`
      : `<img src="${src}" alt="${caption}" decoding="async">`;
    const width = layout.mode === 'full-width' ? '' : ` style="width:min(100%,${layout.width}px)"`;
    return `<figure class="reader-media composition-media" data-mode="${layout.mode}" data-media-id="${escapeHtml(id)}" tabindex="0"${width}>${visual}${caption ? `<figcaption>${caption}</figcaption>` : ''}</figure>`;
  });
}
