// @vitest-environment jsdom
import { describe, it, expect } from 'vitest';
import { nextWakeDelay, planNotifications, MAX_WAKE_DELAY_MS } from './reminderService';
import type { Todo } from '../types';

const NOW = new Date('2026-06-13T12:00:00Z');

function todo(patch: Partial<Todo> = {}): Todo {
  return {
    id: crypto.randomUUID(),
    diaryId: 'd1',
    text: 'water the plants',
    completed: false,
    priority: 'low',
    kind: 'task',
    category: null,
    dueAt: null,
    progress: null,
    reminderAt: null,
    reminderNotified: false,
    createdAt: NOW.toISOString(),
    completedAt: null,
    ...patch,
  };
}

describe('nextWakeDelay', () => {
  it('returns null when nothing is scheduled (no timer at all)', () => {
    expect(nextWakeDelay(null, NOW)).toBeNull();
    expect(nextWakeDelay('garbage', NOW)).toBeNull();
  });

  it('targets the exact reminder time', () => {
    expect(nextWakeDelay('2026-06-13T12:05:00Z', NOW)).toBe(5 * 60_000);
  });

  it('clamps overdue reminders to 0 (fire immediately)', () => {
    expect(nextWakeDelay('2026-06-13T11:00:00Z', NOW)).toBe(0);
  });

  it('caps far-future wakes so sleep/clock drift self-heals', () => {
    expect(nextWakeDelay('2026-08-01T00:00:00Z', NOW)).toBe(MAX_WAKE_DELAY_MS);
  });
});

describe('planNotifications', () => {
  const unlockedAll = () => true;
  const lockedAll = () => false;

  it('focused window → in-app toasts with full text', () => {
    const due = [todo(), todo()];
    const plan = planNotifications(due, true, unlockedAll, false);
    expect(plan).toEqual({ kind: 'toast', todos: due });
  });

  it('blurred catch-up batch → one summary without task text', () => {
    const due = [todo({ text: 'secret a' }), todo({ text: 'secret b' }), todo({ text: 'secret c' })];
    const plan = planNotifications(due, false, unlockedAll, true);
    expect(plan.kind).toBe('native');
    if (plan.kind === 'native') {
      expect(plan.items).toHaveLength(1);
      expect(plan.items[0].body).toBe('3 reminders while you were away');
      expect(plan.items[0].body).not.toContain('secret');
    }
  });

  it('blurred single catch-up → normal per-task notification', () => {
    const plan = planNotifications([todo({ text: 'just one' })], false, unlockedAll, true);
    if (plan.kind === 'native') {
      expect(plan.items).toEqual([{ title: 'Planner Reminder', body: 'just one' }]);
    } else {
      expect.fail('expected native plan');
    }
  });

  it('locked diary → body never contains the task text', () => {
    const plan = planNotifications([todo({ text: 'my therapy appointment' })], false, lockedAll, false);
    if (plan.kind === 'native') {
      expect(plan.items[0].body).toBe('A planner task is due');
    } else {
      expect.fail('expected native plan');
    }
  });
});

describe('the channels a reminder is allowed to use', () => {
  const todo = (id: string): Todo => ({
    id, diaryId: 'd1', text: `task ${id}`, completed: false, priority: 'medium',
    kind: 'task', category: null, dueAt: null, progress: null,
    reminderAt: '2026-09-01T09:00:00.000Z', reminderNotified: false,
    createdAt: '2026-09-01T08:00:00.000Z', completedAt: null,
  });
  const unlockedAll = () => true;

  it('stays silent when toasts are off and the window is focused', () => {
    // Not "fall back to a Windows notification": the app is on screen. Being
    // ambushed by the OS for a reminder you asked not to see in-app is worse
    // than the thing you turned off.
    const plan = planNotifications([todo('a')], true, unlockedAll, false, { toasts: false, native: true });
    expect(plan.kind).toBe('silent');
  });

  it('stays silent when native is off and the window is not focused', () => {
    const plan = planNotifications([todo('a')], false, unlockedAll, false, { toasts: true, native: false });
    expect(plan.kind).toBe('silent');
  });

  it('still carries the todos when silent, so they can be logged', () => {
    const plan = planNotifications([todo('a'), todo('b')], true, unlockedAll, false, { toasts: false, native: false });
    expect(plan.kind === 'silent' && plan.todos).toHaveLength(2);
  });

  it('behaves exactly as before when nothing is turned off', () => {
    expect(planNotifications([todo('a')], true, unlockedAll, false).kind).toBe('toast');
    expect(planNotifications([todo('a')], false, unlockedAll, false).kind).toBe('native');
  });
});
