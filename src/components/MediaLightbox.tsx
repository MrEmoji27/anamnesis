// ─────────────────────────────────────────────────────────────────────────────
// v0.7.6 — full-size media lightbox, shared by the writing canvas and the paged
// reader. Fullscreen viewer with next/prev (when the entry has more than one
// item) and caption; Esc closes, ← / → navigate. Motion is a quick cross-fade
// that collapses to instant under prefers-reduced-motion (CSS).
// ─────────────────────────────────────────────────────────────────────────────

import { useEffect } from 'react';
import { ChevronLeft, ChevronRight, X } from 'lucide-react';
import type { MediaItem } from '../types';

type MediaLightboxProps = {
  items: MediaItem[];
  current: MediaItem;
  onChange: (item: MediaItem) => void;
  onClose: () => void;
};

export function MediaLightbox({ items, current, onChange, onClose }: MediaLightboxProps) {
  const multi = items.length > 1;

  const step = (dir: 1 | -1) => {
    if (!multi) return;
    const i = items.findIndex(m => m.id === current.id);
    if (i === -1) return;
    onChange(items[(i + dir + items.length) % items.length]);
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.preventDefault(); onClose(); }
      else if (e.key === 'ArrowRight') { e.preventDefault(); step(1); }
      else if (e.key === 'ArrowLeft') { e.preventDefault(); step(-1); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [current, items]);

  return (
    <div
      className="media-lightbox"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label={current.caption || 'Media preview'}
    >
      {multi && (
        <button
          className="media-lightbox__nav media-lightbox__nav--prev"
          type="button"
          onClick={e => { e.stopPropagation(); step(-1); }}
          aria-label="Previous media"
        >
          <ChevronLeft size={22} />
        </button>
      )}

      {current.type === 'video'
        ? <video key={current.id} src={current.dataUrl} controls autoPlay className="media-lightbox__img" onClick={e => e.stopPropagation()} />
        : <img key={current.id} src={current.dataUrl} alt={current.caption || 'Media'} className="media-lightbox__img" onClick={e => e.stopPropagation()} />}
      {current.caption && <p className="media-lightbox__caption">{current.caption}</p>}

      {multi && (
        <button
          className="media-lightbox__nav media-lightbox__nav--next"
          type="button"
          onClick={e => { e.stopPropagation(); step(1); }}
          aria-label="Next media"
        >
          <ChevronRight size={22} />
        </button>
      )}

      <button className="media-lightbox__close" type="button" onClick={onClose} aria-label="Close preview">
        <X size={18} />
      </button>
    </div>
  );
}
