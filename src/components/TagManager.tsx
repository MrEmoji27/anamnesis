// ─────────────────────────────────────────────────────────────────────────────
// v0.7.5 — tag manager. Rename or merge tags across every entry. Each
// op is snapshot-protected and durably written by the store action; the preset
// "global tags" list is kept in sync so suggestions don't drift.
// ─────────────────────────────────────────────────────────────────────────────

import { useMemo, useState } from 'react';
import { Check, Pencil, X, GitMerge } from 'lucide-react';
import { useChronicleStore } from '../hooks/useChronicleStore';
import { tagUsageCounts } from '../services/tagOps';

type Props = {
  globalTags: string[];
  onGlobalTagsChange: (tags: string[]) => void;
};

function dedupe(tags: string[]): string[] {
  return [...new Set(tags)];
}

export function TagManager({ globalTags, onGlobalTagsChange }: Props) {
  const entries = useChronicleStore((s) => s.entries);
  const renameTag = useChronicleStore((s) => s.renameTag);
  const mergeTags = useChronicleStore((s) => s.mergeTags);

  const usage = useMemo(() => tagUsageCounts(entries), [entries]);

  const [editing, setEditing] = useState<string | null>(null);
  const [draft, setDraft] = useState('');
  const [selected, setSelected] = useState<string[]>([]);
  const [mergeTarget, setMergeTarget] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  const startRename = (tag: string) => { setEditing(tag); setDraft(tag); setMsg(null); };

  const commitRename = async (from: string) => {
    const to = draft.trim();
    if (busy || !to || to === from) { setEditing(null); return; }
    setBusy(true);
    try {
      const n = await renameTag(from, to);
      onGlobalTagsChange(dedupe(globalTags.map((t) => (t === from ? to : t))));
      setMsg(n ? `Renamed “${from}” → “${to}” on ${n} ${n === 1 ? 'entry' : 'entries'}.` : `“${from}” renamed.`);
    } catch (err) {
      console.error('[anamnesis] tag rename failed', err);
      setMsg('Rename failed, your entries were not changed.');
    } finally {
      setBusy(false);
      setEditing(null);
    }
  };

  const toggleSelected = (tag: string) =>
    setSelected((prev) => (prev.includes(tag) ? prev.filter((t) => t !== tag) : [...prev, tag]));

  const commitMerge = async () => {
    const target = mergeTarget.trim();
    const sources = selected.filter((t) => t !== target);
    if (busy || !target || sources.length === 0) return;
    setBusy(true);
    try {
      const n = await mergeTags(sources, target);
      onGlobalTagsChange(dedupe([...globalTags.filter((t) => !sources.includes(t)), target]));
      setMsg(n ? `Merged ${sources.length} ${sources.length === 1 ? 'tag' : 'tags'} into “${target}” across ${n} ${n === 1 ? 'entry' : 'entries'}.` : 'Nothing to merge.');
      setSelected([]);
      setMergeTarget('');
    } catch (err) {
      console.error('[anamnesis] tag merge failed', err);
      setMsg('Merge failed, your entries were not changed.');
    } finally {
      setBusy(false);
    }
  };

  if (usage.length === 0) {
    return (
      <div className="tag-manager">
        <p className="eyebrow" style={{ marginBottom: 8 }}>Manage tags in use</p>
        <span style={{ fontSize: 12, color: 'var(--ink-faint)', fontStyle: 'italic' }}>
          No tags are in use yet. Tags you add to entries appear here for renaming and merging.
        </span>
      </div>
    );
  }

  return (
    <div className="tag-manager" aria-label="Tag manager">
      <p className="eyebrow" style={{ marginBottom: 8 }}>Manage tags in use ({usage.length})</p>

      <div className="tag-manager__list" style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
        {usage.map(({ tag, count }) => {
          const isSelected = selected.includes(tag);
          return (
            <div
              key={tag}
              className="tag-manager__row"
              style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '4px 8px', borderRadius: 8, background: isSelected ? 'var(--paper-lift)' : 'transparent', border: '1px solid var(--border)' }}
            >
              <input
                type="checkbox"
                checked={isSelected}
                onChange={() => toggleSelected(tag)}
                aria-label={`Select tag ${tag} to merge`}
              />
              {editing === tag ? (
                <>
                  <input
                    autoFocus
                    className="welcome-input"
                    style={{ flex: 1, fontSize: 13 }}
                    value={draft}
                    disabled={busy}
                    onChange={(e) => setDraft(e.target.value)}
                    onKeyDown={(e) => { if (e.key === 'Enter') void commitRename(tag); if (e.key === 'Escape') setEditing(null); }}
                    aria-label={`Rename tag ${tag}`}
                  />
                  <button type="button" className="icon-button" disabled={busy} onClick={() => void commitRename(tag)} aria-label="Confirm rename"><Check size={14} /></button>
                  <button type="button" className="icon-button" disabled={busy} onClick={() => setEditing(null)} aria-label="Cancel rename"><X size={14} /></button>
                </>
              ) : (
                <>
                  <span style={{ flex: 1, fontSize: 13 }}>{tag}</span>
                  <span style={{ fontSize: 11, color: 'var(--ink-faint)' }}>{count}</span>
                  <button type="button" className="icon-button" disabled={busy} onClick={() => startRename(tag)} aria-label={`Rename tag ${tag}`}><Pencil size={13} /></button>
                </>
              )}
            </div>
          );
        })}
      </div>

      {selected.length > 0 && (
        <div className="tag-manager__merge" style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 10, flexWrap: 'wrap' }}>
          <GitMerge size={14} />
          <span style={{ fontSize: 12 }}>Merge {selected.length} selected into:</span>
          <input
            list="tag-manager-merge-targets"
            className="welcome-input"
            style={{ flex: '1 1 140px', fontSize: 13 }}
            placeholder="Target tag"
            value={mergeTarget}
            disabled={busy}
            onChange={(e) => setMergeTarget(e.target.value)}
            aria-label="Merge target tag"
          />
          <datalist id="tag-manager-merge-targets">
            {usage.map(({ tag }) => <option key={tag} value={tag} />)}
          </datalist>
          <button
            type="button"
            className="font-size-btn"
            style={{ width: 'auto', padding: '0 14px', background: 'var(--accent)', color: 'var(--on-accent)', border: 'none' }}
            disabled={busy || !mergeTarget.trim() || selected.filter((t) => t !== mergeTarget.trim()).length === 0}
            onClick={() => void commitMerge()}
          >
            Merge
          </button>
        </div>
      )}

      {msg && <p style={{ fontSize: 12, color: 'var(--ink-faint)', marginTop: 8 }} role="status">{msg}</p>}
    </div>
  );
}
