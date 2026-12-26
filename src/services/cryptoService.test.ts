import { describe, it, expect } from 'vitest';
import {
  encryptString,
  decryptString,
  parseContainer,
  isEncryptedContainer,
  createPasswordVerifier,
  verifyPassword,
  isKdfVerifier,
  bytesToBase64,
  base64ToBytes,
  DecryptError,
} from './cryptoService';

// Low iteration count for test speed; production default stays 310k.
const FAST = 1_000;

describe('encrypted container', () => {
  it('round-trips plaintext (unicode included)', async () => {
    const plain = 'dear diary 📔 — ÆØÅ, 中文, \n multiline';
    const enc = await encryptString(plain, 'hunter2', 'backup', FAST);
    expect(await decryptString(enc, 'hunter2')).toBe(plain);
  });

  it('records cipher params in the header and is detectable', async () => {
    const enc = await encryptString('x', 'pw', 'export-markdown', FAST);
    const c = parseContainer(enc)!;
    expect(c).toMatchObject({
      format: 'anamnesis-encrypted',
      version: 1,
      payload: 'export-markdown',
      kdf: { name: 'PBKDF2', hash: 'SHA-256', iterations: FAST },
      cipher: { name: 'AES-GCM' },
    });
    expect(isEncryptedContainer(enc)).toBe(true);
    expect(isEncryptedContainer('{"version":3,"entries":[]}')).toBe(false);
    expect(isEncryptedContainer('not json')).toBe(false);
  });

  it('rejects a wrong passphrase with DecryptError', async () => {
    const enc = await encryptString('secret', 'right', 'backup', FAST);
    await expect(decryptString(enc, 'wrong')).rejects.toBeInstanceOf(DecryptError);
  });

  it('rejects tampered ciphertext (GCM auth)', async () => {
    const enc = await encryptString('secret', 'pw', 'backup', FAST);
    const c = parseContainer(enc)!;
    const bytes = base64ToBytes(c.data);
    bytes[0] ^= 0xff;
    c.data = bytesToBase64(bytes);
    await expect(decryptString(JSON.stringify(c), 'pw')).rejects.toBeInstanceOf(DecryptError);
  });

  it('uses a fresh salt and IV per encryption', async () => {
    const a = parseContainer(await encryptString('x', 'pw', 'backup', FAST))!;
    const b = parseContainer(await encryptString('x', 'pw', 'backup', FAST))!;
    expect(a.kdf.salt).not.toBe(b.kdf.salt);
    expect(a.cipher.iv).not.toBe(b.cipher.iv);
    expect(a.data).not.toBe(b.data);
  });

  it('handles large payloads (chunked base64)', async () => {
    const big = 'a'.repeat(2_000_000);
    const enc = await encryptString(big, 'pw', 'backup', FAST);
    expect(await decryptString(enc, 'pw')).toBe(big);
  });
});

describe('password verifier (salted KDF, replaces plain digest)', () => {
  it('verifies the correct password and rejects others', async () => {
    const v = await createPasswordVerifier('open sesame', FAST);
    expect(await verifyPassword('open sesame', v)).toBe(true);
    expect(await verifyPassword('open sesam', v)).toBe(false);
    expect(await verifyPassword('', v)).toBe(false);
  });

  it('salts: same password → different verifiers, both valid', async () => {
    const v1 = await createPasswordVerifier('pw', FAST);
    const v2 = await createPasswordVerifier('pw', FAST);
    expect(v1).not.toBe(v2);
    expect(await verifyPassword('pw', v1)).toBe(true);
    expect(await verifyPassword('pw', v2)).toBe(true);
  });

  it('isKdfVerifier distinguishes new verifiers from legacy digests', async () => {
    expect(isKdfVerifier(await createPasswordVerifier('pw', FAST))).toBe(true);
    expect(isKdfVerifier('5e884898da28047151d0e56f8dc629...')).toBe(false);
    expect(isKdfVerifier(null)).toBe(false);
  });

  it('rejects malformed verifiers without throwing', async () => {
    expect(await verifyPassword('pw', 'pbkdf2$bad')).toBe(false);
    expect(await verifyPassword('pw', 'pbkdf2$-1$AA$AA')).toBe(false);
    expect(await verifyPassword('pw', '')).toBe(false);
  });
});
