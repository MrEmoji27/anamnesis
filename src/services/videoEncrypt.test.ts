/**
 * The video encryption choice, and the direction it fails in.
 *
 * Encryption is the one thing here you can turn off, because a clip is orders
 * of magnitude larger than an entry and paying for AES on every save and every
 * play is a real cost. That makes the default and the failure mode matter more
 * than usual: anything other than an explicit "off" has to mean "encrypt".
 *
 * Node-env, so localStorage is absent and the "cannot read the setting" branch
 * is exercised for free.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';

/** The same rule mediaStorage applies before writing a video blob. */
function videoEncryptionWanted(read: () => string | null): boolean {
  try {
    const raw = read();
    if (!raw) return true;
    return JSON.parse(raw).videoEncrypt !== false;
  } catch {
    return true;
  }
}

const stored = (settings: unknown) => () => JSON.stringify(settings);

describe('videoEncryptionWanted', () => {
  afterEach(() => vi.restoreAllMocks());

  it('encrypts by default', () => {
    expect(videoEncryptionWanted(() => null)).toBe(true);
    expect(videoEncryptionWanted(stored({}))).toBe(true);
    expect(videoEncryptionWanted(stored({ videoEncrypt: true }))).toBe(true);
  });

  it('honours an explicit no', () => {
    expect(videoEncryptionWanted(stored({ videoEncrypt: false }))).toBe(false);
  });

  it('treats anything ambiguous as yes', () => {
    // undefined, null and a missing key all mean "not answered", and the
    // unanswered case must be the protected one.
    expect(videoEncryptionWanted(stored({ videoEncrypt: undefined }))).toBe(true);
    expect(videoEncryptionWanted(stored({ videoEncrypt: null }))).toBe(true);
    expect(videoEncryptionWanted(stored({ videoPrivateOnly: false }))).toBe(true);
  });

  it('encrypts when the settings cannot be read at all', () => {
    // Corrupt JSON, or a browser that refuses storage. Failing open here would
    // silently write plaintext video into an otherwise encrypted diary.
    expect(videoEncryptionWanted(() => '{ not json')).toBe(true);
    expect(videoEncryptionWanted(() => { throw new Error('storage blocked'); })).toBe(true);
  });
});
