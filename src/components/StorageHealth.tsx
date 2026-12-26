// ─────────────────────────────────────────────────────────────────────────────
// v0.7.6 — Storage health panel (Settings → Data). Lets the user SEE where their
// data actually is, without devtools, to diagnose "past entries not showing up".
// Theme F2 polish: last-successful-write timestamp + read-back status, a reveal-
// data-folder action, and a one-click "switch to the diary that has my entries"
// from the mismatch banner.
// ─────────────────────────────────────────────────────────────────────────────

import { useState } from 'react';
import { FolderOpen, RefreshCw, ArrowRightLeft, Trash2 } from 'lucide-react';
import { getStorageDiagnostics, getAllEntryIds, type StorageDiagnostics } from '../services/db';
import { mediaStorage } from '../services/mediaStorage';
import { useChronicleStore, storageBackend } from '../hooks/useChronicleStore';
import { formatRelativeTime } from '../utils/date';

type WebDiag = { backend: 'localStorage'; entriesForDiary: number };

const KEY = (diaryId: string) => `anamnesis.data.${diaryId}`;

function localStorageDiag(diaryId: string): WebDiag {
  let n = 0;
  try {
    const raw = localStorage.getItem(KEY(diaryId));
    if (raw) n = (JSON.parse(raw)?.entries ?? []).length;
  } catch { /* ignore */ }
  return { backend: 'localStorage', entriesForDiary: n };
}

function Row({ label, value, warn, ok }: { label: string; value: React.ReactNode; warn?: boolean; ok?: boolean }) {
  const color = warn ? 'var(--danger-text, #ef4444)' : ok ? 'var(--accent-ink)' : 'var(--ink)';
  return (
    <div className="storage-health__row">
      <span className="storage-health__label">{label}</span>
      <span className="storage-health__value" style={{ color, fontWeight: warn ? 700 : 400 }}>{value}</span>
    </div>
  );
}

export function StorageHealth() {
  const currentDiaryId = useChronicleStore((s) => s.currentDiaryId);
  const inView = useChronicleStore((s) => s.entries.length);
  const switchDiary = useChronicleStore((s) => s.switchDiary);
  const backend = storageBackend();
  const [diag, setDiag] = useState<StorageDiagnostics | null>(null);
  const [web, setWeb] = useState<WebDiag | null>(null);
  const [busy, setBusy] = useState(false);
  const [orphan, setOrphan] = useState<{ count: number; validIds: Set<string>; complete: boolean } | null>(null);
  const [sweeping, setSweeping] = useState(false);

  // Collect every entry id across ALL diaries (media is global, not diary-scoped).
  // `complete` is false if any source couldn't be read, so we never sweep against
  // a partial set (which would wrongly flag live media as orphaned).
  const collectValidEntryIds = async (): Promise<{ ids: Set<string>; complete: boolean }> => {
    if (backend === 'sqlite') {
      try { return { ids: new Set(await getAllEntryIds()), complete: true }; }
      catch { return { ids: new Set(), complete: false }; }
    }
    const ids = new Set<string>();
    let complete = true;
    for (const k of Object.keys(localStorage)) {
      if (!k.startsWith('anamnesis.data.')) continue;
      try {
        const entries = JSON.parse(localStorage.getItem(k) || '{}').entries || [];
        for (const e of entries) if (e?.id) ids.add(e.id as string);
      } catch { complete = false; }
    }
    return { ids, complete };
  };

  const check = async () => {
    setBusy(true);
    try {
      if (backend === 'sqlite') { setWeb(null); setDiag(await getStorageDiagnostics()); }
      else { setDiag(null); setWeb(localStorageDiag(currentDiaryId)); }
      const { ids, complete } = await collectValidEntryIds();
      const orphanIds = await mediaStorage.findOrphanIds(ids);
      setOrphan({ count: orphanIds.length, validIds: ids, complete });
    } finally { setBusy(false); }
  };

  const sweep = async () => {
    if (!orphan || !orphan.complete || orphan.count === 0) return;
    setSweeping(true);
    try { await mediaStorage.sweepOrphans(orphan.validIds); await check(); }
    finally { setSweeping(false); }
  };

  const revealFolder = async () => {
    if (!diag?.dbPath) return;
    try {
      const { revealItemInDir } = await import('@tauri-apps/plugin-opener');
      await revealItemInDir(diag.dbPath);
    } catch { /* not in a desktop build */ }
  };

  const mismatch = !!(diag?.ok && inView === 0 && diag.entriesTotal > 0);
  const otherDiary = mismatch ? diag!.entriesByDiary.find((d) => d.diaryId !== currentDiaryId && d.count > 0) : undefined;

  return (
    <div className="storage-health">
      <div className="storage-health__head">
        <p className="storage-health__title">Storage health</p>
        <div className="storage-health__actions">
          {diag?.dbPath && (
            <button className="export-btn" type="button" onClick={() => void revealFolder()} title="Reveal the data folder in your file manager">
              <FolderOpen size={13} /> Reveal folder
            </button>
          )}
          <button className="export-btn" type="button" onClick={() => void check()} disabled={busy}>
            <RefreshCw size={13} /> {busy ? 'Checking…' : 'Check storage'}
          </button>
        </div>
      </div>

      <div className="storage-health__rows">
        <Row label="Backend" value={backend} warn={backend === 'localStorage'} />
        <Row label="Active diary" value={currentDiaryId} />
        <Row label="Entries loaded in view" value={inView} warn={mismatch} />

        {diag && (
          <>
            {!diag.ok && <Row label="Error" value={diag.error ?? 'unknown'} warn />}
            <Row label="DB path" value={diag.dbPath ?? 'unknown'} />
            <Row
              label="Journal mode"
              value={`${diag.journalMode ?? '?'} · schema v${diag.userVersion ?? '?'}`}
              warn={!!diag.journalMode && diag.journalMode.toLowerCase() !== 'wal'}
            />
            <Row label="Entries in DB (all diaries)" value={diag.entriesTotal} />
            <Row label="By diary" value={diag.entriesByDiary.length ? diag.entriesByDiary.map((d) => `${d.diaryId}: ${d.count}`).join('  ·  ') : '(none)'} />
            <Row label="Audio notes · diaries" value={`${diag.audioNotes} · ${diag.diaries}`} />
            {diag.lastWriteAt && (
              <Row
                label="Last write"
                value={diag.lastWriteOk ? `${formatRelativeTime(diag.lastWriteAt)} · verified on disk` : `${formatRelativeTime(diag.lastWriteAt)} · NOT verified`}
                warn={!diag.lastWriteOk}
                ok={diag.lastWriteOk}
              />
            )}
            {!diag.lastWriteOk && diag.lastWriteError && <Row label="Write error" value={diag.lastWriteError} warn />}

            {mismatch && (
              <div className="storage-health__banner">
                <p>
                  The database holds {diag.entriesTotal} entries, but none under “{currentDiaryId}”.
                  Your data is safe, it’s stored under another diary id.
                </p>
                {otherDiary && (
                  <button className="export-btn" type="button" onClick={() => void switchDiary(otherDiary.diaryId)}>
                    <ArrowRightLeft size={13} /> Switch to “{otherDiary.diaryId}” ({otherDiary.count} entries)
                  </button>
                )}
              </div>
            )}
          </>
        )}

        {web && <Row label="Entries in localStorage" value={web.entriesForDiary} />}

        {orphan && (
          <Row
            label="Orphaned media"
            value={
              orphan.count === 0
                ? 'none'
                : !orphan.complete
                  ? `${orphan.count} possible · couldn’t read all diaries, not removable`
                  : (
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                      {orphan.count} file{orphan.count === 1 ? '' : 's'} from deleted entries
                      <button className="export-btn" type="button" onClick={() => void sweep()} disabled={sweeping}>
                        <Trash2 size={12} /> {sweeping ? 'Removing…' : 'Remove'}
                      </button>
                    </span>
                  )
            }
            warn={orphan.count > 0}
            ok={orphan.count === 0}
          />
        )}

        <p className="storage-health__note">
          If entries are in the database but not in your view, it’s a diary mismatch, not data loss.
        </p>
      </div>
    </div>
  );
}
