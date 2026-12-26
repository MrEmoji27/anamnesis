// @vitest-environment jsdom
/**
 * v0.8.9 — the "still encrypting" indicator.
 *
 * Two things matter: it takes no space when nothing is happening, and it cannot
 * be left on screen after a pass ends. A badge stuck at "Encrypting… 40%" would
 * tell the user their diary is being written to when it is not.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { act, cleanup, render, screen } from '@testing-library/react';
import { EncryptionBadge } from './EncryptionBadge';
import { resetEncryptionStatus, setEncryptionStatus } from '../services/entryEncryptionState';

beforeEach(() => resetEncryptionStatus());
afterEach(cleanup);

describe('EncryptionBadge', () => {
  it('renders nothing when no pass is running', () => {
    setEncryptionStatus({ counted: true, diaryId: 'd1', hasKey: true, sealed: 5, unsealed: 5 });
    const { container } = render(<EncryptionBadge />);
    expect(container.textContent).toBe('');
  });

  it('renders nothing for a diary with no password', () => {
    setEncryptionStatus({ counted: true, diaryId: 'd1', hasKey: false, sealed: 0, unsealed: 40 });
    const { container } = render(<EncryptionBadge />);
    expect(container.textContent).toBe('');
  });

  it('shows the percentage while a pass runs', () => {
    setEncryptionStatus({ counted: true, diaryId: 'd1', hasKey: true, running: true, sealed: 10, unsealed: 30 });
    render(<EncryptionBadge />);
    expect(screen.getByText(/Encrypting… 25%/)).toBeTruthy();
  });

  it('names the real row counts in its tooltip, not just a percentage', () => {
    setEncryptionStatus({ counted: true, diaryId: 'd1', hasKey: true, running: true, sealed: 10, unsealed: 30 });
    render(<EncryptionBadge />);
    expect(screen.getByTitle(/10 of 40 rows done/)).toBeTruthy();
  });

  it('follows progress without a re-render from above', () => {
    setEncryptionStatus({ counted: true, diaryId: 'd1', hasKey: true, running: true, sealed: 0, unsealed: 40 });
    render(<EncryptionBadge />);
    act(() => { setEncryptionStatus({ sealed: 30, unsealed: 10 }); });
    expect(screen.getByText(/75%/)).toBeTruthy();
  });

  it('disappears the moment the pass stops', () => {
    // The failure this guards: a badge left claiming work that has finished.
    setEncryptionStatus({ counted: true, diaryId: 'd1', hasKey: true, running: true, sealed: 39, unsealed: 1 });
    const { container } = render(<EncryptionBadge />);
    expect(container.textContent).toMatch(/Encrypting/);
    act(() => { setEncryptionStatus({ running: false, sealed: 40, unsealed: 0 }); });
    expect(container.textContent).toBe('');
  });

  it('disappears when a pass is stopped part-way, not only when it completes', () => {
    setEncryptionStatus({ counted: true, diaryId: 'd1', hasKey: true, running: true, sealed: 10, unsealed: 30 });
    const { container } = render(<EncryptionBadge />);
    act(() => { setEncryptionStatus({ running: false }); });
    expect(container.textContent).toBe('');
  });
});
