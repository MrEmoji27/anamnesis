// @vitest-environment jsdom
/**
 * The shell owns everything that is not layout. Its job is to be impossible to
 * get stuck in.
 */
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ReaderShell } from './ReaderShell';
import type { Entry } from '../types';

vi.mock('../services/mediaStorage', () => ({
  mediaStorage: { getForEntry: vi.fn(async () => []) },
}));

// The shell portals into document.body, which testing-library also queries, so
// a leftover reader from the previous test looks like a duplicate element.
// This project does not enable auto-cleanup.
afterEach(cleanup);

const entry = (date: string): Entry => ({
  id: `e-${date}`, date, title: '', content: `<p>body ${date}</p>`, tags: [],
  bookmarked: false, createdAt: date, updatedAt: date, documentFormat: 'html',
});
const diary = [entry('2026-08-28'), entry('2026-08-29'), entry('2026-08-30')];

const open = (over: Record<string, unknown> = {}) => {
  const onClose = vi.fn();
  const view = render(
    <ReaderShell
      entries={diary}
      todayKey="2026-08-30"
      openDate="2026-08-29"
      modeId="page"
      includeToday={false}
      onClose={onClose}
      {...over}
    />,
  );
  return { ...view, onClose };
};

describe('ReaderShell', () => {
  it('renders outside the app shell', () => {
    // #root is faded by CSS for overlays; a reader inside it would fade too,
    // which is why Screensaver portals to body as well.
    const { container } = open();
    expect(container.querySelector('.reader')).toBeNull();
    expect(document.body.querySelector('.reader')).toBeTruthy();
  });

  it('opens on the date it was given', () => {
    open();
    expect(screen.getByText(/29 August 2026|August 29, 2026/)).toBeTruthy();
  });

  it('opens on the newest readable entry when the date is not readable', () => {
    // Today is excluded, so opening on today lands on the newest past entry.
    open({ openDate: '2026-08-30' });
    expect(screen.getByText('1 of 2')).toBeTruthy();
  });

  it('leaves on Escape', () => {
    const { onClose } = open();
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onClose).toHaveBeenCalled();
  });

  it('leaves on the close button', () => {
    const { onClose } = open();
    fireEvent.click(screen.getByLabelText('Close reader'));
    expect(onClose).toHaveBeenCalled();
  });

  it('gives focus back to whatever opened it', () => {
    const opener = document.createElement('button');
    document.body.appendChild(opener);
    opener.focus();
    const { unmount } = open();
    unmount();
    expect(document.activeElement).toBe(opener);
    opener.remove();
  });

  it('steps between entries with the arrow keys', () => {
    open({ openDate: '2026-08-28' });
    expect(screen.getByText('2 of 2')).toBeTruthy();
    fireEvent.keyDown(window, { key: 'ArrowLeft' });
    expect(screen.getByText('1 of 2')).toBeTruthy();
  });

  it('stops at the ends rather than wrapping', () => {
    open({ openDate: '2026-08-29' });
    fireEvent.keyDown(window, { key: 'ArrowLeft' });
    fireEvent.keyDown(window, { key: 'ArrowLeft' });
    // Already the newest readable entry, so it stays put.
    expect(screen.getByText('1 of 2')).toBeTruthy();
  });

  it('jumps to the ends with Home and End', () => {
    open({ openDate: '2026-08-29' });
    fireEvent.keyDown(window, { key: 'End' });
    expect(screen.getByText('2 of 2')).toBeTruthy();
    fireEvent.keyDown(window, { key: 'Home' });
    expect(screen.getByText('1 of 2')).toBeTruthy();
  });

  it('says so plainly when there is nothing to read', () => {
    open({ entries: [] });
    expect(screen.getByText(/nothing to read yet/i)).toBeTruthy();
  });

  it('still leaves on Escape with an empty diary', () => {
    // The empty state is exactly where a trapped user would be most stuck.
    const { onClose } = open({ entries: [] });
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onClose).toHaveBeenCalled();
  });
});

describe('the app behind the reader', () => {
  it('is hidden while reading and restored on the way out', () => {
    // Without this the reader covered nothing: it is a transparent fixed layer,
    // so the editor toolbar and voice panel showed through around the page and
    // the close button read as a stray icon floating over the editor.
    const { unmount } = open();
    expect(document.documentElement.dataset.reading).toBe('on');
    unmount();
    expect(document.documentElement.dataset.reading).toBeUndefined();
  });

  it('clears the flag even when there is nothing to read', () => {
    const { unmount } = open({ entries: [] });
    expect(document.documentElement.dataset.reading).toBe('on');
    unmount();
    expect(document.documentElement.dataset.reading).toBeUndefined();
  });
});
