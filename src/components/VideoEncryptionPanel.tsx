// ─────────────────────────────────────────────────────────────────────────────
// v0.8.7 — Settings → Security → Video encryption.
//
// What is protected and what is not. The line "clips play outside the app" is
// deliberately not softened: a plaintext clip is readable by anyone who has the
// machine, that is the intent when a diary has no password, and the place to
// say so is the security tab rather than a comment in a source file.
//
// Where the files are and how big they are is a different question, and lives
// in Settings → Data. These two panels do not repeat each other.
// ─────────────────────────────────────────────────────────────────────────────

import { useCallback, useEffect, useState } from 'react';
import { videoStatus, resumePass, type VideoStatus } from '../services/videoPasses';
import { isVideoFileStore } from '../services/videoStore';
import { hasEncryption } from '../services/diaryEncryption';
import { settingsService } from '../services/settingsService';
import { diaryService } from '../services/diaryService';

type Row = { id: string; name: string; status: VideoStatus; locked: boolean };

function describe(row: Row, videoEncrypt: boolean): string {
  if (!row.locked) return 'no password — clips play outside the app';
  if (!videoEncrypt) return 'password set, clips kept playable (you chose this)';
  return 'encrypted with the diary key';
}

export function VideoEncryptionPanel() {
  const [rows, setRows] = useState<Row[]>([]);
  const [running, setRunning] = useState<string | null>(null);
  const videoEncrypt = (() => {
    try { return settingsService.load().videoEncrypt !== false; } catch { return true; }
  })();

  const load = useCallback(async () => {
    const diaries = diaryService.loadList().diaries;
    setRows(await Promise.all(diaries.map(async d => ({
      id: d.id, name: d.name, locked: hasEncryption(d.id), status: await videoStatus(d.id),
    }))));
  }, []);

  useEffect(() => { void load(); }, [load]);

  const finish = async (id: string) => {
    setRunning(id);
    try { await resumePass(id); await load(); }
    finally { setRunning(null); }
  };

  if (!isVideoFileStore()) return null;

  return (
    <>
      <p className="settings-section-title">Video encryption</p>
      {rows.map(row => (
        <div className="settings-row" key={row.id}>
          <div className="settings-row__label">
            <span>{row.name}</span>
            <small>{describe(row, videoEncrypt)}</small>
          </div>
          <span style={{ fontSize: 12, color: 'var(--ink-faint)' }}>
            {row.status.total} clip{row.status.total === 1 ? '' : 's'}
          </span>
        </div>
      ))}

      {rows.filter(r => r.status.unfinished).map(r => (
        <p className="settings-note" key={`pass-${r.id}`}>
          {r.status.unfinished!.op === 'encrypt' ? 'Encrypting' : 'Decrypting'} {r.name}:
          {' '}interrupted, {r.status.unfinished!.done} of {r.status.unfinished!.total} done
          <button
            className="export-btn"
            type="button"
            style={{ marginLeft: 8 }}
            disabled={running === r.id}
            onClick={() => void finish(r.id)}
          >
            {running === r.id ? 'Finishing…' : 'Finish now'}
          </button>
        </p>
      ))}
    </>
  );
}
