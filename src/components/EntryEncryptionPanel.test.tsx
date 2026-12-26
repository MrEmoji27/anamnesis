// @vitest-environment jsdom
/**
 * v0.8.9 — Settings → Security → Entry encryption.
 *
 * What is worth testing here is not that a panel renders. It is that the panel
 * cannot be made to claim a diary is encrypted while part of it is not, and
 * that the button which starts minutes of disk writes is only offered when
 * there is something to write.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';

const started = vi.fn();
const cancelled = vi.fn();

vi.mock('../services/diaryService', () => ({
  diaryService: { getActive: () => ({ id: 'd1', name: 'Journal' }) },
}));

vi.mock('../services/entryEncryptionService', () => ({
  refreshEncryptionStatus: async () => {},
  startEncryptPass: (...a: unknown[]) => { started(...a); return Promise.resolve(null); },
  cancelEncryptPass: () => cancelled(),
}));

import { EntryEncryptionPanel } from './EntryEncryptionPanel';
import { resetEncryptionStatus, setEncryptionStatus } from '../services/entryEncryptionState';

beforeEach(() => {
  started.mockClear();
  cancelled.mockClear();
  resetEncryptionStatus();
});
afterEach(cleanup);

describe('EntryEncryptionPanel', () => {
  it('says a diary with no password is plain text, without hedging', () => {
    setEncryptionStatus({ counted: true, diaryId: 'd1', hasKey: false, sealed: 0, unsealed: 40 });
    render(<EntryEncryptionPanel />);
    expect(screen.getByText(/stored as plain text/i)).toBeTruthy();
    expect(screen.getByText(/Set a password on this diary to seal them/i)).toBeTruthy();
  });

  it('offers no pass when there is no key, however many rows are plain', () => {
    // Sealing needs a key. A button that could only fail is worse than none.
    setEncryptionStatus({ counted: true, diaryId: 'd1', hasKey: false, sealed: 0, unsealed: 40 });
    render(<EntryEncryptionPanel />);
    expect(screen.queryByRole('button', { name: /encrypt now/i })).toBe(null);
  });

  it('offers the pass when there is a key and rows left', () => {
    setEncryptionStatus({ counted: true, diaryId: 'd1', hasKey: true, sealed: 2, unsealed: 38 });
    render(<EntryEncryptionPanel />);
    fireEvent.click(screen.getByRole('button', { name: /encrypt now/i }));
    expect(started).toHaveBeenCalledWith('d1');
  });

  it('never claims encrypted while rows are still in the clear', () => {
    // The rule the whole feature turns on. A status line reading "Encrypted" at
    // 40% would be a lie about the user's own privacy.
    setEncryptionStatus({ counted: true, diaryId: 'd1', hasKey: true, sealed: 20, unsealed: 20 });
    render(<EntryEncryptionPanel />);
    expect(screen.getByText(/partly encrypted/i)).toBeTruthy();
    expect(screen.queryByText(/^Encrypted — /)).toBe(null);
  });

  it('claims encrypted only when nothing is left', () => {
    setEncryptionStatus({ counted: true, diaryId: 'd1', hasKey: true, sealed: 40, unsealed: 0 });
    render(<EntryEncryptionPanel />);
    expect(screen.getByText(/Encrypted — entries, tags and transcripts are sealed/i)).toBeTruthy();
    expect(screen.queryByRole('button', { name: /encrypt now/i })).toBe(null);
  });

  it('shows a progress bar carrying the real number while running', () => {
    setEncryptionStatus({ counted: true, diaryId: 'd1', hasKey: true, running: true, sealed: 10, unsealed: 30 });
    render(<EntryEncryptionPanel />);
    const bar = screen.getByRole('progressbar');
    expect(bar.getAttribute('aria-valuenow')).toBe('25');
  });

  it('swaps the start button for a stop while running', () => {
    setEncryptionStatus({ counted: true, diaryId: 'd1', hasKey: true, running: true, sealed: 10, unsealed: 30 });
    render(<EntryEncryptionPanel />);
    expect(screen.queryByRole('button', { name: /encrypt now/i })).toBe(null);
    fireEvent.click(screen.getByRole('button', { name: /stop/i }));
    expect(cancelled).toHaveBeenCalled();
  });

  it('follows the store without being re-rendered by its parent', () => {
    // The pass publishes progress from a service, not through props.
    setEncryptionStatus({ counted: true, diaryId: 'd1', hasKey: true, running: true, sealed: 0, unsealed: 40 });
    render(<EntryEncryptionPanel />);
    expect(screen.getByRole('progressbar').getAttribute('aria-valuenow')).toBe('0');
    act(() => { setEncryptionStatus({ sealed: 20, unsealed: 20 }); });
    expect(screen.getByRole('progressbar').getAttribute('aria-valuenow')).toBe('50');
  });

  it('explains a refused row instead of rounding it away', () => {
    setEncryptionStatus({ counted: true, diaryId: 'd1', hasKey: true, sealed: 39, unsealed: 1, skipped: 1, ran: true });
    render(<EntryEncryptionPanel />);
    // Both the status line and the explanation say it; neither is redundant.
    expect(screen.getAllByText(/could not be read/i).length).toBe(2);
    expect(screen.getByText(/unreadable into empty/i)).toBeTruthy();
  });
});
