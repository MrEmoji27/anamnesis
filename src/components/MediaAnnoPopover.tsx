// ─────────────────────────────────────────────────────────────────────────────
// v0.7.8 — shared annotation hover-preview. The editor (MediaAnnotationLayer)
// and the reader show the SAME popover when the pointer rests on
// an annotated word; only the actions differ (the reader is read-only, so no
// Rename / Remove). The hook does the delegated hover tracking against any
// container whose descendants carry `.media-annotation[data-media-id]` spans —
// the reader body is injected HTML, so delegation is the only option there.
// ─────────────────────────────────────────────────────────────────────────────

import { useEffect, useRef, useState } from 'react';
import type { MediaItem } from '../types';

export type AnnoHover = { id: string; left: number; top: number } | null;

/** Delegated hover tracking for `.media-annotation[data-media-id]` spans inside
 *  `root`. Also treats keyboard focus (focusin/focusout) as hover, so spans made
 *  focusable (reader) get the same preview. Returns the hover state plus
 *  keep-open / close controls for the popover's own mouse handlers. */
export function useAnnotationHover(root: HTMLElement | null): {
  hover: AnnoHover;
  setHover: (h: AnnoHover) => void;
  keepOpen: () => void;
  close: () => void;
} {
  const [hover, setHover] = useState<AnnoHover>(null);
  const hideTimer = useRef<number | null>(null);

  useEffect(() => {
    if (!root) return;
    const clearHide = () => { if (hideTimer.current) { window.clearTimeout(hideTimer.current); hideTimer.current = null; } };
    const scheduleHide = () => { clearHide(); hideTimer.current = window.setTimeout(() => setHover(null), 180); };
    const show = (el: HTMLElement) => {
      const id = el.getAttribute('data-media-id');
      if (!id) return;
      clearHide();
      const r = el.getBoundingClientRect();
      setHover({ id, left: Math.round(r.left), top: Math.round(r.bottom + 6) });
    };
    const onOver = (e: Event) => {
      const el = (e.target as HTMLElement)?.closest?.('.media-annotation[data-media-id]') as HTMLElement | null;
      if (el) show(el);
    };
    const onOut = (e: MouseEvent) => {
      const to = e.relatedTarget as HTMLElement | null;
      if (to?.closest?.('.media-annotation') || to?.closest?.('.media-anno-popover')) return;
      scheduleHide();
    };
    const onFocusOut = (e: FocusEvent) => {
      const to = e.relatedTarget as HTMLElement | null;
      if (to?.closest?.('.media-annotation') || to?.closest?.('.media-anno-popover')) return;
      scheduleHide();
    };
    root.addEventListener('mouseover', onOver);
    root.addEventListener('mouseout', onOut);
    root.addEventListener('focusin', onOver);
    root.addEventListener('focusout', onFocusOut);
    return () => {
      root.removeEventListener('mouseover', onOver);
      root.removeEventListener('mouseout', onOut);
      root.removeEventListener('focusin', onOver);
      root.removeEventListener('focusout', onFocusOut);
      clearHide();
    };
  }, [root]);

  return {
    hover,
    setHover,
    keepOpen: () => { if (hideTimer.current) { window.clearTimeout(hideTimer.current); hideTimer.current = null; } },
    close: () => setHover(null),
  };
}

/** The popover itself. Rename / Remove appear only when handlers are given
 *  (the editor); the reader passes only onViewFull. */
export function MediaAnnoPopover({ item, left, top, onViewFull, onRename, onRemove, onKeepOpen, onClose }: {
  item: MediaItem;
  left: number;
  top: number;
  onViewFull: () => void;
  onRename?: () => void;
  onRemove?: () => void;
  onKeepOpen: () => void;
  onClose: () => void;
}) {
  return (
    <div
      className="media-anno-popover"
      style={{ position: 'fixed', left, top }}
      onMouseEnter={onKeepOpen}
      onMouseLeave={onClose}
    >
      {item.type === 'video'
        ? <video className="media-anno-popover__thumb" src={item.dataUrl} muted preload="metadata" onClick={onViewFull} />
        : <img className="media-anno-popover__thumb" src={item.dataUrl} alt={item.caption || 'Media'} onClick={onViewFull} />}
      {item.caption ? <span className="media-anno-popover__caption">{item.caption}</span> : null}
      <div className="media-anno-popover__actions">
        <button type="button" className="media-anno-popover__full" onClick={onViewFull}>View full size</button>
        {onRename && <button type="button" className="media-anno-popover__btn" onClick={onRename} title="Rename this reference">Rename</button>}
        {onRemove && <button type="button" className="media-anno-popover__btn" onClick={onRemove} title="Remove the image from this word">Remove</button>}
      </div>
    </div>
  );
}
