// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import { diaryService, DIARIES_KEY } from './diaryService';
import { unwrapDataKey } from './encryptionService';
import { clearAllDataKeys, getDataKey } from './diaryEncryption';

async function rawKey(key: CryptoKey): Promise<string> {
  const raw = new Uint8Array(await crypto.subtle.exportKey('raw', key));
  return Array.from(raw).map(b => b.toString(16).padStart(2, '0')).join('');
}

function diaryById(id: string) {
  return diaryService.loadList().diaries.find(d => d.id === id)!;
}

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
});

describe('setting a first password', () => {
  it('wraps one key under both the password and the recovery key', async () => {
    // The recovery key is only useful if it opens the same lock. Storing a
    // verifier of it, as before, proved the user knew it and nothing more.
    const d = await diaryService.create('Journal', '#3e7d6a');
    const recoveryKey = await diaryService.setPassword(d.id, 'correct horse');
    expect(recoveryKey).toBeTruthy();

    const stored = diaryById(d.id);
    expect(stored.wrappedDataKey).toBeTruthy();
    expect(stored.recoveryWrappedDataKey).toBeTruthy();

    const viaPassword = await unwrapDataKey(stored.wrappedDataKey!, 'correct horse');
    const viaRecovery = await unwrapDataKey(stored.recoveryWrappedDataKey!, recoveryKey!);
    expect(await rawKey(viaPassword)).toBe(await rawKey(viaRecovery));
  });

  it('clears both wraps when the password is removed', async () => {
    const d = await diaryService.create('Journal', '#3e7d6a');
    await diaryService.setPassword(d.id, 'correct horse');
    await diaryService.setPassword(d.id, '');
    const stored = diaryById(d.id);
    expect(stored.wrappedDataKey).toBeNull();
    expect(stored.recoveryWrappedDataKey).toBeNull();
  });
});

describe('changing an existing password', () => {
  it('keeps the data key, so media encrypted before still decrypts', async () => {
    // The regression this whole task exists for. Before the fix the second
    // setPassword call minted a new DEK and this ciphertext became garbage.
    const d = await diaryService.create('Journal', '#3e7d6a');
    await diaryService.setPassword(d.id, 'first pw');

    const before = await getDataKey(d.id, 'first pw');
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const secret = new TextEncoder().encode('a photo of the sea');
    const cipher = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, before!, secret);

    await diaryService.setPassword(d.id, 'second pw', 'first pw');

    clearAllDataKeys();
    const after = await getDataKey(d.id, 'second pw');
    const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, after!, cipher);
    expect(new TextDecoder().decode(plain)).toBe('a photo of the sea');
  });

  it('keeps the recovery wrap pointing at the same key', async () => {
    const d = await diaryService.create('Journal', '#3e7d6a');
    await diaryService.setPassword(d.id, 'first pw');
    const newRecovery = await diaryService.setPassword(d.id, 'second pw', 'first pw');

    const stored = diaryById(d.id);
    const viaPassword = await unwrapDataKey(stored.wrappedDataKey!, 'second pw');
    const viaRecovery = await unwrapDataKey(stored.recoveryWrappedDataKey!, newRecovery!);
    expect(await rawKey(viaPassword)).toBe(await rawKey(viaRecovery));
  });

  it('refuses rather than regenerating when the key cannot be reached', async () => {
    // Failing loudly beats silently orphaning someone's media, which is exactly
    // what the old code did on this path.
    const d = await diaryService.create('Journal', '#3e7d6a');
    await diaryService.setPassword(d.id, 'first pw');
    const wrapBefore = diaryById(d.id).wrappedDataKey;

    clearAllDataKeys();
    await expect(diaryService.setPassword(d.id, 'second pw')).rejects.toThrow('LOCKED');
    expect(diaryById(d.id).wrappedDataKey).toEqual(wrapBefore);
  });

  it('refuses on a wrong current password', async () => {
    const d = await diaryService.create('Journal', '#3e7d6a');
    await diaryService.setPassword(d.id, 'first pw');
    clearAllDataKeys();
    await expect(diaryService.setPassword(d.id, 'second pw', 'wrong')).rejects.toThrow('LOCKED');
  });
});

describe('resetting a password with the recovery key', () => {
  it('keeps the data key, so media survives the reset', async () => {
    const d = await diaryService.create('Journal', '#3e7d6a');
    const recoveryKey = await diaryService.setPassword(d.id, 'forgotten');

    const before = await getDataKey(d.id, 'forgotten');
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const secret = new TextEncoder().encode('a photo of the sea');
    const cipher = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, before!, secret);

    clearAllDataKeys();
    await diaryService.resetPassword(d.id, 'brand new', recoveryKey!);

    clearAllDataKeys();
    const after = await getDataKey(d.id, 'brand new');
    const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, after!, cipher);
    expect(new TextDecoder().decode(plain)).toBe('a photo of the sea');
  });

  it('issues a working recovery key for next time', async () => {
    const d = await diaryService.create('Journal', '#3e7d6a');
    const first = await diaryService.setPassword(d.id, 'forgotten');
    clearAllDataKeys();
    const second = await diaryService.resetPassword(d.id, 'brand new', first!);
    expect(second).not.toBe(first);
    expect(await diaryService.verifyRecoveryKey(d.id, second)).toBe(true);
  });

  it('refuses a wrong recovery key without touching the stored wrap', async () => {
    const d = await diaryService.create('Journal', '#3e7d6a');
    await diaryService.setPassword(d.id, 'forgotten');
    const wrapBefore = diaryById(d.id).wrappedDataKey;
    clearAllDataKeys();
    await expect(diaryService.resetPassword(d.id, 'brand new', 'AAAA-BBBB-CCCC-DDDD'))
      .rejects.toThrow('LOCKED');
    expect(diaryById(d.id).wrappedDataKey).toEqual(wrapBefore);
  });

it('fails closed on a tampered wrap rather than yielding a key', async () => {
    // AES-GCM is authenticated, so a modified wrap must fail to unwrap rather
    // than quietly producing the wrong key. Swapping in an attacker's own wrap
    // gains nothing either: the DEK inside it cannot decrypt media encrypted under the real one.
    const d = await diaryService.create('Journal', '#3e7d6a');
    await diaryService.setPassword(d.id, 'forgotten');

    const stored = diaryById(d.id);
    // Flipped to a character it is guaranteed not to already be. Replacing the
    // first character with a fixed letter left this test passing for the wrong
    // reason roughly one run in sixty-four -- whenever the wrap happened to
    // start with that letter, nothing was tampered with at all.
    const original = stored.wrappedDataKey!.key;
    const tampered = {
      ...stored.wrappedDataKey!,
      key: (original[0] === 'A' ? 'B' : 'A') + original.slice(1),
    };
    expect(tampered.key).not.toBe(original);
    const list = diaryService.loadList();
    const diaries = list.diaries.map(x =>
      x.id === d.id ? { ...x, wrappedDataKey: tampered } : x);
    localStorage.setItem(DIARIES_KEY, JSON.stringify({ version: 1, diaries, activeId: list.activeDiaryId }));

    clearAllDataKeys();
    await expect(getDataKey(d.id, 'forgotten')).resolves.toBeNull();
  });

  it('refuses on a diary with no recovery wrap, saying the key cannot help', async () => {
    // A pre-0.8.6 diary. Its old recovery key was only ever stored as a
    // verifier, so there is nothing for it to unwrap. Task 5 upgrades such a
    // diary at its next password unlock; until then this must fail honestly
    // rather than mint a new key and strand the media.
    const d = await diaryService.create('Journal', '#3e7d6a');
    const recoveryKey = await diaryService.setPassword(d.id, 'forgotten');
    const list = diaryService.loadList();
    const diaries = list.diaries.map(x =>
      x.id === d.id ? { ...x, recoveryWrappedDataKey: null } : x);
    localStorage.setItem(DIARIES_KEY, JSON.stringify({ version: 1, diaries, activeId: list.activeDiaryId }));

    clearAllDataKeys();
    await expect(diaryService.resetPassword(d.id, 'brand new', recoveryKey!))
      .rejects.toThrow('NO_RECOVERY_WRAP');
  });
});
describe('a diary from before 0.8.6', () => {
  async function makeLegacy(password: string) {
    // A diary whose data key was only ever wrapped under its password. Its
    // recovery key was stored as a verifier and nothing more, so there is
    // nothing to unwrap and no way to build the second wrap without the
    // password in hand.
    const d = await diaryService.create('Journal', '#3e7d6a');
    await diaryService.setPassword(d.id, password);
    const list = diaryService.loadList();
    const diaries = list.diaries.map(x =>
      x.id === d.id ? { ...x, recoveryWrappedDataKey: null } : x);
    localStorage.setItem(DIARIES_KEY, JSON.stringify({ ...list, diaries }));
    clearAllDataKeys();
    return d;
  }

  it('gains a recovery wrap at the next password unlock', async () => {
    const d = await makeLegacy('old pw');
    expect(diaryById(d.id).recoveryWrappedDataKey).toBeNull();

    expect(await diaryService.verifyPassword(d.id, 'old pw')).toBe(true);
    expect(diaryById(d.id).recoveryWrappedDataKey).toBeTruthy();
  });

  it('keeps the same data key through the upgrade', async () => {
    // The upgrade must not become a second way to lose the media it exists
    // to protect.
    const d = await makeLegacy('old pw');
    const before = await getDataKey(d.id, 'old pw');
    const raw = await rawKey(before!);

    clearAllDataKeys();
    await diaryService.verifyPassword(d.id, 'old pw');

    const issued = diaryService.consumeReissuedRecoveryKey(d.id);
    const viaRecovery = await unwrapDataKey(diaryById(d.id).recoveryWrappedDataKey!, issued!);
    expect(await rawKey(viaRecovery)).toBe(raw);
  });

  it('offers the reissued key once, and only once', async () => {
    // It is never persisted, so a screen that does not show it has lost it.
    const d = await makeLegacy('old pw');
    await diaryService.verifyPassword(d.id, 'old pw');
    expect(diaryService.consumeReissuedRecoveryKey(d.id)).toBeTruthy();
    expect(diaryService.consumeReissuedRecoveryKey(d.id)).toBeNull();
  });

  it('reissues a key that actually verifies', async () => {
    const d = await makeLegacy('old pw');
    await diaryService.verifyPassword(d.id, 'old pw');
    const issued = diaryService.consumeReissuedRecoveryKey(d.id);
    expect(await diaryService.verifyRecoveryKey(d.id, issued!)).toBe(true);
  });

  it('does not upgrade on a wrong password', async () => {
    const d = await makeLegacy('old pw');
    expect(await diaryService.verifyPassword(d.id, 'wrong')).toBe(false);
    expect(diaryById(d.id).recoveryWrappedDataKey).toBeNull();
    expect(diaryService.consumeReissuedRecoveryKey(d.id)).toBeNull();
  });

  it('leaves an already-upgraded diary alone', async () => {
    const d = await diaryService.create('Journal', '#3e7d6a');
    await diaryService.setPassword(d.id, 'pw');
    const wrapBefore = diaryById(d.id).recoveryWrappedDataKey;
    clearAllDataKeys();
    await diaryService.verifyPassword(d.id, 'pw');
    expect(diaryById(d.id).recoveryWrappedDataKey).toEqual(wrapBefore);
    expect(diaryService.consumeReissuedRecoveryKey(d.id)).toBeNull();
  });
});

describe('removing a password', () => {
  it('refuses when the data key cannot be reached', async () => {
    // Clearing wrappedDataKey throws the key away. Media encrypted under it
    // still carries its iv, so nothing can ever read it again -- the same loss
    // as the password-change bug, on the path nobody looked at.
    const d = await diaryService.create('Journal', '#3e7d6a');
    await diaryService.setPassword(d.id, 'pw');
    const wrapBefore = diaryById(d.id).wrappedDataKey;

    clearAllDataKeys();
    await expect(diaryService.setPassword(d.id, '')).rejects.toThrow('LOCKED');
    expect(diaryById(d.id).wrappedDataKey).toEqual(wrapBefore);
  });

  it('removes it when the diary is unlocked', async () => {
    const d = await diaryService.create('Journal', '#3e7d6a');
    await diaryService.setPassword(d.id, 'pw');
    await expect(diaryService.setPassword(d.id, '')).resolves.toBeNull();
    expect(diaryById(d.id).wrappedDataKey).toBeNull();
    expect(diaryById(d.id).recoveryWrappedDataKey).toBeNull();
  });

  it('removes it with the current password supplied', async () => {
    const d = await diaryService.create('Journal', '#3e7d6a');
    await diaryService.setPassword(d.id, 'pw');
    clearAllDataKeys();
    await expect(diaryService.setPassword(d.id, '', 'pw')).resolves.toBeNull();
    expect(diaryById(d.id).wrappedDataKey).toBeNull();
  });

  it('leaves a diary that never had encryption alone', async () => {
    const d = await diaryService.create('Journal', '#3e7d6a');
    await expect(diaryService.setPassword(d.id, '')).resolves.toBeNull();
  });
});
