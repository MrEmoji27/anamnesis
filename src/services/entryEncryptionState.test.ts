/**
 * v0.8.9 — what the app says about a diary's encryption.
 *
 * The wording is the thing under test. This app has spent 0.8.9 removing claims
 * about privacy that were not true; a status line that reads "Encrypted" while
 * half the rows are plain would put one straight back in.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  IDLE,
  describeEncryption,
  getEncryptionStatus,
  phaseOf,
  progressOf,
  resetEncryptionStatus,
  setEncryptionStatus,
  subscribeEncryption,
  type EncryptionStatus,
} from './entryEncryptionState';

afterEach(() => resetEncryptionStatus());

const status = (over: Partial<EncryptionStatus> = {}): EncryptionStatus => ({
  ...IDLE, diaryId: 'd1', hasKey: true, counted: true, ...over,
});

describe('phase', () => {
  it('is unknown before anything has been looked at', () => {
    expect(phaseOf(IDLE)).toBe('unknown');
  });

  it('is plain when the diary has no key', () => {
    expect(phaseOf(status({ hasKey: false, unsealed: 12 }))).toBe('plain');
  });

  it('is partial when there is a key and rows still in the clear', () => {
    expect(phaseOf(status({ sealed: 3, unsealed: 9 }))).toBe('partial');
  });

  it('is running while a pass is working', () => {
    expect(phaseOf(status({ running: true, sealed: 3, unsealed: 9 }))).toBe('running');
  });

  it('is sealed only when nothing is left', () => {
    expect(phaseOf(status({ sealed: 12, unsealed: 0 }))).toBe('sealed');
  });

  it('is incomplete when a pass finished having refused rows', () => {
    expect(phaseOf(status({ sealed: 11, unsealed: 1, skipped: 1, ran: true }))).toBe('incomplete');
  });

  it('does not call an untouched diary incomplete just because skipped is stale', () => {
    // `ran` is what separates "a pass refused these" from a leftover count.
    expect(phaseOf(status({ sealed: 0, unsealed: 5, skipped: 2, ran: false }))).toBe('partial');
  });
});

describe('a count that did not happen', () => {
  /*
   * The trap: a failed count left sealed and unsealed at zero, and zero-left
   * reads as "nothing to seal" -- so a diary whose rows could not be counted at
   * all was described to the user as Encrypted. The browser build, with no
   * SQLite, hit it every single time.
   */
  it('is unknown, not sealed, when the rows were never counted', () => {
    expect(phaseOf(status({ counted: false, sealed: 0, unsealed: 0 }))).toBe('unknown');
  });

  it('says so rather than claiming encryption', () => {
    const s = describeEncryption(status({ counted: false }));
    expect(s).toBe('Checking…');
    expect(s).not.toMatch(/encrypted/i);
  });

  it('still describes a diary with no password, which needs no count', () => {
    // Refusing to say anything here would leave "Checking…" on screen forever
    // for every unencrypted diary in the browser build.
    expect(describeEncryption(status({ hasKey: false, counted: false })))
      .toMatch(/plain text/i);
  });

  it('still shows progress while a pass is running', () => {
    // A running pass publishes its own numbers; it does not wait on a count.
    expect(phaseOf(status({ counted: false, running: true }))).toBe('running');
  });
});

describe('the sentence the user reads', () => {
  it('never says encrypted while rows are still in the clear', () => {
    // The rule this whole module exists for.
    const partial = describeEncryption(status({ sealed: 5, unsealed: 5 }));
    expect(partial).toMatch(/partly encrypted/i);
    expect(partial).toContain('5');
  });

  it('says plainly that a diary with no password is plain text', () => {
    expect(describeEncryption(status({ hasKey: false, unsealed: 40 })))
      .toMatch(/plain text/i);
  });

  it('counts up while a pass runs', () => {
    expect(describeEncryption(status({ running: true, sealed: 30, unsealed: 70 })))
      .toBe('Encrypting — 30 of 100 done');
  });

  it('says nothing is encrypted yet when nothing is', () => {
    const s = describeEncryption(status({ sealed: 0, unsealed: 8 }));
    expect(s).toMatch(/not encrypted yet/i);
    expect(s).not.toMatch(/partly/i);
  });

  it('admits when rows could not be read rather than rounding up to done', () => {
    const s = describeEncryption(status({ sealed: 9, unsealed: 1, skipped: 1, ran: true }));
    expect(s).toMatch(/except 1 row that could not be read/i);
  });

  it('only claims encrypted when everything is', () => {
    expect(describeEncryption(status({ sealed: 12, unsealed: 0 })))
      .toMatch(/^Encrypted — /);
  });

  it('gets the singular right, because "1 rows" reads as a bug', () => {
    expect(describeEncryption(status({ sealed: 0, unsealed: 1 }))).toContain('1 row written');
    expect(describeEncryption(status({ sealed: 0, unsealed: 2 }))).toContain('2 rows written');
  });
});

describe('progress', () => {
  it('is a fraction of the whole', () => {
    expect(progressOf(status({ sealed: 1, unsealed: 3 }))).toBe(0.25);
  });

  it('treats an empty diary as finished, not as nothing done', () => {
    // A new diary has no rows. A bar stuck at 0% would say it failed.
    expect(progressOf(status({ sealed: 0, unsealed: 0 }))).toBe(1);
  });
});

describe('the store', () => {
  it('tells subscribers about a change', () => {
    const seen = vi.fn();
    subscribeEncryption(seen);
    setEncryptionStatus({ diaryId: 'd1', running: true });
    expect(seen).toHaveBeenCalledWith(expect.objectContaining({ diaryId: 'd1', running: true }));
  });

  it('merges rather than replacing, so a progress tick keeps the diary id', () => {
    setEncryptionStatus({ diaryId: 'd1', hasKey: true });
    setEncryptionStatus({ sealed: 4 });
    expect(getEncryptionStatus()).toMatchObject({ diaryId: 'd1', hasKey: true, sealed: 4 });
  });

  it('stops telling an unsubscribed listener', () => {
    const seen = vi.fn();
    subscribeEncryption(seen)();
    setEncryptionStatus({ sealed: 1 });
    expect(seen).not.toHaveBeenCalled();
  });

  it('keeps going when one listener throws', () => {
    // The indicator and the settings readout both subscribe. A crash in one
    // must not freeze the other's numbers mid-pass.
    const boom = vi.fn(() => { throw new Error('render failed'); });
    const other = vi.fn();
    subscribeEncryption(boom);
    subscribeEncryption(other);
    expect(() => setEncryptionStatus({ sealed: 2 })).not.toThrow();
    expect(other).toHaveBeenCalled();
  });
});
