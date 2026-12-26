// v0.9.0 - People & places: every name in the diary, by kind, with how many
// days mention it. Rename, change kind, merge a typo into the right name, or
// delete. Deleting leaves mentions as the plain words they were saved with;
// no entry is changed.
import { useMemo, useState } from 'react';
import { Pencil, Trash2, X } from 'lucide-react';
import type { DiaryName, NameKind } from '../types';
import { useNamesStore } from '../services/names';
import { activeNames } from '../services/nameModel';
import { useChronicleStore } from '../hooks/useChronicleStore';
import { nameUsage } from '../document/linkIndex';
import { requestOpenName } from '../document/dayLinkEvents';
import { useDialogChrome } from '../hooks/useDialogChrome';
import { KIND_LABEL } from './NamePage';

const GROUPS: Array<{ kind: NameKind; title: string }> = [
  { kind: 'person', title: 'People' },
  { kind: 'place', title: 'Places' },
  { kind: 'topic', title: 'Topics' },
];
const TAKEN = 'Another name is already called that. Merge them instead.';

type Props = { open: boolean; onClose: () => void };

export function PeoplePlaces({ open, onClose }: Props) {
  const names = useNamesStore(s => s.names);
  const byId = useNamesStore(s => s.byId);
  const locked = useNamesStore(s => s.locked);
  const entries = useChronicleStore(s => s.entries);
  const { modalRef, closeRef } = useDialogChrome(open, onClose);
  const [filter, setFilter] = useState('');
  const [renaming, setRenaming] = useState<{ id: string; draft: string; error: string | null } | null>(null);
  const [deleting, setDeleting] = useState<string | null>(null);

  const usage = useMemo(() => (open ? nameUsage(entries, byId) : new Map()), [open, entries, byId]);
  const active = useMemo(() => activeNames(names).sort((a, b) => a.label.localeCompare(b.label)), [names]);
  const shown = useMemo(() => {
    const q = filter.trim().toLowerCase();
    return q ? active.filter(n => n.label.toLowerCase().includes(q)) : active;
  }, [active, filter]);

  if (!open) return null;

  const commitRename = () => {
    if (!renaming) return;
    if (useNamesStore.getState().rename(renaming.id, renaming.draft)) setRenaming(null);
    else setRenaming({ ...renaming, error: TAKEN });
  };

  const row = (n: DiaryName) => {
    const days = usage.get(n.id)?.count ?? 0;
    const editing = renaming?.id === n.id;
    return (
      <li key={n.id} className="people-places__row">
        {editing ? (
          <input
            className="people-places__rename"
            aria-label={`New name for ${n.label}`}
            value={renaming.draft}
            autoFocus
            onChange={e => setRenaming({ ...renaming, draft: e.target.value, error: null })}
            onKeyDown={e => {
              if (e.key === 'Enter') { e.preventDefault(); commitRename(); }
              else if (e.key === 'Escape') { e.stopPropagation(); setRenaming(null); }
            }}
          />
        ) : (
          <button type="button" className="people-places__name" onClick={() => requestOpenName(n.id)}>{n.label}</button>
        )}
        <span className="people-places__days">{days} {days === 1 ? 'day' : 'days'}</span>
        <button type="button" className="icon-button" aria-label={`Rename ${n.label}`}
          onClick={() => setRenaming({ id: n.id, draft: n.label, error: null })}><Pencil size={14} /></button>
        <select aria-label={`Kind of ${n.label}`} value={n.kind}
          onChange={e => useNamesStore.getState().setKind(n.id, e.target.value as NameKind)}>
          {GROUPS.map(g => <option key={g.kind} value={g.kind}>{KIND_LABEL[g.kind]}</option>)}
        </select>
        <select aria-label={`Merge ${n.label} into`} value=""
          onChange={e => { if (e.target.value) useNamesStore.getState().merge(n.id, e.target.value); }}>
          <option value="">Merge into…</option>
          {active.filter(o => o.id !== n.id).map(o => <option key={o.id} value={o.id}>{o.label}</option>)}
        </select>
        {deleting === n.id ? (
          <span className="people-places__confirm">
            <button type="button" onClick={() => { useNamesStore.getState().remove(n.id); setDeleting(null); }}
              aria-label={`Yes, delete ${n.label}`}>Delete</button>
            <button type="button" onClick={() => setDeleting(null)}>Keep</button>
          </span>
        ) : (
          <button type="button" className="icon-button" aria-label={`Delete ${n.label}`}
            onClick={() => setDeleting(n.id)}><Trash2 size={14} /></button>
        )}
        {editing && renaming.error && <p className="people-places__error" role="alert">{renaming.error}</p>}
        {deleting === n.id && <p className="people-places__note">Mentions of {n.label} stay in your entries as plain words.</p>}
      </li>
    );
  };

  return (
    <div className="settings-overlay" role="dialog" aria-modal="true" aria-label="People & places"
      onClick={e => { if (e.target === e.currentTarget) onClose(); }}>
      <div ref={modalRef} tabIndex={-1} className="settings-modal people-places" onClick={e => e.stopPropagation()}>
        <div className="settings-modal__header">
          <h2>People & places</h2>
          <button ref={closeRef} className="icon-button" type="button" onClick={onClose} aria-label="Close people and places"><X size={16} /></button>
        </div>
        {locked ? (
          <p className="people-places__empty">Names are locked with this diary.</p>
        ) : active.length === 0 ? (
          <p className="people-places__empty">No names yet. Type @ and a name while writing to add one.</p>
        ) : (
          <>
            <input type="search" className="people-places__filter" aria-label="Filter names" placeholder="Filter"
              value={filter} onChange={e => setFilter(e.target.value)} />
            <div className="people-places__groups">
              {GROUPS.map(g => {
                const list = shown.filter(n => n.kind === g.kind);
                if (!list.length) return null;
                return (
                  <section key={g.kind} aria-label={g.title}>
                    <h3 className="people-places__group">{g.title}</h3>
                    <ul className="people-places__list">{list.map(row)}</ul>
                  </section>
                );
              })}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
