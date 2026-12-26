// @vitest-environment jsdom
/**
 * The subscriber reminderService has been waiting for since 0.7.1.
 *
 * Its contract is small and each part of it has a way of going wrong quietly:
 * a toast that never appears, one that vanishes while being read, or a Done
 * button that closes the card without touching the task.
 */
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Todo } from '../types';

const handlers: ((todos: Todo[]) => void)[] = [];
const toggleCompleted = vi.fn(async (t: Todo) => t);
const setReminder = vi.fn(async (t: Todo, _at: string) => t);

vi.mock('../services/reminderService', () => ({
  onReminderToasts: (h: (todos: Todo[]) => void) => {
    handlers.push(h);
    return () => { const i = handlers.indexOf(h); if (i >= 0) handlers.splice(i, 1); };
  },
}));
vi.mock('../services/todoService', () => ({
  todoService: {
    toggleCompleted: (t: Todo) => toggleCompleted(t),
    setReminder: (t: Todo, at: string) => setReminder(t, at),
  },
}));

import { ReminderToasts, TOAST_MS } from './ReminderToasts';
import { notificationLog } from '../services/notificationLog';

const todo = (id: string, text: string): Todo => ({
  id, diaryId: 'd1', text, completed: false, priority: 'medium', kind: 'task',
  category: null, dueAt: null, progress: null, reminderAt: '2026-09-01T09:00:00.000Z',
  reminderNotified: true, createdAt: '2026-09-01T08:00:00.000Z', completedAt: null,
});

const fire = (todos: Todo[]) => act(() => { handlers.forEach(h => h(todos)); });

beforeEach(() => {
  handlers.length = 0;
  toggleCompleted.mockClear();
  setReminder.mockClear();
  localStorage.clear();
  vi.useFakeTimers({ shouldAdvanceTime: true });
});
afterEach(() => { cleanup(); vi.useRealTimers(); });

describe('showing up at all', () => {
  it('renders nothing until a reminder fires', () => {
    const { container } = render(<ReminderToasts />);
    expect(container.querySelector('.toast')).toBeNull();
    expect(document.querySelector('.toast-stack')).toBeNull();
  });

  it('shows one card per due task', () => {
    render(<ReminderToasts />);
    fire([todo('a', 'Water the plants'), todo('b', 'Call the dentist')]);
    expect(screen.getByText('Water the plants')).toBeTruthy();
    expect(screen.getByText('Call the dentist')).toBeTruthy();
  });

  it('never shows the same task twice', () => {
    // The scheduler re-checks on focus; a task already on screen must not
    // stack up behind itself.
    render(<ReminderToasts />);
    fire([todo('a', 'Water the plants')]);
    fire([todo('a', 'Water the plants')]);
    expect(screen.getAllByText('Water the plants')).toHaveLength(1);
  });

  it('unsubscribes when it goes away', () => {
    const { unmount } = render(<ReminderToasts />);
    expect(handlers).toHaveLength(1);
    unmount();
    expect(handlers).toHaveLength(0);
  });
});

describe('the actions the 0.7.1 comment promised', () => {
  it('completes the task and closes the card', async () => {
    render(<ReminderToasts />);
    const t = todo('a', 'Water the plants');
    fire([t]);
    fireEvent.click(screen.getByText('Done'));
    await waitFor(() => expect(toggleCompleted).toHaveBeenCalledWith(t));
    expect(screen.queryByText('Water the plants')).toBeNull();
  });

  it('pushes the reminder out rather than losing it', async () => {
    render(<ReminderToasts />);
    fire([todo('a', 'Water the plants')]);
    fireEvent.click(screen.getByText(/Snooze/));
    await waitFor(() => expect(setReminder).toHaveBeenCalled());
    const at = new Date(setReminder.mock.calls[0][1]).getTime();
    expect(at).toBeGreaterThan(Date.now());
  });

  it('records what became of it, so the history is not all "delivered"', async () => {
    notificationLog.add([{ todoId: 'a', diaryId: 'd1', text: 'Water the plants', at: new Date().toISOString() }]);
    render(<ReminderToasts />);
    fire([todo('a', 'Water the plants')]);
    fireEvent.click(screen.getByText('Done'));
    await waitFor(() => expect(notificationLog.load()[0].state).toBe('done'));
  });

  it('does not re-arm the reminder it just answered', async () => {
    // The todo handed to a toast was read before markNotified wrote
    // reminderNotified: true, so writing that object straight back resets the
    // flag and the scheduler fires the same reminder again. Seen live: one task
    // delivered twice, and a second toast appearing on top of the Done click.
    render(<ReminderToasts />);
    fire([{ ...todo('a', 'Water the plants'), reminderNotified: false }]);
    fireEvent.click(screen.getByText('Done'));
    await waitFor(() => expect(toggleCompleted).toHaveBeenCalled());
    expect(toggleCompleted.mock.calls[0][0].reminderNotified).toBe(true);
  });

  it('leaves a snoozed reminder armed, which is the whole point of snoozing', async () => {
    render(<ReminderToasts />);
    fire([{ ...todo('a', 'Water the plants'), reminderNotified: false }]);
    fireEvent.click(screen.getByText(/Snooze/));
    await waitFor(() => expect(setReminder).toHaveBeenCalled());
    // setReminder itself clears the flag; the toast must not fight it.
    expect(setReminder.mock.calls[0][0].id).toBe('a');
  });

  it('dismissing closes it without touching the task', () => {
    render(<ReminderToasts />);
    fire([todo('a', 'Water the plants')]);
    fireEvent.click(screen.getByLabelText('Dismiss reminder: Water the plants'));
    expect(screen.queryByText('Water the plants')).toBeNull();
    expect(toggleCompleted).not.toHaveBeenCalled();
  });
});

describe('withdrawing on its own', () => {
  it('goes away after its time is up', () => {
    render(<ReminderToasts />);
    fire([todo('a', 'Water the plants')]);
    act(() => { vi.advanceTimersByTime(TOAST_MS + 50); });
    expect(screen.queryByText('Water the plants')).toBeNull();
  });

  it('stays while the pointer is on it', () => {
    // A card that vanishes mid-read is worse than one that never appeared.
    render(<ReminderToasts />);
    fire([todo('a', 'Water the plants')]);
    fireEvent.mouseEnter(document.querySelector('.toast-stack')!);
    act(() => { vi.advanceTimersByTime(TOAST_MS * 3); });
    expect(screen.getByText('Water the plants')).toBeTruthy();
  });

  it('starts counting again once the pointer leaves', () => {
    render(<ReminderToasts />);
    fire([todo('a', 'Water the plants')]);
    const stack = document.querySelector('.toast-stack')!;
    fireEvent.mouseEnter(stack);
    act(() => { vi.advanceTimersByTime(TOAST_MS * 2); });
    fireEvent.mouseLeave(stack);
    act(() => { vi.advanceTimersByTime(TOAST_MS + 50); });
    expect(screen.queryByText('Water the plants')).toBeNull();
  });

  it('stays while something inside it has focus', () => {
    render(<ReminderToasts />);
    fire([todo('a', 'Water the plants')]);
    fireEvent.focus(screen.getByText('Done'), { bubbles: true });
    fireEvent.focusIn(document.querySelector('.toast-stack')!);
    act(() => { vi.advanceTimersByTime(TOAST_MS * 3); });
    expect(screen.getByText('Water the plants')).toBeTruthy();
  });
});
