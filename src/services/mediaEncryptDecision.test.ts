/**
 * v0.8.9 — whether a blob gets encrypted, left plain, or refused.
 *
 * The case worth having a test for is the one that used to fall through: an
 * owning diary that HAS a key which is not in memory. That stored the blob in
 * the clear, silently, while the user believed their pictures were encrypted —
 * and a plain blob is indistinguishable from one written before the password
 * existed, so no later pass would ever have found it.
 */
import { describe, expect, it } from 'vitest';
import { decideMediaEncryption, type EncryptInputs } from './mediaEncryptDecision';

const inputs = (over: Partial<EncryptInputs> = {}): EncryptInputs => ({
  ownerId: 'd1', ownerHasKey: true, keyInMemory: true, wanted: true, ...over,
});

describe('decideMediaEncryption', () => {
  it('encrypts when the owner is known, has a key, and the key is in hand', () => {
    expect(decideMediaEncryption(inputs())).toEqual({ action: 'encrypt' });
  });

  it('refuses when the diary has a key that is not in memory', () => {
    // The whole reason this module exists.
    const d = decideMediaEncryption(inputs({ keyInMemory: false }));
    expect(d.action).toBe('refuse');
  });

  it('names the diary and says what to do about it', () => {
    const d = decideMediaEncryption(inputs({ keyInMemory: false }));
    expect(d.action === 'refuse' && d.reason).toMatch(/d1/);
    expect(d.action === 'refuse' && d.reason).toMatch(/unlock the diary and try again/i);
  });

  it('never answers plain for a locked diary, whatever else is true', () => {
    // A regression here is invisible: the write succeeds, the picture displays,
    // and only the bytes on disk are wrong.
    for (const wanted of [true]) {
      for (const ownerId of ['d1', 'd2']) {
        const d = decideMediaEncryption({ ownerId, ownerHasKey: true, keyInMemory: false, wanted });
        expect(d.action).not.toBe('plain');
      }
    }
  });

  it('stores plain when the owning diary cannot be identified', () => {
    // Unchanged judgement: plaintext is recoverable, ciphertext under a key
    // nobody can name is not.
    const d = decideMediaEncryption(inputs({ ownerId: null }));
    expect(d.action).toBe('plain');
    expect(d.action === 'plain' && d.reason).toMatch(/could not be identified/i);
  });

  it('stores plain for a diary with no password', () => {
    const d = decideMediaEncryption(inputs({ ownerHasKey: false }));
    expect(d.action).toBe('plain');
    expect(d.action === 'plain' && d.reason).toMatch(/no password/i);
  });

  it('honours an opted-out clip before anything else', () => {
    // The video opt-out is a choice the user made in the recorder, so it is not
    // a downgrade and must not become a refusal — including while locked, where
    // there is no key to use anyway.
    const d = decideMediaEncryption(inputs({ wanted: false, keyInMemory: false }));
    expect(d.action).toBe('plain');
    expect(d.action === 'plain' && d.reason).toMatch(/you chose this/i);
  });

  it('does not treat an unknown owner as a reason to refuse', () => {
    // Refusing there would block saving a picture to an ordinary unencrypted
    // diary whose entry row has not been written yet.
    const d = decideMediaEncryption(inputs({ ownerId: null, keyInMemory: false }));
    expect(d.action).toBe('plain');
  });
});
