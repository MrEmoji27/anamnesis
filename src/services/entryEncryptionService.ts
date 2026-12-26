/**
 * v0.8.9 — running the encryption pass, and keeping the app honest about it.
 *
 * Three modules meet here and nothing else knows about all three: `db` holds
 * the rows, `entryEncryptPass` does the sealing, `entryEncryptionState` holds
 * what the UI shows. Keeping the wiring in one small file is what lets the
 * other three be tested without any of the others.
 *
 * ## Why the pass is not started automatically
 *
 * It could be — the key is in memory the moment a diary unlocks, and sealing is
 * plainly what the user wants if they set a password. But a pass over a large
 * diary is minutes of sustained disk writes, and starting that unasked, on
 * unlock, on a laptop on battery, is the kind of helpfulness that gets an app
 * uninstalled. The state is refreshed automatically and shown; starting is a
 * button. `startEncryptPass` is also safe to call twice — the second caller
 * gets the first one's promise rather than a second pass racing the first.
 */
import { countSealed, countUnsealed, runEncryptPass } from './db';
import { hasEncryption } from './diaryEncryption';
import type { PassResult } from './entryEncryptPass';
import {
  getEncryptionStatus,
  setEncryptionStatus,
  type EncryptionStatus,
} from './entryEncryptionState';

/**
 * One pass at a time, app-wide, with its own cancel token.
 *
 * Not a limitation so much as the honest consequence of the status store's
 * shape: it holds ONE diary's numbers, so two passes running at once cannot
 * both be represented and whichever reported last would win. A second call for
 * the same diary joins the first; a call for a DIFFERENT diary is refused and
 * logged rather than started.
 *
 * The token lives on the record rather than in a module flag. A shared flag
 * meant starting a second pass reset it and un-cancelled the first, and
 * cancelling cancelled both.
 */
type InFlight = {
  diaryId: string;
  promise: Promise<PassResult | null>;
  cancel: () => void;
};

let inFlight: InFlight | null = null;
/** Identity of the pass that owns `inFlight`, so a finished pass only clears
 *  its own registration. A separate variable because a check on `inFlight`
 *  itself narrows to null inside the pass body. */
let activeToken: object | null = null;

/** Count what is sealed and what is not, and publish it. */
export async function refreshEncryptionStatus(diaryId: string): Promise<EncryptionStatus> {
  const hasKey = hasEncryption(diaryId);
  try {
    const [sealed, unsealed] = await Promise.all([countSealed(diaryId), countUnsealed(diaryId)]);
    return setEncryptionStatus({
      diaryId,
      hasKey,
      sealed: sealed.entries + sealed.notes,
      unsealed: unsealed.entries + unsealed.notes,
      counted: true,
    });
  } catch (err) {
    // Browser dev has no SQLite, and a query can fail for other reasons too.
    // `counted: false` is the important half: zero-and-zero would otherwise
    // read as "nothing left to seal" and the panel would tell the user their
    // diary is encrypted on the strength of a count that never happened.
    console.warn('[anamnesis/encryption] could not count rows', err);
    return setEncryptionStatus({ diaryId, hasKey, sealed: 0, unsealed: 0, counted: false });
  }
}

/**
 * Seal everything in this diary that is not sealed yet.
 *
 * Returns null when there is no key in memory, which is the ordinary state of a
 * diary with no password rather than an error.
 */
export function startEncryptPass(diaryId: string): Promise<PassResult | null> {
  if (inFlight) {
    if (inFlight.diaryId === diaryId) return inFlight.promise;
    console.warn(
      `[anamnesis/encryption] a pass is already running for diary ${inFlight.diaryId}; not starting one for ${diaryId}`,
    );
    return Promise.resolve(null);
  }

  // Captured before the pass starts. The pass reports progress against the rows
  // IT is responsible for; the readout is about the whole diary, so the rows
  // already sealed before this run have to be added back or the bar would jump
  // to zero the moment a second pass began.
  const before = getEncryptionStatus();
  const alreadySealed = before.diaryId === diaryId ? before.sealed : 0;

  let stop = false;
  const token = {};
  activeToken = token;
  const promise = (async () => {
    setEncryptionStatus({ diaryId, running: true, skipped: 0, ran: true });
    try {
      return await runEncryptPass(diaryId, {
        shouldStop: () => stop,
        onProgress: p => setEncryptionStatus({
          sealed: alreadySealed + p.done,
          unsealed: p.total - p.done,
          skipped: p.skipped,
        }),
      });
    } finally {
      // Only if it is still ours. Clearing unconditionally would wipe a later
      // pass's registration and leave `isEncryptPassRunning` lying.
      if (activeToken === token) { inFlight = null; activeToken = null; }
      setEncryptionStatus({ running: false });
      // Re-count rather than trusting the tally: the pass counts what it sealed,
      // the database knows what is actually sealed, and only one of those two is
      // still right if a save landed while the pass was running.
      await refreshEncryptionStatus(diaryId);
    }
  })();

  inFlight = { diaryId, promise, cancel: () => { stop = true; } };
  return promise;
}

/** Ask the running pass to stop after the batch it is on. */
export function cancelEncryptPass(): void {
  inFlight?.cancel();
}

/** Is a pass running right now? */
export function isEncryptPassRunning(): boolean {
  return inFlight !== null;
}
