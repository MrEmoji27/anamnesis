// v0.9.0 - one name's page: what it is, and every day that mentions it,
// grouped by year and month with a line of context from each.
import { useMemo, useState } from 'react';
import { X } from 'lucide-react';
import type { NameKind } from '../types';
import { useNamesStore } from '../services/names';
import { resolveName } from '../services/nameModel';
import { useChronicleStore } from '../hooks/useChronicleStore';
import { mentionDays, nameContextOf } from '../document/linkIndex';
import { formatDayLabel } from '../document/dateQuery';
import { requestOpenDay } from '../document/dayLinkEvents';
import { useDialogChrome } from '../hooks/useDialogChrome';

export const KIND_LABEL: Record<NameKind, string> = { person: 'Person', place: 'Place', topic: 'Topic' };
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

type Props = { nameId: string | null; onClose: () => void };

export function NamePage({ nameId, onClose }: Props) {
  const byId = useNamesStore(s => s.byId);
  const entries = useChronicleStore(s => s.entries);
  const name = nameId ? resolveName(byId, nameId) : null;
  const open = !!name && !name.locked;
  const { modalRef, closeRef } = useDialogChrome(open, onClose);
  const [renaming, setRenaming] = useState(false);
  const [draft, setDraft] = useState('');
  const [error, setError] = useState<string | null>(null);

  const days = useMemo(() => (name ? mentionDays(entries, byId, name.id) : []), [entries, byId, name]);
  const groups = useMemo(() => {
    const years = new Map<string, Map<string, typeof days>>();
    for (const e of days) {
      const y = e.date.slice(0, 4);
      const m = e.date.slice(5, 7);
      if (!years.has(y)) years.set(y, new Map());
      const months = years.get(y)!;
      if (!months.has(m)) months.set(m, []);
      months.get(m)!.push(e);
    }
    return years;
  }, [days]);

  if (!open || !name) return null;

  const commitRename = () => {
    if (useNamesStore.getState().rename(name.id, draft)) { setRenaming(false); setError(null); }
    else setError('Another name is already called that. Merge them in People & places instead.');
  };

  const first = days[days.length - 1]?.date;
  const last = days[0]?.date;

  return (
    <div className="settings-overlay" role="dialog" aria-modal="true" aria-label={name.label}
      onClick={e => { if (e.target === e.currentTarget) onClose(); }}>
      <div ref={modalRef} tabIndex={-1} className="settings-modal name-page" onClick={e => e.stopPropagation()}>
        <div className="settings-modal__header">
          {renaming ? (
            <input
              className="name-page__rename"
              aria-label={`New name for ${name.label}`}
              value={draft}
              autoFocus
              onChange={e => setDraft(e.target.value)}
              onKeyDown={e => {
                if (e.key === 'Enter') { e.preventDefault(); commitRename(); }
                else if (e.key === 'Escape') { e.stopPropagation(); setRenaming(false); setError(null); }
              }}
            />
          ) : (
            <h2>
              <button type="button" className="name-page__name" aria-label={`Rename ${name.label}`}
                onClick={() => { setDraft(name.label); setRenaming(true); }}>
                {name.label}
              </button>
            </h2>
          )}
          <button ref={closeRef} className="icon-button" type="button" onClick={onClose} aria-label="Close"><X size={16} /></button>
        </div>
        {error && <p className="name-page__error" role="alert">{error}</p>}
        <div className="name-page__meta">
          <select aria-label="Kind" value={name.kind}
            onChange={e => useNamesStore.getState().setKind(name.id, e.target.value as NameKind)}>
            {(Object.keys(KIND_LABEL) as NameKind[]).map(k => <option key={k} value={k}>{KIND_LABEL[k]}</option>)}
          </select>
          <p className="name-page__stats">
            {days.length === 0
              ? 'Not mentioned in any entry yet'
              : `Mentioned on ${days.length} ${days.length === 1 ? 'day' : 'days'} · first ${formatDayLabel(first!)} · last ${formatDayLabel(last!)}`}
          </p>
        </div>
        <div className="name-page__days">
          {[...groups].map(([year, months]) => (
            <section key={year}>
              <h3 className="name-page__year">{year}</h3>
              {[...months].map(([month, list]) => (
                <div key={month}>
                  <p className="name-page__month">{MONTHS[Number(month) - 1]}</p>
                  <ul className="mentioned-on__list">
                    {list.map(e => {
                      const c = nameContextOf(e, byId, name.id);
                      return (
                        <li key={e.date}>
                          <button type="button" className="mentioned-on__row" onClick={() => requestOpenDay(e.date)}>
                            <span className="mentioned-on__date">{formatDayLabel(e.date)}{e.title ? ` · ${e.title}` : ''}</span>
                            <span className="mentioned-on__context">{c.before}<mark>{c.link}</mark>{c.after}</span>
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                </div>
              ))}
            </section>
          ))}
        </div>
      </div>
    </div>
  );
}
