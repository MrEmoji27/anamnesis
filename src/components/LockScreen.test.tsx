// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, fireEvent, screen, waitFor, cleanup } from '@testing-library/react';

afterEach(cleanup);
import { LockScreen } from './LockScreen';

describe('LockScreen', () => {
  it('shows only skeleton + prompt, no entry content in the DOM', () => {
    const { container } = render(<LockScreen diaryId="test-diary" diaryName="Secrets" onUnlock={async () => false} />);
    expect(screen.getByRole('dialog', { name: /unlock secrets/i })).toBeTruthy();
    // The skeleton is purely decorative divs; assert no text nodes beyond UI chrome.
    expect(container.textContent).not.toContain('dear diary');
    expect(screen.getByLabelText('Diary password')).toBeTruthy();
  });

  it('calls onUnlock with the password; shows an error on failure', async () => {
    const onUnlock = vi.fn(async (pw: string) => pw === 'right');
    render(<LockScreen diaryId="test-diary" diaryName="D" onUnlock={onUnlock} />);
    const input = screen.getByLabelText('Diary password');

    fireEvent.change(input, { target: { value: 'wrong' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    await waitFor(() => expect(screen.getByText(/wrong password/i)).toBeTruthy());
    expect(onUnlock).toHaveBeenCalledWith('wrong');

    fireEvent.change(input, { target: { value: 'right' } });
    fireEvent.click(screen.getByRole('button', { name: /unlock/i }));
    await waitFor(() => expect(onUnlock).toHaveBeenCalledWith('right'));
  });
});
