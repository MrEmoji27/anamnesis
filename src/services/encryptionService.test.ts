import { describe, it, expect } from 'vitest';
import {
  generateDataKey, wrapDataKey, unwrapDataKey, rewrapDataKey, createDiaryEncryption,
  encryptField, decryptField, isEncryptedField, ENC_FIELD_PREFIX,
} from './encryptionService';
import { DecryptError } from './cryptoService';

// Faster KDF for tests (the production default is 310k iterations).
const IT = 1000;

describe('data-key wrapping (envelope encryption)', () => {
  it('wraps and unwraps a data key; the unwrapped key decrypts data', async () => {
    const dek = await generateDataKey();
    const wrapped = await wrapDataKey(dek, 'hunter2', IT);
    const cipher = await encryptField('secret diary text', dek);

    const dek2 = await unwrapDataKey(wrapped, 'hunter2');
    expect(await decryptField(cipher, dek2)).toBe('secret diary text');
  });

  it('rejects the wrong password', async () => {
    const dek = await generateDataKey();
    const wrapped = await wrapDataKey(dek, 'correct', IT);
    await expect(unwrapDataKey(wrapped, 'wrong')).rejects.toBeInstanceOf(DecryptError);
  });

  it('the wrapped key blob never contains the raw key (different each wrap)', async () => {
    const dek = await generateDataKey();
    const w1 = await wrapDataKey(dek, 'pw', IT);
    const w2 = await wrapDataKey(dek, 'pw', IT);
    // Random salt+iv => same key wraps to different ciphertext.
    expect(w1.key).not.toBe(w2.key);
    expect(w1.kdf.salt).not.toBe(w2.kdf.salt);
  });
});

describe('rewrapDataKey (password reset / recovery)', () => {
  it('re-wraps the same key under a new password without orphaning data', async () => {
    const dek = await generateDataKey();
    const wrapped = await wrapDataKey(dek, 'oldpw', IT);
    const cipher = await encryptField('important memory', dek);

    const rewrapped = await rewrapDataKey(wrapped, 'oldpw', 'newpw', IT);

    // Old password no longer opens the re-wrapped blob…
    await expect(unwrapDataKey(rewrapped, 'oldpw')).rejects.toBeInstanceOf(DecryptError);
    // …new password does, and the SAME data is still readable.
    const dek2 = await unwrapDataKey(rewrapped, 'newpw');
    expect(await decryptField(cipher, dek2)).toBe('important memory');
  });
});

describe('field encryption', () => {
  it('round-trips a field and marks it encrypted', async () => {
    const { dataKey } = await createDiaryEncryption('pw');
    const c = await encryptField('<p>hello</p>', dataKey);
    expect(c.startsWith(ENC_FIELD_PREFIX)).toBe(true);
    expect(isEncryptedField(c)).toBe(true);
    expect(c).not.toContain('hello'); // ciphertext, not plaintext
    expect(await decryptField(c, dataKey)).toBe('<p>hello</p>');
  });

  it('passes plaintext through decryptField unchanged', async () => {
    const { dataKey } = await createDiaryEncryption('pw');
    expect(isEncryptedField('plain')).toBe(false);
    expect(await decryptField('plain', dataKey)).toBe('plain');
  });

  it('fails to decrypt tampered ciphertext', async () => {
    const { dataKey } = await createDiaryEncryption('pw');
    const c = await encryptField('top secret', dataKey);
    const tampered = c.slice(0, -2) + (c.endsWith('A') ? 'B' : 'A');
    await expect(decryptField(tampered, dataKey)).rejects.toBeInstanceOf(DecryptError);
  });

  it('cannot decrypt with a different diary key', async () => {
    const a = await createDiaryEncryption('pw');
    const b = await createDiaryEncryption('pw');
    const c = await encryptField('cross-diary', a.dataKey);
    await expect(decryptField(c, b.dataKey)).rejects.toBeInstanceOf(DecryptError);
  });
});
