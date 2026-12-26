/**
 * v0.8.9 — what the app says about a diary's encryption, and when.
 *
 * The pass itself is in `entryEncryptPass.ts`. This is the small store the UI
 * reads, kept apart from it for two reasons: the sentences the user is shown
 * are worth testing on their own, and more than one place shows them — the
 * Security tab, and the indicator that appears while a pass is running.
 *
 * ## The one rule the wording follows
 *
 * Never claim a diary is encrypted while any of it is not. "Partly encrypted"
 * with a number is uncomfortable to show and is the only honest thing to say
 * during a pass that can take minutes on a large diary. A progress bar that
 * reads "Encrypted" at 40% would be a lie the app tells about the user's own
 * privacy, which is exactly the kind this project has been removing.
 */

export type EncryptionPhase =
  /** Not looked yet. */
  | 'unknown'
  /** No password on this diary, so nothing is sealed and nothing claims to be. */
  | 'plain'
  /** Password set, rows still in the clear, no pass running. */
  | 'partial'
  /** A pass is working through it now. */
  | 'running'
  /** Every row sealed. */
  | 'sealed'
  /** Finished, but some rows could not be sealed. */
  | 'incomplete';

export type EncryptionStatus = {
  diaryId: string;
  hasKey: boolean;
  running: boolean;
  /** Rows already sealed. */
  sealed: number;
  /** Rows not sealed yet. */
  unsealed: number;
  /** Rows the last pass refused. */
  skipped: number;
  /** Set once a pass has actually run in this session. */
  ran: boolean;
  /**
   * Have the row counts actually been read?
   *
   * Without this, a failed count fell through to `sealed: 0, unsealed: 0` and
   * `phaseOf` read that as "nothing left to seal" -- so a diary whose counts
   * could not be read at all was described to the user as **Encrypted**. The
   * browser build, which has no SQLite, hit it every time. A count that did not
   * happen has to say so rather than resolve to the most flattering answer.
   */
  counted: boolean;
};

export const IDLE: EncryptionStatus = {
  diaryId: '', hasKey: false, running: false, sealed: 0, unsealed: 0, skipped: 0,
  ran: false, counted: false,
};

export function phaseOf(s: EncryptionStatus): EncryptionPhase {
  if (!s.diaryId) return 'unknown';
  // `plain` before `counted`: a diary with no wrapped key needs no count to be
  // described honestly, and saying "Checking..." forever would be worse.
  if (!s.hasKey) return 'plain';
  if (s.running) return 'running';
  if (!s.counted) return 'unknown';
  if (s.skipped > 0 && s.ran) return 'incomplete';
  if (s.unsealed > 0) return 'partial';
  return 'sealed';
}

/** How far along, 0..1. Zero rows counts as finished, not as nothing done. */
export function progressOf(s: EncryptionStatus): number {
  const total = s.sealed + s.unsealed;
  if (total === 0) return 1;
  return s.sealed / total;
}

/**
 * The line shown under the diary's name.
 *
 * Short enough to sit in a settings row, and specific enough that a user can
 * tell the difference between "nothing is protected", "some of it is", and
 * "all of it is" without opening anything else.
 */
export function describeEncryption(s: EncryptionStatus): string {
  const total = s.sealed + s.unsealed;
  switch (phaseOf(s)) {
    case 'unknown':
      return 'Checking…';
    case 'plain':
      return 'No password — entries and transcripts are stored as plain text';
    case 'running':
      return `Encrypting — ${s.sealed} of ${total} done`;
    case 'partial':
      return total === s.unsealed
        ? `Not encrypted yet — ${s.unsealed} ${rows(s.unsealed)} written before this version`
        : `Partly encrypted — ${s.unsealed} ${rows(s.unsealed)} still in the clear`;
    case 'incomplete':
      return `Encrypted, except ${s.skipped} ${rows(s.skipped)} that could not be read`;
    case 'sealed':
      return 'Encrypted — entries, tags and transcripts are sealed with your password';
  }
}

function rows(n: number): string {
  return n === 1 ? 'row' : 'rows';
}

// ─────────────────────────────────────────────────────────────────────────────
// The store
//
// A plain subscribe/notify rather than a React context: the indicator lives
// outside the settings tree and the pass is started from a service, so both
// sides need to reach this without a provider in between.
// ─────────────────────────────────────────────────────────────────────────────

let current: EncryptionStatus = IDLE;
const listeners = new Set<(s: EncryptionStatus) => void>();

export function getEncryptionStatus(): EncryptionStatus {
  return current;
}

export function setEncryptionStatus(next: Partial<EncryptionStatus>): EncryptionStatus {
  current = { ...current, ...next };
  for (const fn of listeners) {
    // One throwing listener must not stop the others from being told, or a
    // crash in the indicator would freeze the settings panel's readout.
    try { fn(current); } catch (err) { console.error('[anamnesis/encryption] listener threw', err); }
  }
  return current;
}

export function subscribeEncryption(fn: (s: EncryptionStatus) => void): () => void {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}

/** Test seam: forget every listener and reset. */
export function resetEncryptionStatus(): void {
  current = IDLE;
  listeners.clear();
}
