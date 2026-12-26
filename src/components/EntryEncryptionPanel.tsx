// ─────────────────────────────────────────────────────────────────────────────
// v0.8.9 — Settings → Security → Entry encryption.
//
// The companion to VideoEncryptionPanel, for the half a password never used to
// cover: the words. Until 0.8.9 `entry.content` and `audio_note.transcript`
// were plain columns whatever the password was, so a diary could be locked, its
// pictures encrypted, and every sentence in it readable in a text editor.
//
// This panel says which of those is true right now, and offers the pass that
// makes the other one true. It deliberately does not claim "Encrypted" until
// every row is — see `entryEncryptionState.describeEncryption`.
// ─────────────────────────────────────────────────────────────────────────────

import { useCallback, useEffect, useState } from 'react';
import { diaryService } from '../services/diaryService';
import {
  cancelEncryptPass,
  refreshEncryptionStatus,
  startEncryptPass,
} from '../services/entryEncryptionService';
import {
  describeEncryption,
  getEncryptionStatus,
  phaseOf,
  progressOf,
  subscribeEncryption,
  type EncryptionStatus,
} from '../services/entryEncryptionState';

export function EntryEncryptionPanel() {
  const diary = diaryService.getActive();
  const [status, setStatus] = useState<EncryptionStatus>(getEncryptionStatus);

  useEffect(() => subscribeEncryption(setStatus), []);
  useEffect(() => { void refreshEncryptionStatus(diary.id); }, [diary.id]);

  const start = useCallback(() => { void startEncryptPass(diary.id); }, [diary.id]);

  const phase = phaseOf(status);
  const pending = status.unsealed;

  return (
    <>
      <p className="settings-section-title">Entry encryption</p>

      <div className="settings-row">
        <div className="settings-row__label">
          <span>{diary.name}</span>
          <small>{describeEncryption(status)}</small>
        </div>
        {phase === 'running' ? (
          <button className="export-btn" type="button" onClick={cancelEncryptPass}>
            Stop
          </button>
        ) : (phase === 'partial' || phase === 'incomplete') && pending > 0 ? (
          <button className="export-btn" type="button" onClick={start}>
            Encrypt now
          </button>
        ) : null}
      </div>

      {phase === 'running' && (
        <div
          className="encrypt-progress"
          role="progressbar"
          aria-label="Encrypting entries"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={Math.round(progressOf(status) * 100)}
        >
          <div className="encrypt-progress__fill" style={{ width: `${progressOf(status) * 100}%` }} />
        </div>
      )}

      {phase === 'plain' && (
        <p className="settings-note">
          Entries, tags and voice-note transcripts are written as the plain text you typed.
          Set a password on this diary to seal them.
        </p>
      )}

      {phase === 'partial' && (
        <p className="settings-note">
          Rows written before this version are still in the clear. The pass can be stopped
          and resumed at any time — an interrupted run costs progress, never words.
        </p>
      )}

      {phase === 'incomplete' && (
        <p className="settings-note">
          {status.skipped} row{status.skipped === 1 ? '' : 's'} could not be read and{' '}
          {status.skipped === 1 ? 'was' : 'were'} left exactly as found. That usually means
          {' '}{status.skipped === 1 ? 'it was' : 'they were'} sealed under an older password
          whose key is gone; overwriting {status.skipped === 1 ? 'it' : 'them'} would turn
          {' '}unreadable into empty.
        </p>
      )}
    </>
  );
}
