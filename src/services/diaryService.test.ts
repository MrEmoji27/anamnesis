// @vitest-environment jsdom
import { describe, it, expect, beforeEach } from 'vitest';
import { diaryService } from './diaryService';
import { isKdfVerifier } from './cryptoService';

const getDiary = (id: string) => diaryService.loadList().diaries.find(d => d.id === id)!;

async function legacyDigest(pw: string): Promise<string> {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(pw));
  return Array.from(new Uint8Array(buf)).map(b => b.toString(16).padStart(2, '0')).join('');
}

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
});

describe('diaryService passwords (KDF)', () => {
  it('setPassword stores a salted KDF verifier, not a digest', async () => {
    await diaryService.setPassword('default', 'hunter2');
    expect(isKdfVerifier(getDiary('default').passwordHash)).toBe(true);
    expect(await diaryService.verifyPassword('default', 'hunter2')).toBe(true);
    expect(await diaryService.verifyPassword('default', 'wrong')).toBe(false);
  });

  it('verifies a legacy SHA-256 digest and upgrades it on success', async () => {
    // Simulate a pre-0.7.0 diary with a plain digest.
    const list = diaryService.loadList();
    list.diaries[0].passwordHash = await legacyDigest('old password');
    localStorage.setItem('anamnesis.diaries', JSON.stringify(list));

    expect(await diaryService.verifyPassword('default', 'wrong')).toBe(false);
    expect(isKdfVerifier(getDiary('default').passwordHash)).toBe(false); // not upgraded on failure

    expect(await diaryService.verifyPassword('default', 'old password')).toBe(true);
    expect(isKdfVerifier(getDiary('default').passwordHash)).toBe(true);  // upgraded
    // Still verifies after the upgrade.
    expect(await diaryService.verifyPassword('default', 'old password')).toBe(true);
  });

  it('removing the password clears the hash and lock state', async () => {
    await diaryService.setPassword('default', 'pw');
    await diaryService.setPassword('default', '');
    expect(getDiary('default').passwordHash).toBeNull();
    expect(diaryService.isUnlocked('default')).toBe(true);
  });

  it('lock/unlock flags govern isUnlocked only for protected diaries', async () => {
    await diaryService.setPassword('default', 'pw');
    expect(diaryService.isUnlocked('default')).toBe(true); // setPassword unlocks
    diaryService.lock('default');
    expect(diaryService.isUnlocked('default')).toBe(false);
    diaryService.unlock('default');
    expect(diaryService.isUnlocked('default')).toBe(true);
  });
});
