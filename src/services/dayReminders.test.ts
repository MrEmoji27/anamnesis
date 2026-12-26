// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import type { Todo } from '../types';
import { dayReminders, groupReminders, reminderDates, reminderDay, reminderFireAt, reminderTime, remindersOn } from './dayReminders';
import { todoService } from './todoService';

const todo = (over: Partial<Todo>): Todo => ({
  id: over.id ?? crypto.randomUUID(),
  diaryId: 'd1',
  text: 'words',
  completed: false,
  priority: 'low',
  kind: 'reminder',
  category: null,
  dueAt: null,
  progress: null,
  reminderAt: null,
  reminderNotified: false,
  createdAt: '2026-01-01T00:00:00.000Z',
  completedAt: null,
  ...over,
});
const at = (date: string, time: string | null = null) => reminderFireAt(date, time);

describe('reminderFireAt', () => {
  it('fires as the day begins, or at the time given, in local time', () => {
    expect(new Date(at('2026-11-20')).getHours()).toBe(0);
    expect(new Date(at('2026-11-20')).getDate()).toBe(20);
    const timed = new Date(at('2026-11-20', '09:30'));
    expect([timed.getHours(), timed.getMinutes()]).toEqual([9, 30]);
  });

  it('treats a time that is not one as no time', () => {
    expect(at('2026-11-20', '25:99')).toBe(at('2026-11-20'));
  });
});

describe('reading a reminder', () => {
  it('has no time when it is for the whole day', () => {
    expect(reminderTime(todo({ dueAt: '2026-11-20', reminderAt: at('2026-11-20') }))).toBeNull();
    expect(reminderTime(todo({ dueAt: '2026-11-20', reminderAt: at('2026-11-20', '18:05') }))).toBe('18:05');
  });

  it('takes a task reminder day from when it fires', () => {
    expect(reminderDay(todo({ kind: 'task', reminderAt: at('2026-11-21', '08:00') }))).toBe('2026-11-21');
  });
});

describe('lists', () => {
  const todos = [
    todo({ id: 'late', dueAt: '2026-11-20', reminderAt: at('2026-11-20', '18:00') }),
    todo({ id: 'early', dueAt: '2026-11-20', reminderAt: at('2026-11-20') }),
    todo({ id: 'other', dueAt: '2026-11-25', reminderAt: at('2026-11-25') }),
    todo({ id: 'missed', dueAt: '2026-11-01', reminderAt: at('2026-11-01'), reminderNotified: true }),
    todo({ id: 'task', kind: 'task', reminderAt: at('2026-11-20', '12:00') }),
    todo({ id: 'fired-task', kind: 'task', reminderAt: at('2026-11-02', '12:00'), reminderNotified: true }),
    todo({ id: 'plain-task', kind: 'task' }),
  ];

  it('lists the reminders of one day, earliest first, without planner tasks', () => {
    expect(remindersOn(todos, '2026-11-20').map(t => t.id)).toEqual(['early', 'late']);
  });

  it('marks the days that hold a reminder', () => {
    expect([...reminderDates(todos)].sort()).toEqual(['2026-11-01', '2026-11-20', '2026-11-25']);
  });

  it('groups by when, keeping a missed day reminder and dropping a task that already fired', () => {
    const g = groupReminders(todos, '2026-11-20');
    expect(g.overdue.map(t => t.id)).toEqual(['missed']);
    expect(g.today.map(t => t.id)).toEqual(['early', 'task', 'late']);
    expect(g.upcoming.map(t => t.id)).toEqual(['other']);
  });
});

describe('dayReminders', () => {
  beforeEach(() => localStorage.clear());

  it('adds a reminder for a future day that the scheduler will find', async () => {
    const made = await dayReminders.add('d1', '  call   the bank ', '2099-01-05', '09:00');
    expect(made).toMatchObject({ kind: 'reminder', text: 'call the bank', dueAt: '2099-01-05', reminderNotified: false });
    expect(await todoService.getNextReminderAt()).toBe(at('2099-01-05', '09:00'));
  });

  it('does not fire a reminder that is added after its moment has passed', async () => {
    const made = await dayReminders.add('d1', 'water the plants', '2020-01-05', null);
    expect(made?.reminderNotified).toBe(true);
    expect(await todoService.getDueReminders(new Date())).toEqual([]);
  });

  it('refuses empty words and a day that is not one', async () => {
    expect(await dayReminders.add('d1', '   ', '2099-01-05', null)).toBeNull();
    expect(await dayReminders.add('d1', 'call', 'tomorrow', null)).toBeNull();
    expect(await todoService.list('d1')).toEqual([]);
  });

  it('done removes a day reminder but only completes a task', async () => {
    const reminder = (await dayReminders.add('d1', 'call', '2099-01-05', null))!;
    const task = await todoService.setReminder(
      await todoService.add({ diaryId: 'd1', text: 'report', kind: 'task' }),
      at('2099-01-05', '10:00'),
    );
    await dayReminders.done(reminder);
    await dayReminders.done(task);
    const left = await todoService.list('d1');
    expect(left.map(t => [t.text, t.completed])).toEqual([['report', true]]);
  });

  it('remove takes the reminder off a task and leaves the task', async () => {
    const task = await todoService.setReminder(
      await todoService.add({ diaryId: 'd1', text: 'report', kind: 'task' }),
      at('2099-01-05', '10:00'),
    );
    await dayReminders.remove(task);
    const [left] = await todoService.list('d1');
    expect(left).toMatchObject({ text: 'report', reminderAt: null });
  });
});
