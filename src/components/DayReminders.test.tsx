// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { DayReminders } from './DayReminders';
import { NotificationCenter } from './NotificationCenter';
import { dayReminders } from '../services/dayReminders';
import { todoService } from '../services/todoService';

afterEach(cleanup);
beforeEach(() => localStorage.clear());

const TODAY = '2026-11-12';
const LATER = '2099-01-05';

describe('DayReminders', () => {
  it('lets a day that has not come yet be given a reminder', async () => {
    render(<DayReminders date={LATER} todayKey={TODAY} diaryId="d1" />);
    expect(screen.getByRole('button', { name: 'Add' })).toHaveProperty('disabled', true);
    fireEvent.change(screen.getByRole('textbox', { name: 'Reminder for this day' }), { target: { value: 'Call the bank' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add' }));
    await waitFor(() => expect(screen.getByText('Call the bank')).toBeTruthy());
    const [saved] = await todoService.list('d1');
    expect(saved).toMatchObject({ kind: 'reminder', text: 'Call the bank', dueAt: LATER, reminderNotified: false });
    // And the box is ready for the next one.
    expect((screen.getByRole('textbox', { name: 'Reminder for this day' }) as HTMLInputElement).value).toBe('');
  });

  it('deletes a reminder from the day it was set for', async () => {
    await dayReminders.add('d1', 'Call the bank', LATER, null);
    render(<DayReminders date={LATER} todayKey={TODAY} diaryId="d1" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Delete reminder: Call the bank' }));
    await waitFor(() => expect(screen.queryByText('Call the bank')).toBeNull());
    expect(await todoService.list('d1')).toEqual([]);
  });

  it('shows what today was asked to remind you of, and lets it be ticked off', async () => {
    await dayReminders.add('d1', 'Water the plants', TODAY, null);
    render(<DayReminders date={TODAY} todayKey={TODAY} diaryId="d1" />);
    expect(await screen.findByRole('region', { name: 'Reminders for today' })).toBeTruthy();
    // Today is for doing, not for adding: the form belongs to days ahead.
    expect(screen.queryByRole('textbox', { name: 'Reminder for this day' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Done: Water the plants' }));
    await waitFor(() => expect(screen.queryByRole('region', { name: 'Reminders for today' })).toBeNull());
  });

  it('says nothing on a today with no reminders, or on a day gone by', async () => {
    await dayReminders.add('d1', 'Old news', '2026-11-01', null);
    const { container, rerender } = render(<DayReminders date={TODAY} todayKey={TODAY} diaryId="d1" />);
    await Promise.resolve();
    expect(container.innerHTML).toBe('');
    rerender(<DayReminders date="2026-11-01" todayKey={TODAY} diaryId="d1" />);
    await Promise.resolve();
    expect(container.innerHTML).toBe('');
  });
});

describe('Reminders dialog', () => {
  it('counts what is waiting, lists it by when, and takes a new reminder for any day', async () => {
    await dayReminders.add('d1', 'Water the plants', TODAY, null);
    await dayReminders.add('d1', 'Old news', '2026-11-01', null);
    const opened: string[] = [];
    render(<NotificationCenter diaryId="d1" todayKey={TODAY} onOpenDate={d => opened.push(d)} />);
    expect(await screen.findByLabelText('2 waiting')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Open reminders' }));
    expect(screen.getByRole('region', { name: 'Missed' }).textContent).toContain('Old news');
    expect(screen.getByRole('region', { name: 'Today' }).textContent).toContain('Water the plants');

    fireEvent.change(screen.getByRole('textbox', { name: 'New reminder' }), { target: { value: 'Renew passport' } });
    fireEvent.change(screen.getByLabelText('Day'), { target: { value: LATER } });
    fireEvent.click(screen.getByRole('button', { name: 'Add' }));
    await waitFor(() => expect(screen.getByRole('region', { name: 'Coming up' }).textContent).toContain('Renew passport'));

    fireEvent.click(screen.getByRole('button', { name: 'Mon 5 January 2099' }));
    expect(opened).toEqual([LATER]);
    expect(screen.queryByRole('dialog', { name: 'Reminders' })).toBeNull();
  });

  it('stops reminding about a planner task without deleting the task', async () => {
    const task = await todoService.add({ diaryId: 'd1', text: 'Send report', kind: 'task' });
    await todoService.setReminder(task, new Date(2099, 0, 5, 10, 0).toISOString());
    render(<NotificationCenter diaryId="d1" todayKey={TODAY} onOpenDate={() => {}} />);
    fireEvent.click(screen.getByRole('button', { name: 'Open reminders' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Stop reminding about: Send report' }));
    await waitFor(() => expect(screen.queryByText('Send report')).toBeNull());
    expect(await todoService.list('d1')).toMatchObject([{ text: 'Send report', reminderAt: null }]);
  });
});
