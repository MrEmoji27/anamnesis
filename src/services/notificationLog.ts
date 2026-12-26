/**
 * v0.8.5 - what happened while you were not looking.
 *
 * Reminders used to be delivered and then gone. The focused path had no UI at
 * all (see the 0.8.5 notifications plan), and the catch-up path collapses a
 * batch into one line - "4 reminders while you were away" - after which those
 * four are unrecoverable.
 *
 * This is the record. Small, capped, and local: a reminder's text, when it
 * fired, and what became of it.
 */

export type NotificationState = 'delivered' | 'done' | 'snoozed' | 'dismissed';

export type LoggedNotification = {
  id: string;
  /** The todo this came from, so acting on it can find the task again. */
  todoId: string;
  diaryId: string;
  text: string;
  at: string;
  state: NotificationState;
  /** Unread until the list has been opened. Drives the count on the bell. */
  seen: boolean;
};

const KEY = 'anamnesis.notifications';

/**
 * The most we keep.
 *
 * A diary that reminds you twice a day fills fifty in under a month, which is
 * the horizon where "did I miss something?" stops being a real question.
 */
export const MAX_LOGGED = 50;
const MAX_TEXT = 200;

const STATES: NotificationState[] = ['delivered', 'done', 'snoozed', 'dismissed'];

/** One entry, or null. Anything that cannot be rendered is dropped, not fixed. */
export function sanitizeLogged(raw: unknown): LoggedNotification | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const n = raw as Record<string, unknown>;
  if (typeof n.id !== 'string' || !n.id) return null;
  if (typeof n.text !== 'string') return null;
  return {
    id: n.id.slice(0, 100),
    todoId: typeof n.todoId === 'string' ? n.todoId.slice(0, 100) : '',
    diaryId: typeof n.diaryId === 'string' ? n.diaryId.slice(0, 100) : '',
    text: n.text.slice(0, MAX_TEXT),
    at: typeof n.at === 'string' ? n.at.slice(0, 40) : new Date().toISOString(),
    state: STATES.includes(n.state as NotificationState) ? n.state as NotificationState : 'delivered',
    seen: n.seen === true,
  };
}

const listeners = new Set<() => void>();

/** Subscribe to changes. The bell's count is read through this. */
export function onNotificationsChanged(handler: () => void): () => void {
  listeners.add(handler);
  return () => listeners.delete(handler);
}

const emit = () => listeners.forEach(h => h());

export const notificationLog = {
  load(): LoggedNotification[] {
    try {
      const raw = localStorage.getItem(KEY);
      if (!raw) return [];
      const parsed: unknown = JSON.parse(raw);
      if (!Array.isArray(parsed)) return [];
      // One bad row loses one line, never the list and never the boot.
      return parsed.map(sanitizeLogged).filter((n): n is LoggedNotification => n !== null);
    } catch {
      return [];
    }
  },

  save(items: LoggedNotification[]): void {
    try {
      localStorage.setItem(KEY, JSON.stringify(items.slice(0, MAX_LOGGED)));
    } catch {
      // Full or blocked storage loses the record, never the reminder itself.
    }
  },

  /** Newest first, capped. Returns the list as it now stands. */
  add(entries: Omit<LoggedNotification, 'id' | 'seen' | 'state'>[]): LoggedNotification[] {
    if (!entries.length) return notificationLog.load();
    const stamped = entries.map((e, i): LoggedNotification => ({
      ...e,
      id: `n-${Date.now().toString(36)}${i}${Math.random().toString(36).slice(2, 6)}`,
      state: 'delivered',
      seen: false,
    }));
    const next = [...stamped, ...notificationLog.load()].slice(0, MAX_LOGGED);
    notificationLog.save(next);
    emit();
    return next;
  },

  setState(id: string, state: NotificationState): LoggedNotification[] {
    const next = notificationLog.load().map(n => (n.id === id ? { ...n, state } : n));
    notificationLog.save(next);
    emit();
    return next;
  },

  markAllSeen(): LoggedNotification[] {
    const next = notificationLog.load().map(n => (n.seen ? n : { ...n, seen: true }));
    notificationLog.save(next);
    emit();
    return next;
  },

  clear(): LoggedNotification[] {
    notificationLog.save([]);
    emit();
    return [];
  },

  unseenCount(): number {
    return notificationLog.load().filter(n => !n.seen).length;
  },
};
