/**
 * v0.8.9 - the chunked container, which is what makes encrypted media seekable.
 *
 * Whole-file AES-GCM is not seekable: authentication covers the entire
 * ciphertext, so byte 0 must be decrypted before byte 900,000,000 can be
 * trusted. That is why `videoRecords.videoDisplayUrl` decrypts a clip in full
 * into a blob URL and says so in its own comment — and why, since 0.8.8
 * removed the length cap, a two-hour encrypted wallpaper clip means a
 * multi-gigabyte Blob in the WebView.
 *
 * This container encrypts fixed-size chunks independently so a range request
 * touches only the chunks it needs.
 *
 * The tests that matter are not the round-trip ones. They are the four that
 * prove an attacker cannot rearrange the file: reorder, truncate, splice
 * between files, and tamper with the header. Independent chunks are easy; the
 * work is binding them to a position and to a whole.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import {
  CHUNK_MAGIC,
  CHUNK_VERSION,
  DEFAULT_CHUNK_SIZE,
  decryptChunked,
  encryptChunked,
  parseChunkedHeader,
  readChunkedRange,
} from './chunkedCrypto';

let key: CryptoKey;
let otherKey: CryptoKey;

const bytes = (n: number, seed = 1) => {
  const out = new Uint8Array(n);
  // Deterministic but not uniform, so a wrong-offset read is detectable.
  for (let i = 0; i < n; i++) out[i] = (i * 31 + seed * 7) & 0xff;
  return out;
};

beforeAll(async () => {
  key = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  otherKey = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
});

describe('round trip', () => {
  it('returns exactly what went in, across chunk boundaries', async () => {
    // 2.5 chunks: a full chunk, another full chunk, and a partial. Small chunk
    // size on purpose — the property under test is the boundary arithmetic,
    // not the megabyte default, and toEqual on a multi-megabyte Uint8Array
    // walks it element by element and times out.
    const size = 1024;
    const plain = bytes(Math.floor(size * 2.5));
    const container = await encryptChunked(plain, key, size);
    expect(await decryptChunked(container, key)).toEqual(plain);
  });

  it('survives a realistic payload at the shipped chunk size', async () => {
    // 2.5 MiB at the real 1 MiB default. Compared by digest rather than
    // element-wise: it proves the same thing and does not spend ten seconds
    // doing it.
    const plain = bytes(Math.floor(DEFAULT_CHUNK_SIZE * 2.5));
    const container = await encryptChunked(plain, key, DEFAULT_CHUNK_SIZE);
    const out = await decryptChunked(container, key);
    expect(out.byteLength).toBe(plain.byteLength);
    const digest = async (b: Uint8Array) =>
      Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', b as BufferSource))).join(',');
    expect(await digest(out)).toBe(await digest(plain));
  });

  it('handles a payload smaller than one chunk', async () => {
    const plain = bytes(17);
    const out = await decryptChunked(await encryptChunked(plain, key), key);
    expect(out).toEqual(plain);
  });

  it('handles an exact multiple of the chunk size', async () => {
    // The off-by-one case: no partial trailing chunk, and no empty extra one.
    const size = 1024;
    const plain = bytes(size * 3);
    const container = await encryptChunked(plain, key, size);
    expect(parseChunkedHeader(container)!.totalChunks).toBe(3);
    expect(await decryptChunked(container, key)).toEqual(plain);
  });

  it('handles an empty payload', async () => {
    const out = await decryptChunked(await encryptChunked(new Uint8Array(0), key), key);
    expect(out).toEqual(new Uint8Array(0));
  });
});

describe('the header', () => {
  it('is readable without the key, because a range read needs it first', async () => {
    const container = await encryptChunked(bytes(5000), key, 1024);
    const h = parseChunkedHeader(container)!;
    expect(h.magic).toBe(CHUNK_MAGIC);
    expect(h.version).toBe(CHUNK_VERSION);
    expect(h.chunkSize).toBe(1024);
    expect(h.plainSize).toBe(5000);
    expect(h.totalChunks).toBe(5);
  });

  it('refuses something that is not one of ours', () => {
    expect(parseChunkedHeader(new Uint8Array(64))).toBeNull();
    expect(parseChunkedHeader(new Uint8Array(4))).toBeNull();
  });
});

describe('range reads only touch the chunks they need', () => {
  it('reads a slice that sits inside one chunk', async () => {
    const plain = bytes(4096);
    const container = await encryptChunked(plain, key, 1024);
    const got = await readChunkedRange(container, key, 100, 200);
    expect(got).toEqual(plain.slice(100, 200));
  });

  it('reads a slice that spans several chunks', async () => {
    const plain = bytes(4096);
    const container = await encryptChunked(plain, key, 1024);
    const got = await readChunkedRange(container, key, 900, 2500);
    expect(got).toEqual(plain.slice(900, 2500));
  });

  it('clamps a range that runs past the end', async () => {
    const plain = bytes(1000);
    const container = await encryptChunked(plain, key, 256);
    expect(await readChunkedRange(container, key, 900, 99999)).toEqual(plain.slice(900));
  });

  it('returns nothing for a range beyond the payload', async () => {
    const container = await encryptChunked(bytes(100), key, 256);
    expect(await readChunkedRange(container, key, 500, 600)).toEqual(new Uint8Array(0));
  });

  it('decrypts only the chunks the range covers', async () => {
    // The whole point. A 64-chunk file, one chunk requested: 1 decrypt, not 64.
    const size = 1024;
    const plain = bytes(size * 64);
    const container = await encryptChunked(plain, key, size);
    const real = crypto.subtle.decrypt.bind(crypto.subtle);
    let calls = 0;
    const subtle = crypto.subtle as unknown as { decrypt: typeof real };
    subtle.decrypt = (...args: Parameters<typeof real>) => { calls++; return real(...args); };
    try {
      await readChunkedRange(container, key, size * 10, size * 10 + 50);
    } finally {
      subtle.decrypt = real;
    }
    expect(calls).toBe(1);
  });
});

describe('tamper resistance — the reason this is not just independent chunks', () => {
  /** Byte offsets of chunk i's ciphertext inside the container. */
  const chunkSpan = (container: Uint8Array, i: number) => {
    const h = parseChunkedHeader(container)!;
    const stride = h.chunkSize + 16; // GCM tag
    const start = h.headerSize + i * stride;
    return [start, start + stride] as const;
  };

  it('rejects two chunks swapped over', async () => {
    // Independently encrypted chunks would decrypt happily in any order. The
    // chunk index is bound into the AAD, so a swap fails authentication.
    const size = 1024;
    const container = await encryptChunked(bytes(size * 4), key, size);
    const [a0, a1] = chunkSpan(container, 0);
    const [b0, b1] = chunkSpan(container, 1);
    const swapped = new Uint8Array(container);
    swapped.set(container.slice(b0, b1), a0);
    swapped.set(container.slice(a0, a1), b0);
    await expect(decryptChunked(swapped, key)).rejects.toThrow();
  });

  it('rejects a truncated file rather than returning a short one', async () => {
    // Dropping trailing chunks must not look like a shorter video. The total
    // count is bound into every chunk's AAD, so the survivors no longer verify.
    const size = 1024;
    const container = await encryptChunked(bytes(size * 4), key, size);
    const cut = container.slice(0, chunkSpan(container, 2)[0]);
    await expect(decryptChunked(cut, key)).rejects.toThrow();
  });

  it('rejects a chunk spliced in from another file', async () => {
    // Same key, same position, different file. The base nonce is random per
    // file, so the transplanted chunk cannot authenticate here.
    const size = 1024;
    const a = await encryptChunked(bytes(size * 3, 1), key, size);
    const b = await encryptChunked(bytes(size * 3, 2), key, size);
    const [s, e] = chunkSpan(a, 1);
    const frankenstein = new Uint8Array(a);
    frankenstein.set(b.slice(s, e), s);
    await expect(decryptChunked(frankenstein, key)).rejects.toThrow();
  });

  it('rejects a header edited to lie about the chunk size', async () => {
    // The header is plaintext by necessity — a range read parses it before it
    // has decrypted anything — so its fields are bound into every chunk's AAD.
    const container = await encryptChunked(bytes(4096), key, 1024);
    const lied = new Uint8Array(container);
    const h = parseChunkedHeader(container)!;
    new DataView(lied.buffer).setUint32(h.chunkSizeOffset, 512, true);
    await expect(decryptChunked(lied, key)).rejects.toThrow();
  });

  it('rejects a flipped bit in the payload', async () => {
    const container = await encryptChunked(bytes(2048), key, 1024);
    const flipped = new Uint8Array(container);
    const [s] = chunkSpan(container, 1);
    flipped[s] ^= 0x01;
    await expect(decryptChunked(flipped, key)).rejects.toThrow();
  });

  it('rejects the wrong key', async () => {
    const container = await encryptChunked(bytes(2048), key, 1024);
    await expect(decryptChunked(container, otherKey)).rejects.toThrow();
  });

  it('fails a range read on a tampered chunk too, not just a whole-file read', async () => {
    // A seek must not become a way to skip authentication.
    const size = 1024;
    const container = await encryptChunked(bytes(size * 4), key, size);
    const flipped = new Uint8Array(container);
    const h = parseChunkedHeader(container)!;
    flipped[h.headerSize + (size + 16) * 2] ^= 0xff;
    await expect(readChunkedRange(flipped, key, size * 2, size * 2 + 10)).rejects.toThrow();
  });
});

describe('nonces are never reused', () => {
  it('gives every chunk in a file a different nonce', async () => {
    const size = 512;
    const container = await encryptChunked(bytes(size * 8), key, size);
    const h = parseChunkedHeader(container)!;
    // Derived, not stored, so assert the derivation is injective over indices.
    const seen = new Set<string>();
    for (let i = 0; i < h.totalChunks; i++) {
      const n = h.nonceFor(i);
      seen.add(Array.from(n).join(','));
    }
    expect(seen.size).toBe(h.totalChunks);
  });

  it('gives two files different nonces for the same chunk index', async () => {
    const a = parseChunkedHeader(await encryptChunked(bytes(1024), key, 512))!;
    const b = parseChunkedHeader(await encryptChunked(bytes(1024), key, 512))!;
    expect(Array.from(a.nonceFor(0))).not.toEqual(Array.from(b.nonceFor(0)));
  });
});
