/**
 * v0.8.9 — a seekable AES-GCM container.
 *
 * ## Why
 *
 * Whole-file AES-GCM is not seekable. Authentication covers the entire
 * ciphertext, so nothing in the middle can be trusted until everything before
 * it has been decrypted. `videoRecords.videoDisplayUrl` is honest about the
 * consequence:
 *
 *   > An encrypted one is read and decrypted to a blob URL, which does mean
 *   > the clip is in memory while it plays.
 *
 * 0.8.8 then removed the length cap on background clips, so a two-hour
 * encrypted wallpaper is a multi-gigabyte Blob in the WebView. `<video>` wants
 * to range-request; GCM will not let it.
 *
 * This container encrypts fixed-size chunks independently, so a range request
 * decrypts only the chunks it overlaps.
 *
 * ## The part that is actually hard
 *
 * Independent chunks are trivial and insecure. Encrypt each chunk on its own
 * and an attacker who cannot read a byte can still rearrange the file:
 *
 * - **reorder** two chunks and each still authenticates in its new place
 * - **truncate** the tail and the file looks like a shorter, valid video
 * - **splice** a chunk from another file encrypted with the same key
 * - **edit the header**, which must stay plaintext because a range read parses
 *   it before it can decrypt anything
 *
 * So every chunk is authenticated against *where it sits and what it belongs
 * to*, by binding the header fields and the chunk index into the AAD:
 *
 *     AAD = magic ‖ version ‖ chunkSize ‖ plainSize ‖ totalChunks ‖ chunkIndex
 *
 * A chunk moved, duplicated, dropped, transplanted, or read under a doctored
 * header fails authentication. That is what makes this a container rather than
 * a pile of ciphertexts.
 *
 * ## Nonces
 *
 * A random 96-bit base nonce per file, with the chunk index XORed into its
 * last four bytes — the standard counter construction. Unique per (file,
 * chunk), which is the only thing GCM asks of you and the one mistake that
 * would break it completely. The nonce is derived, never stored per chunk.
 *
 * ## Layout
 *
 *     offset  size  field
 *     0       8     magic "ANAMCHNK"
 *     8       1     version
 *     9       3     reserved (zero)
 *     12      4     chunkSize  (u32 LE, plaintext bytes per chunk)
 *     16      8     plainSize  (u64 LE, total plaintext length)
 *     24      12    baseNonce
 *     36      —     chunk 0 ciphertext ‖ tag, chunk 1, …
 *
 * Each chunk is `chunkSize` plaintext bytes (the last may be shorter) followed
 * by GCM's 16-byte tag, so a chunk occupies `chunkSize + 16` bytes and the
 * offset of chunk *i* is arithmetic rather than a lookup.
 */

export const CHUNK_MAGIC = 'ANAMCHNK';
export const CHUNK_VERSION = 1;

/**
 * 1 MiB of plaintext per chunk.
 *
 * The trade: smaller chunks seek more precisely but add a 16-byte tag each and
 * more `crypto.subtle` calls; larger ones waste work on a small read. At 1 MiB
 * a seek decrypts at most a megabyte, and the tag overhead is 0.0015%.
 */
export const DEFAULT_CHUNK_SIZE = 1024 * 1024;

const MAGIC_BYTES = new TextEncoder().encode(CHUNK_MAGIC);
const TAG_BYTES = 16;
const NONCE_BYTES = 12;
const HEADER_SIZE = 36;
const CHUNK_SIZE_OFFSET = 12;

export type ChunkedHeader = {
  magic: string;
  version: number;
  chunkSize: number;
  plainSize: number;
  totalChunks: number;
  headerSize: number;
  /** Where `chunkSize` sits, so a test can prove tampering with it is caught. */
  chunkSizeOffset: number;
  /** The nonce for chunk `i`. Derived, so nothing per-chunk is stored. */
  nonceFor: (index: number) => Uint8Array;
};

/**
 * Read the header without the key.
 *
 * A range read has to know the chunk size before it can decrypt anything, so
 * this part is necessarily plaintext — which is exactly why its fields are
 * bound into every chunk's AAD. Null if these are not our bytes.
 */
export function parseChunkedHeader(container: Uint8Array): ChunkedHeader | null {
  if (container.byteLength < HEADER_SIZE) return null;
  for (let i = 0; i < MAGIC_BYTES.length; i++) {
    if (container[i] !== MAGIC_BYTES[i]) return null;
  }
  const view = new DataView(container.buffer, container.byteOffset, container.byteLength);
  const version = container[8];
  if (version !== CHUNK_VERSION) return null;

  const chunkSize = view.getUint32(CHUNK_SIZE_OFFSET, true);
  if (chunkSize <= 0) return null;
  // u64 read as two u32s: a diary will not reach 2^53 bytes, but reading it
  // as a single float would be a silent precision bug if one ever did.
  const lo = view.getUint32(16, true);
  const hi = view.getUint32(20, true);
  const plainSize = hi * 0x100000000 + lo;

  const baseNonce = container.slice(24, 24 + NONCE_BYTES);
  const totalChunks = plainSize === 0 ? 0 : Math.ceil(plainSize / chunkSize);

  return {
    magic: CHUNK_MAGIC,
    version,
    chunkSize,
    plainSize,
    totalChunks,
    headerSize: HEADER_SIZE,
    chunkSizeOffset: CHUNK_SIZE_OFFSET,
    nonceFor: (index: number) => {
      const nonce = new Uint8Array(baseNonce);
      // XOR the index into the trailing four bytes. Distinct indices give
      // distinct nonces for a given base, which is the requirement.
      nonce[8] ^= (index >>> 24) & 0xff;
      nonce[9] ^= (index >>> 16) & 0xff;
      nonce[10] ^= (index >>> 8) & 0xff;
      nonce[11] ^= index & 0xff;
      return nonce;
    },
  };
}

/** The bytes each chunk is authenticated against: the header, plus where it sits. */
function aadFor(h: Pick<ChunkedHeader, 'chunkSize' | 'plainSize' | 'totalChunks'>, index: number): Uint8Array {
  const aad = new Uint8Array(MAGIC_BYTES.length + 1 + 4 + 8 + 4 + 4);
  const view = new DataView(aad.buffer);
  aad.set(MAGIC_BYTES, 0);
  let o = MAGIC_BYTES.length;
  aad[o] = CHUNK_VERSION; o += 1;
  view.setUint32(o, h.chunkSize, true); o += 4;
  view.setUint32(o, h.plainSize % 0x100000000, true); o += 4;
  view.setUint32(o, Math.floor(h.plainSize / 0x100000000), true); o += 4;
  view.setUint32(o, h.totalChunks, true); o += 4;
  view.setUint32(o, index, true);
  return aad;
}

/** Encrypt `plain` into a seekable container. */
export async function encryptChunked(
  plain: Uint8Array,
  key: CryptoKey,
  chunkSize: number = DEFAULT_CHUNK_SIZE,
): Promise<Uint8Array> {
  if (chunkSize <= 0) throw new Error('chunkSize must be positive');

  const plainSize = plain.byteLength;
  const totalChunks = plainSize === 0 ? 0 : Math.ceil(plainSize / chunkSize);
  const baseNonce = crypto.getRandomValues(new Uint8Array(NONCE_BYTES));

  const header = new Uint8Array(HEADER_SIZE);
  const hv = new DataView(header.buffer);
  header.set(MAGIC_BYTES, 0);
  header[8] = CHUNK_VERSION;
  hv.setUint32(CHUNK_SIZE_OFFSET, chunkSize, true);
  hv.setUint32(16, plainSize % 0x100000000, true);
  hv.setUint32(20, Math.floor(plainSize / 0x100000000), true);
  header.set(baseNonce, 24);

  const meta = { chunkSize, plainSize, totalChunks };
  const parsed = parseChunkedHeader(header)!;

  const parts: Uint8Array[] = [header];
  for (let i = 0; i < totalChunks; i++) {
    const slice = plain.subarray(i * chunkSize, Math.min((i + 1) * chunkSize, plainSize));
    const sealed = await crypto.subtle.encrypt(
      { name: 'AES-GCM', iv: parsed.nonceFor(i) as BufferSource, additionalData: aadFor(meta, i) as BufferSource },
      key,
      slice as BufferSource,
    );
    parts.push(new Uint8Array(sealed));
  }

  const total = parts.reduce((n, p) => n + p.byteLength, 0);
  const out = new Uint8Array(total);
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.byteLength; }
  return out;
}

/** Decrypt and authenticate one chunk. Throws if it has been moved or edited. */
async function openChunk(
  container: Uint8Array,
  h: ChunkedHeader,
  key: CryptoKey,
  index: number,
): Promise<Uint8Array> {
  const stride = h.chunkSize + TAG_BYTES;
  const start = h.headerSize + index * stride;
  // The last chunk is short, so take whatever remains rather than a fixed span.
  const end = Math.min(start + stride, container.byteLength);
  if (start >= container.byteLength) {
    throw new Error(`chunked container is truncated: chunk ${index} is missing`);
  }
  const meta = { chunkSize: h.chunkSize, plainSize: h.plainSize, totalChunks: h.totalChunks };
  const opened = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: h.nonceFor(index) as BufferSource, additionalData: aadFor(meta, index) as BufferSource },
    key,
    container.subarray(start, end) as BufferSource,
  );
  return new Uint8Array(opened);
}

/** Decrypt the whole payload. Use `readChunkedRange` for playback. */
export async function decryptChunked(container: Uint8Array, key: CryptoKey): Promise<Uint8Array> {
  const h = parseChunkedHeader(container);
  if (!h) throw new Error('not a chunked container');
  if (h.totalChunks === 0) return new Uint8Array(0);

  const out = new Uint8Array(h.plainSize);
  let at = 0;
  for (let i = 0; i < h.totalChunks; i++) {
    const part = await openChunk(container, h, key, i);
    out.set(part, at);
    at += part.byteLength;
  }
  if (at !== h.plainSize) {
    // The header's length and the chunks disagree, which means the file has
    // been cut even though every surviving chunk authenticated.
    throw new Error(`chunked container is short: expected ${h.plainSize} bytes, got ${at}`);
  }
  return out;
}

/**
 * Decrypt only the bytes in `[start, end)`.
 *
 * This is the reason the container exists: a seek in a two-hour clip decrypts
 * the chunks it lands on, not the file. `end` is clamped to the payload, and a
 * range entirely past the end is empty rather than an error — that is how a
 * range request behaves.
 */
export async function readChunkedRange(
  container: Uint8Array,
  key: CryptoKey,
  start: number,
  end: number,
): Promise<Uint8Array> {
  const h = parseChunkedHeader(container);
  if (!h) throw new Error('not a chunked container');

  const from = Math.max(0, Math.min(start, h.plainSize));
  const to = Math.max(from, Math.min(end, h.plainSize));
  if (to === from) return new Uint8Array(0);

  const firstChunk = Math.floor(from / h.chunkSize);
  const lastChunk = Math.floor((to - 1) / h.chunkSize);

  const out = new Uint8Array(to - from);
  let written = 0;
  for (let i = firstChunk; i <= lastChunk; i++) {
    const chunk = await openChunk(container, h, key, i);
    const chunkStart = i * h.chunkSize;
    const sliceFrom = Math.max(0, from - chunkStart);
    const sliceTo = Math.min(chunk.byteLength, to - chunkStart);
    out.set(chunk.subarray(sliceFrom, sliceTo), written);
    written += sliceTo - sliceFrom;
  }
  return out;
}
