/**
 * v0.8.9 - what the close button does.
 *
 * Pure on purpose. The window half cannot be tested from node, so the branch
 * is a function and only the wiring is left to the runtime checklist.
 */
import { describe, expect, it } from 'vitest';
import { closeBehaviour } from './closeBehaviour';
import { DEFAULTS } from './settingsService';

const s = (closeAction: 'quit' | 'tray', lockOnHide: boolean) =>
  ({ ...DEFAULTS, closeAction, lockOnHide });

describe('closeBehaviour', () => {
  it('quits, which is what the app has always done', () => {
    expect(closeBehaviour(s('quit', true), true)).toBe('quit');
    expect(closeBehaviour(s('quit', false), true)).toBe('quit');
  });

  it('ignores lockOnHide entirely when the app is quitting', () => {
    // Quitting already destroys every in-memory key. Locking first would be
    // ceremony, and reading the flag here would imply it changes something.
    expect(closeBehaviour(s('quit', true), true)).toBe('quit');
  });

  it('hides and locks when asked to do both', () => {
    expect(closeBehaviour(s('tray', true), true)).toBe('hide-and-lock');
  });

  it('hides without locking when the user turned that off', () => {
    expect(closeBehaviour(s('tray', false), true)).toBe('hide');
  });

  it('does not pretend to lock a diary that has no password', () => {
    // There is no key to clear, so 'hide-and-lock' would send App.tsx down the
    // flush-and-lock path for nothing and land the user on a lock screen that
    // has no password to accept.
    expect(closeBehaviour(s('tray', true), false)).toBe('hide');
  });

  it('defaults to quitting, so an untouched install is unchanged', () => {
    expect(DEFAULTS.closeAction).toBe('quit');
    expect(closeBehaviour(DEFAULTS, true)).toBe('quit');
  });
});
