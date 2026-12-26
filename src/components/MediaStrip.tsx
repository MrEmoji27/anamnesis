// ─────────────────────────────────────────────────────────────────────────────
// Simple, non-inline media for an entry: an "Add media" button and a row of
// thumbnails beneath the writing area. Click a thumbnail to view it full size
// (lightbox); hover to remove. No inline embedding, no resize, no captions.
// ─────────────────────────────────────────────────────────────────────────────

import { memo, useRef } from 'react';
import { ImagePlus, Video as VideoIcon, X } from 'lucide-react';
import type { MediaItem } from '../types';

type Props = {
  items: MediaItem[];
  canEdit: boolean;
  onAddFiles: (files: File[]) => void;
  onOpen: (item: MediaItem) => void;
  onRemove: (id: string) => void;
};

export const MediaStrip = memo(function MediaStrip({ items, canEdit, onAddFiles, onOpen, onRemove }: Props) {
  const fileRef = useRef<HTMLInputElement>(null);
  const count = items.length;
  if (!canEdit && count === 0) return null;

  return (
    <div className="media-strip">
      <div className="media-strip__bar">
        <span className="media-strip__title">Media{count > 0 ? ` · ${count}` : ''}</span>
        {canEdit && (
          <button type="button" className="media-strip__add" onClick={() => fileRef.current?.click()}>
            <ImagePlus size={14} /> Add media
          </button>
        )}
      </div>

      {count > 0 && (
        <div className="media-strip__grid" role="list">
          {items.map(item => (
            <div className="media-thumb" role="listitem" key={item.id}>
              <button
                type="button"
                className="media-thumb__open"
                onClick={() => onOpen(item)}
                title={item.caption || 'View full size'}
                aria-label={item.caption || 'View media'}
              >
                {item.type === 'video'
                  ? <video src={item.dataUrl} muted preload="metadata" className="media-thumb__media" />
                  : <img src={item.dataUrl} alt={item.caption || 'Media'} decoding="async" className="media-thumb__media" />}
                {item.type === 'video' && <span className="media-thumb__badge"><VideoIcon size={12} /></span>}
              </button>
              {canEdit && (
                <button
                  type="button"
                  className="media-thumb__remove"
                  onClick={() => onRemove(item.id)}
                  title="Remove"
                  aria-label="Remove media"
                >
                  <X size={13} />
                </button>
              )}
            </div>
          ))}
        </div>
      )}

      <input
        ref={fileRef}
        type="file"
        accept="image/*,video/*"
        multiple
        style={{ display: 'none' }}
        onChange={e => { onAddFiles(Array.from(e.target.files ?? [])); e.target.value = ''; }}
        aria-label="Add media"
      />
    </div>
  );
});
