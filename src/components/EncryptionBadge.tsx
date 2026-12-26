// ─────────────────────────────────────────────────────────────────────────────
// v0.8.9 — the "still encrypting" indicator.
//
// The pass keeps running when Settings is closed, and on a large diary it keeps
// running for minutes. An app that is rewriting every row on disk without
// saying so is exactly the kind of quiet behaviour this release has been
// removing, so the badge lives outside the settings tree and follows the store.
//
// It renders nothing at all unless a pass is running. Nothing to dismiss,
// nothing to configure, and no space taken the rest of the time.
// ─────────────────────────────────────────────────────────────────────────────

import { useEffect, useState } from 'react';
import {
  getEncryptionStatus,
  phaseOf,
  progressOf,
  subscribeEncryption,
  type EncryptionStatus,
} from '../services/entryEncryptionState';

export function EncryptionBadge() {
  const [status, setStatus] = useState<EncryptionStatus>(getEncryptionStatus);
  useEffect(() => subscribeEncryption(setStatus), []);

  if (phaseOf(status) !== 'running') return null;

  const percent = Math.round(progressOf(status) * 100);
  return (
    <span
      className="encrypt-badge"
      title={`Encrypting this diary — ${status.sealed} of ${status.sealed + status.unsealed} rows done`}
    >
      <span className="encrypt-badge__dot" aria-hidden="true" />
      Encrypting… {percent}%
    </span>
  );
}
