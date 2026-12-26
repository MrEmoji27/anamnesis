// v0.9.0 - a small preview of the linked day on hover or keyboard focus,
// for the editor and the readers alike (delegated on their container).
import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { useChronicleStore } from '../hooks/useChronicleStore';
import { dayPreview, nameUsage } from '../document/linkIndex';
import { formatDayLabel } from '../document/dateQuery';
import { onOpenDayRequest, onOpenNameRequest } from '../document/dayLinkEvents';
import { useNamesStore } from '../services/names';
import { resolveName } from '../services/nameModel';
import { KIND_LABEL } from './NamePage';

type Shown = { left: number; top: number; editable: boolean } & ({ kind: 'day'; date: string } | { kind: 'name'; id: string });

const TARGET = 'day-link[data-date], name-mention[data-name-id]:not(.is-orphan)';

export function DayLinkHover({ container }: { container: HTMLElement | null }) {
  const [shown, setShown] = useState<Shown | null>(null);
  const entries = useChronicleStore(s => s.entries);

  useEffect(() => {
    if (!container) return;
    const show = (e: Event) => {
      const el = (e.target as HTMLElement | null)?.closest?.(TARGET) as HTMLElement | null;
      if (!el) return;
      const r = el.getBoundingClientRect();
      const at = { left: r.left, top: r.bottom + 6, editable: !!el.closest('[contenteditable="true"]') };
      setShown(el.tagName.toLowerCase() === 'day-link'
        ? { ...at, kind: 'day', date: el.getAttribute('data-date')! }
        : { ...at, kind: 'name', id: el.getAttribute('data-name-id')! });
    };
    const hide = (e: Event) => {
      if ((e.target as HTMLElement | null)?.closest?.('day-link, name-mention')) setShown(null);
    };
    // Following a link replaces what is under the pointer, so no mouseout
    // ever arrives: a press or a click is also the end of the preview.
    const dismiss = () => setShown(null);
    container.addEventListener('pointerdown', dismiss);
    container.addEventListener('click', dismiss);
    container.addEventListener('mouseover', show);
    container.addEventListener('focusin', show);
    container.addEventListener('mouseout', hide);
    container.addEventListener('focusout', hide);
    return () => {
      setShown(null);
      container.removeEventListener('pointerdown', dismiss);
      container.removeEventListener('click', dismiss);
      container.removeEventListener('mouseover', show);
      container.removeEventListener('focusin', show);
      container.removeEventListener('mouseout', hide);
      container.removeEventListener('focusout', hide);
    };
  }, [container]);

  // Opening any day, from anywhere, ends the preview too.
  useEffect(() => onOpenDayRequest(() => setShown(null)), []);
  useEffect(() => onOpenNameRequest(() => setShown(null)), []);
  const byId = useNamesStore(s => s.byId);

  if (!shown) return null;
  const hint = shown.editable && <p className="day-preview__hint">Ctrl+click or Enter to open</p>;
  if (shown.kind === 'name') {
    const name = resolveName(byId, shown.id);
    if (!name || name.locked) return null;
    const u = nameUsage(entries, byId).get(name.id);
    return createPortal(
      <div className="day-preview" role="tooltip" style={{ position: 'fixed', left: shown.left, top: shown.top }}>
        <p className="day-preview__date">{KIND_LABEL[name.kind]}</p>
        <p className="day-preview__title">{name.label}</p>
        <p className="day-preview__text">
          {u ? `Mentioned on ${u.count} ${u.count === 1 ? 'day' : 'days'} · last on ${formatDayLabel(u.last)}` : 'Not in any entry yet'}
        </p>
        {hint}
      </div>,
      document.body,
    );
  }
  const p = dayPreview(entries, shown.date);
  return createPortal(
    <div className="day-preview" role="tooltip" style={{ position: 'fixed', left: shown.left, top: shown.top }}>
      <p className="day-preview__date">{formatDayLabel(shown.date)}</p>
      {p ? (
        <>
          {p.title && <p className="day-preview__title">{p.title}</p>}
          {p.text && <p className="day-preview__text">{p.text}</p>}
        </>
      ) : (
        <p className="day-preview__empty">Nothing written yet</p>
      )}
      {hint}
    </div>,
    document.body,
  );
}
