// ─────────────────────────────────────────────────────────────────────────────
// v0.8.7 — Settings → Data → Videos.
//
// Where the clips are and how big they are. What is *protected* is a different
// question and lives in Settings → Security, so the two panels do not repeat
// each other.
//
// Every number here is counted from the files on disk each time the panel is
// opened. A background process that encrypts files should be visible rather
// than trusted.
// ─────────────────────────────────────────────────────────────────────────────

import { useCallback, useEffect, useState } from 'react';
import { FolderOpen, RefreshCw } from 'lucide-react';
import { videoStatus, type VideoStatus } from '../services/videoPasses';
import {
  videoDir, loadCopiesConfig, saveCopiesConfig, pickCopiesFolder, isVideoFileStore,
} from '../services/videoStore';
import { formatBytes } from '../services/videoFiles';
import { diaryService } from '../services/diaryService';

export function VideoStoragePanel() {
  const [root, setRoot] = useState('');
  const [copies, setCopies] = useState(() => loadCopiesConfig().dir);
  const [rows, setRows] = useState<{ id: string; name: string; status: VideoStatus }[]>([]);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setBusy(true);
    try {
      const diaries = diaryService.loadList().diaries;
      if (diaries[0]) {
        const dir = await videoDir(diaries[0].id).catch(() => '');
        // The per-diary folder is one level down; show the root the user cares about.
        setRoot(dir.replace(/[\\/][^\\/]+$/, ''));
      }
      setRows(await Promise.all(diaries.map(async d => ({
        id: d.id, name: d.name, status: await videoStatus(d.id),
      }))));
    } finally {
      setBusy(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  const reveal = async () => {
    if (!root) return;
    try {
      const { revealItemInDir } = await import('@tauri-apps/plugin-opener');
      await revealItemInDir(root);
    } catch { /* not a desktop build */ }
  };

  const changeCopies = async () => {
    const dir = await pickCopiesFolder();
    if (!dir) return;
    saveCopiesConfig({ dir });
    setCopies(dir);
  };

  if (!isVideoFileStore()) return null; // the browser build keeps clips in IndexedDB

  const oversize = rows.flatMap(r => r.status.oversize.map(f => ({ ...f, diary: r.name })));
  const oversizeBytes = oversize.reduce((n, f) => n + f.size, 0);

  return (
    <div className="storage-health">
      <div className="storage-health__head">
        <p className="storage-health__title">Videos</p>
        <div className="storage-health__actions">
          {root && (
            <button className="export-btn" type="button" onClick={() => void reveal()}>
              <FolderOpen size={13} /> Reveal
            </button>
          )}
          <button className="export-btn" type="button" onClick={() => void load()} disabled={busy}>
            <RefreshCw size={13} /> {busy ? 'Checking…' : 'Recheck'}
          </button>
        </div>
      </div>

      <div className="storage-health__rows">
        <div className="storage-health__row">
          <span className="storage-health__label">Folder</span>
          <span className="storage-health__value" style={{ wordBreak: 'break-all' }}>{root || 'unknown'}</span>
        </div>
        <div className="storage-health__row">
          <span className="storage-health__label">Copies folder</span>
          <span className="storage-health__value" style={{ wordBreak: 'break-all' }}>
            {copies || 'none chosen'}
            <button className="export-btn" type="button" onClick={() => void changeCopies()} style={{ marginLeft: 8 }}>
              {copies ? 'Change' : 'Choose'}
            </button>
          </span>
        </div>
        <p className="storage-health__note">
          Unencrypted clips only. A clip from a diary with a password is never copied out
          of the app — a copy nobody can open is litter rather than a backup.
        </p>

        {rows.map(r => (
          <div className="storage-health__row" key={r.id}>
            <span className="storage-health__label">{r.name}</span>
            <span className="storage-health__value">
              {r.status.total} clip{r.status.total === 1 ? '' : 's'}
              {r.status.total > 0 && <> · {formatBytes(r.status.bytes)} · {
                r.status.encrypted === r.status.total ? 'encrypted'
                  : r.status.encrypted === 0 ? 'plain'
                  : `${r.status.encrypted} encrypted, ${r.status.plain} plain`
              }</>}
            </span>
          </div>
        ))}

        {oversize.length > 0 && (
          <div className="storage-health__banner">
            <p>
              Too large for backups — {oversize.length} clip{oversize.length === 1 ? '' : 's'},
              {' '}{formatBytes(oversizeBytes)}
            </p>
            <ul>
              {oversize.map(f => (
                <li key={`${f.diary}/${f.name}`}>
                  <span>{f.name}</span>
                  <span> — {formatBytes(f.size)}</span>
                </li>
              ))}
            </ul>
            <p>these stay on disk; a backup names them rather than carrying them</p>
          </div>
        )}
      </div>
    </div>
  );
}
