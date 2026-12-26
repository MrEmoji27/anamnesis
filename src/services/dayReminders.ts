// ─────────────────────────────────────────────────────────────────────────────
// v0.9.0 - reminders for a day.
//
// Until now a reminder could only hang off a planner task, set as "N minutes
// from now". There was no way to say "on the 20th, call the bank", and no
// place that showed what was coming. A day reminder is that: some words, a
// day, and optionally a time.
//
// It is stored as a todo of kind 'reminder' (dueAt = its day, reminderAt =
// when it fires), so the scheduler, the toasts, the notification log, backups
// and the locked-diary privacy rule all apply to it with nothing new on disk.
// Everything in the first half of this file is pure.
// ─────────────────────────────────────────────────────────────────────────────
import type { Todo } from '../types';
import { toDateKey } from '../utils/date';
import { todoService } from './todoService';

export const MAX_REMINDER_TEXT = 200;

const TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;

/** When a reminder for `date` fires: at `time` (HH:MM) or as that day begins, local time. */
export function reminderFireAt(date: string, time: string | null): string {
  const [y, m, d] = date.split('-').map(Number);
  const t = time ? TIME_RE.exec(time) : null;
  return new Date(y, m - 1, d, t ? Number(t[1]) : 0, t ? Number(t[2]) : 0, 0, 0).toISOString();
}

/** Anything the Reminders list should show: a day reminder, or a task or goal with one set. */
export function hasReminder(t: Todo): boolean {
  return t.kind === 'reminder' || !!t.reminderAt;
}

/** The day a reminder belongs to (YYYY-MM-DD, local), or null. */
export function reminderDay(t: Todo): string | null {
  if (t.kind === 'reminder' && t.dueAt) return t.dueAt.slice(0, 10);
  return t.reminderAt ? toDateKey(new Date(t.reminderAt)) : null;
}

/** HH:MM, or null for a day reminder with no time: it is for the whole day. */
export function reminderTime(t: Todo): string | null {
  if (!t.reminderAt) return null;
  const at = new Date(t.reminderAt);
  if (isNaN(at.getTime())) return null;
  if (t.kind === 'reminder' && at.getHours() === 0 && at.getMinutes() === 0) return null;
  return `${String(at.getHours()).padStart(2, '0')}:${String(at.getMinutes()).padStart(2, '0')}`;
}

const byWhen = (a: Todo, b: Todo) =>
  (a.reminderAt ?? '') < (b.reminderAt ?? '') ? -1 : (a.reminderAt ?? '') > (b.reminderAt ?? '') ? 1 : a.createdAt < b.createdAt ? -1 : 1;

/** The day reminders set for `date`, earliest first. Planner tasks are not day reminders. */
export function remindersOn(todos: Todo[], date: string): Todo[] {
  return todos.filter(t => t.kind === 'reminder' && !t.completed && reminderDay(t) === date).sort(byWhen);
}

/** Days that hold at least one pending day reminder (for the calendar). */
export function reminderDates(todos: Todo[]): Set<string> {
  const out = new Set<string>();
  for (const t of todos) {
    if (t.kind !== 'reminder' || t.completed) continue;
    const day = reminderDay(t);
    if (day) out.add(day);
  }
  return out;
}

export type ReminderGroups = { overdue: Todo[]; today: Todo[]; upcoming: Todo[] };

/**
 * Every pending reminder, by when it is for. A task whose reminder already
 * fired is finished business and is left out; a day reminder stays until it
 * is ticked off, because being told once is not the same as having done it.
 */
export function groupReminders(todos: Todo[], today: string): ReminderGroups {
  const out: ReminderGroups = { overdue: [], today: [], upcoming: [] };
  for (const t of todos) {
    if (!hasReminder(t) || t.completed) continue;
    if (t.kind !== 'reminder' && t.reminderNotified) continue;
    const day = reminderDay(t);
    if (!day) continue;
    (day < today ? out.overdue : day === today ? out.today : out.upcoming).push(t);
  }
  out.overdue.sort(byWhen);
  out.today.sort(byWhen);
  out.upcoming.sort(byWhen);
  return out;
}

// ─── Writes ──────────────────────────────────────────────────────────────────

export const dayReminders = {
  /** Null when there are no words to remind anyone of. */
  async add(diaryId: string, text: string, date: string, time: string | null): Promise<Todo | null> {
    const clean = text.replace(/\s+/g, ' ').trim().slice(0, MAX_REMINDER_TEXT);
    if (!clean || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
    const todo = await todoService.add({ diaryId, text: clean, kind: 'reminder', dueAt: date });
    const fireAt = reminderFireAt(date, time);
    // Already past (a reminder added to today with no time): it is on the
    // page in front of the person adding it, so it must not also pop up as a
    // notification the moment they press Enter.
    return todoService.update(todo, { reminderAt: fireAt, reminderNotified: fireAt <= new Date().toISOString() });
  },

  /** Ticked off. A day reminder is done with; a task is completed like any task. */
  async done(todo: Todo): Promise<void> {
    if (todo.kind === 'reminder') await todoService.remove(todo);
    else await todoService.toggleCompleted(todo);
  },

  /** Stop reminding. A day reminder goes; a task stays and only loses its reminder. */
  async remove(todo: Todo): Promise<void> {
    if (todo.kind === 'reminder') await todoService.remove(todo);
    else await todoService.removeReminder(todo);
  },
};
