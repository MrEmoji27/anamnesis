/**
 * v0.8.9 — whether a blob about to be stored gets encrypted, left plain, or
 * refused outright.
 *
 * Three outcomes rather than two, because "we cannot encrypt this" has two very
 * different causes and they deserve opposite answers:
 *
 * **The owning diary cannot be identified.** Store it plain. This is the
 * judgement already recorded in `mediaStorage.put`: plaintext is recoverable,
 * ciphertext under a key nobody can name is not. Nothing claimed otherwise, so
 * nothing is being downgraded.
 *
 * **The owning diary has a key, but it is not in memory.** Refuse. This is the
 * case that used to fall through and store the blob in the clear — the user has
 * a password, believes their pictures are encrypted, and the app quietly wrote
 * one that is not. Nothing in the file marks it, nothing in the UI says it, and
 * no later pass would ever find it, because a plain blob is indistinguishable
 * from one stored before the password existed.
 *
 * Refusing is loud and recoverable: the write fails, the user unlocks and tries
 * again. It should also be unreachable in ordinary use — a locked diary is
 * behind the lock screen, so a save arriving for one is a bug somewhere else,
 * and the whole point is to surface that rather than paper over it with a
 * plaintext file.
 *
 * This lives apart from `mediaStorage` because that module needs IndexedDB and
 * this decision does not, and the decision is the part worth testing — the same
 * split `mediaOwnership.ts` already uses for the question of *which* diary owns
 * a piece of media.
 */

export type EncryptDecision =
  | { action: 'encrypt' }
  | { action: 'plain'; reason: string }
  | { action: 'refuse'; reason: string };

export type EncryptInputs = {
  /** The diary this blob belongs to, or null when it could not be resolved. */
  ownerId: string | null;
  /** Does that diary have a wrapped data key? */
  ownerHasKey: boolean;
  /** Is that key unwrapped and in memory right now? */
  keyInMemory: boolean;
  /** False only for a video whose owner turned clip encryption off. */
  wanted: boolean;
};

export function decideMediaEncryption(i: EncryptInputs): EncryptDecision {
  if (!i.wanted) {
    return { action: 'plain', reason: 'clip encryption is off for this diary (you chose this)' };
  }
  if (!i.ownerId) {
    // Unchanged from before: no owner means no key to name, and a blob
    // encrypted under a guess is a blob nobody can open.
    return { action: 'plain', reason: 'the owning diary could not be identified' };
  }
  if (!i.ownerHasKey) {
    return { action: 'plain', reason: 'this diary has no password' };
  }
  if (!i.keyInMemory) {
    return {
      action: 'refuse',
      reason:
        `diary ${i.ownerId} is encrypted but its key is not in memory — ` +
        'refusing to store this in the clear. Unlock the diary and try again.',
    };
  }
  return { action: 'encrypt' };
}

/** Thrown by the media write path when the decision is `refuse`. */
export class MediaKeyUnavailableError extends Error {
  constructor(reason: string) {
    super(reason);
    this.name = 'MediaKeyUnavailableError';
  }
}
