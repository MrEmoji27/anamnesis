// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SpreadMode } from './SpreadMode';
import type { Entry } from '../../types';

vi.mock('../../services/mediaStorage', () => ({
  mediaStorage: { getForEntry: vi.fn(async () => []) },
}));

afterEach(cleanup);

const entry = (date: string, content: string): Entry => ({
  id: `e-${date}`, date, title: '', content, tags: [],
  bookmarked: false, createdAt: date, updatedAt: date, documentFormat: 'html',
} as Entry);
const diary = [entry('2026-08-30', '<p>one</p><p>two</p>'), entry('2026-08-29', '<p>older</p>')];

describe('SpreadMode', () => {
  it('renders two page surfaces', async () => {
    const { container } = render(<SpreadMode entries={diary} index={0} onIndexChange={() => {}} />);
    await waitFor(() => expect(container.querySelectorAll('.reader-spread__page').length).toBe(2));
  });

  it('falls back to the whole entry when nothing can be measured', async () => {
    // jsdom reports every height as 0, which is also what a browser does before
    // layout. The entry must still be readable rather than blank.
    render(<SpreadMode entries={diary} index={0} onIndexChange={() => {}} />);
    await waitFor(() => expect(screen.getAllByText('one').length).toBeGreaterThan(0));
  });

  it('shows where you are', async () => {
    render(<SpreadMode entries={diary} index={0} onIndexChange={() => {}} />);
    await waitFor(() => expect(screen.getByText(/Pages 1 of/)).toBeTruthy());
  });

  it('turns to the next entry from the last spread', async () => {
    const onIndexChange = vi.fn();
    render(<SpreadMode entries={diary} index={0} onIndexChange={onIndexChange} />);
    await waitFor(() => screen.getByLabelText('Next page'));
    screen.getByLabelText('Next page').click();
    expect(onIndexChange).toHaveBeenCalledWith(1);
  });

  it('cannot go back past the first entry', async () => {
    render(<SpreadMode entries={diary} index={0} onIndexChange={() => {}} />);
    await waitFor(() => expect(
      (screen.getByLabelText('Previous page') as HTMLButtonElement).disabled,
    ).toBe(true));
  });
});

describe('arrows turn pages, not entries', () => {
  it('registers a step handler with the shell', () => {
    // 'page' navigation means the arrows belong to the mode. Without this the
    // shell stepped the entry on every press and the book skipped whole
    // entries instead of turning a page.
    const registerStep = vi.fn();
    render(
      <SpreadMode entries={diary} index={0} onIndexChange={() => {}} registerStep={registerStep} />,
    );
    expect(registerStep).toHaveBeenCalledWith(expect.any(Function));
  });

  it('hands the step back at the ends so the shell changes entry', () => {
    // jsdom measures nothing, so there is exactly one page: every step should
    // be declined and fall through to the shell.
    let handler: ((d: number) => boolean) | null = null;
    render(
      <SpreadMode
        entries={diary}
        index={0}
        onIndexChange={() => {}}
        registerStep={fn => { handler = fn; }}
      />,
    );
    expect(handler).toBeTypeOf('function');
    expect(handler!(1)).toBe(false);
    expect(handler!(-1)).toBe(false);
  });

  it('unregisters when it goes away', () => {
    const registerStep = vi.fn();
    const { unmount } = render(
      <SpreadMode entries={diary} index={0} onIndexChange={() => {}} registerStep={registerStep} />,
    );
    unmount();
    // A stale handler would keep swallowing arrows in whichever mode came next.
    expect(registerStep).toHaveBeenLastCalledWith(null);
  });
});
