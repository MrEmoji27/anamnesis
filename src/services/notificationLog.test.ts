// @vitest-environment jsdom
/**
 * The record of what fired. Its whole reason for existing is the catch-up
 * path, which collapses a batch into "4 reminders while you were away" and
 * then cannot tell you which four.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  MAX_LOGGED, notificationLog, onNotificationsChanged, sanitizeLogged,
} from './notificationLog';

const entry = (text: string) => ({ todoId: 't1', diaryId: 'd1', text, at: '2026-09-01T09:00:00.000Z' });

beforeEach(() => localStorage.clear());

describe('adding', () => {
  it('keeps the newest first', () => {
    notificationLog.add([entry('older')]);
    const all = notificationLog.add([entry('newer')]);
    expect(all.map(n => n.text)).toEqual(['newer', 'older']);
  });

  it('starts every entry unseen and delivered', () => {
    const [n] = notificationLog.add([entry('water the plants')]);
    expect(n.seen).toBe(false);
    expect(n.state).toBe('delivered');
    expect(notificationLog.unseenCount()).toBe(1);
  });

  it('gives entries added in the same millisecond different ids', () => {
    // A catch-up batch arrives at once. Two rows sharing an id would make the
    // second impossible to act on.
    const all = notificationLog.add([entry('a'), entry('b'), entry('c')]);
    expect(new Set(all.map(n => n.id)).size).toBe(3);
  });

  it('never grows past the cap', () => {
    for (let i = 0; i < MAX_LOGGED + 20; i++) notificationLog.add([entry(`n${i}`)]);
    const all = notificationLog.load();
    expect(all).toHaveLength(MAX_LOGGED);
    expect(all[0].text).toBe(`n${MAX_LOGGED + 19}`); // the newest survived
  });

  it('does nothing at all for an empty batch', () => {
    notificationLog.add([entry('one')]);
    expect(notificationLog.add([])).toHaveLength(1);
  });
});

describe('acting on one', () => {
  it('records what became of it', () => {
    const [n] = notificationLog.add([entry('call the dentist')]);
    expect(notificationLog.setState(n.id, 'done')[0].state).toBe('done');
    expect(notificationLog.setState(n.id, 'snoozed')[0].state).toBe('snoozed');
  });

  it('leaves the others alone', () => {
    const all = notificationLog.add([entry('a'), entry('b')]);
    const after = notificationLog.setState(all[0].id, 'done');
    expect(after.find(n => n.id === all[1].id)!.state).toBe('delivered');
  });

  it('clears the unseen count once the list has been opened', () => {
    notificationLog.add([entry('a'), entry('b')]);
    expect(notificationLog.unseenCount()).toBe(2);
    notificationLog.markAllSeen();
    expect(notificationLog.unseenCount()).toBe(0);
  });

  it('empties on request', () => {
    notificationLog.add([entry('a')]);
    expect(notificationLog.clear()).toEqual([]);
    expect(notificationLog.load()).toEqual([]);
  });
});

describe('telling anyone who is listening', () => {
  it('fires on add, on state changes and on clear', () => {
    const seen = vi.fn();
    const off = onNotificationsChanged(seen);
    const [n] = notificationLog.add([entry('a')]);
    notificationLog.setState(n.id, 'done');
    notificationLog.markAllSeen();
    notificationLog.clear();
    expect(seen).toHaveBeenCalledTimes(4);
    off();
    notificationLog.add([entry('b')]);
    expect(seen).toHaveBeenCalledTimes(4);
  });
});

describe('hostile storage', () => {
  it.each([
    ['not json', 'nonsense{'],
    ['not an array', '{"a":1}'],
    ['an array of rubbish', '[null,42,"x",{"nope":true}]'],
  ])('boots readable when storage holds %s', (_label, raw) => {
    localStorage.setItem('anamnesis.notifications', raw);
    expect(notificationLog.load()).toEqual([]);
  });

  it('keeps the good rows out of a partly bad list', () => {
    localStorage.setItem('anamnesis.notifications', JSON.stringify([
      null,
      { id: 'n1', text: 'real', todoId: 't', diaryId: 'd', at: 'x', state: 'done', seen: true },
      7,
    ]));
    const all = notificationLog.load();
    expect(all).toHaveLength(1);
    expect(all[0].text).toBe('real');
  });

  it('replaces a state that is not one', () => {
    expect(sanitizeLogged({ id: 'n', text: 't', state: 'exploded' })!.state).toBe('delivered');
  });

  it('caps a text long enough to be an attack rather than a task', () => {
    expect(sanitizeLogged({ id: 'n', text: 'x'.repeat(10_000) })!.text.length).toBe(200);
  });
});
