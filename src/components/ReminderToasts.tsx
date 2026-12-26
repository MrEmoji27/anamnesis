/**
 * v0.8.5 - the in-app half of the reminder system, finally built.
 *
 * reminderService has exported onReminderToasts since 0.7.1, documented as
 * "subscribers render them; snooze/done". Nothing ever subscribed, so a
 * reminder that fired while you were looking at the diary either went to the
 * OS or went nowhere. This is the subscriber.
 *
 * Deliberately not a modal and deliberately not focus-stealing: a reminder
 * arriving mid-sentence must not take the cursor out of the editor.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AlarmClock, Check, X } from 'lucide-react';
import { onReminderToasts } from '../services/reminderService';
import { todoService } from '../services/todoService';
import { notificationLog } from '../services/notificationLog';
import type { Todo } from '../types';

/** How long a toast stays before it withdraws itself. */
export const TOAST_MS = 8000;
/** Snooze step. Long enough to finish a thought, short enough to still matter. */
export const SNOOZE_MINUTES = 10;

type Props = {
  /** Jump to the diary and day a task belongs to. */
  onOpenTodo?: (todo: Todo) => void;
};

export function ReminderToasts({ onOpenTodo }: Props) {
  const [queue, setQueue] = useState<Todo[]>([]);
  const [paused, setPaused] = useState(false);
  const timers = useRef(new Map<string, ReturnType<typeof setTimeout>>());

  const dismiss = useCallback((id: string) => {
    const timer = timers.current.get(id);
    if (timer) { clearTimeout(timer); timers.current.delete(id); }
    setQueue(q => q.filter(t => t.id !== id));
  }, []);

  useEffect(() => onReminderToasts(todos => {
    // Newest on top, and never the same task twice.
    setQueue(q => [...todos.filter(t => !q.some(x => x.id === t.id)), ...q].slice(0, 4));
  }), []);

  // The auto-dismiss clock. It does not run while the stack is hovered or
  // focused: a toast the reader is in the middle of must not vanish.
  useEffect(() => {
    if (paused) {
      timers.current.forEach(clearTimeout);
      timers.current.clear();
      return;
    }
    for (const todo of queue) {
      if (timers.current.has(todo.id)) continue;
      timers.current.set(todo.id, setTimeout(() => dismiss(todo.id), TOAST_MS));
    }
    const live = timers.current;
    return () => { if (paused) live.forEach(clearTimeout); };
  }, [queue, paused, dismiss]);

  useEffect(() => () => { timers.current.forEach(clearTimeout); timers.current.clear(); }, []);

  const markLogged = (todo: Todo, state: 'done' | 'snoozed' | 'dismissed') => {
    const row = notificationLog.load().find(n => n.todoId === todo.id);
    if (row) notificationLog.setState(row.id, state);
  };

  const done = async (todo: Todo) => {
    dismiss(todo.id);
    markLogged(todo, 'done');
    try {
      // reminderNotified: true, deliberately. The todo a toast holds was read
      // before the scheduler wrote that flag, so writing this object back as it
      // came resets it and the same reminder fires again -- seen live as one
      // task delivered twice and a second toast landing on top of the click
      // that answered the first.
      // v0.9.0 - a day reminder is not a task to keep as completed: done means gone.
      if (todo.kind === 'reminder') await todoService.remove(todo);
      else await todoService.toggleCompleted({ ...todo, reminderNotified: true });
    } catch { /* the toast is gone either way */ }
  };

  const snooze = async (todo: Todo) => {
    dismiss(todo.id);
    markLogged(todo, 'snoozed');
    const at = new Date(Date.now() + SNOOZE_MINUTES * 60_000).toISOString();
    try { await todoService.setReminder(todo, at); } catch { /* nothing to undo */ }
  };

  if (queue.length === 0) return null;

  return createPortal(
    <div
      className="toast-stack"
      role="region"
      aria-label="Reminders"
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onFocusCapture={() => setPaused(true)}
      onBlurCapture={e => {
        if (!e.currentTarget.contains(e.relatedTarget as Node)) setPaused(false);
      }}
    >
      {queue.map(todo => (
        <div className="toast" key={todo.id} role="status">
          <AlarmClock size={15} className="toast__icon" aria-hidden="true" />
          <div className="toast__body">
            <p className="toast__text">{todo.text}</p>
            <div className="toast__actions">
              <button type="button" onClick={() => void done(todo)}>
                <Check size={12} /> Done
              </button>
              <button type="button" onClick={() => void snooze(todo)}>
                Snooze {SNOOZE_MINUTES}m
              </button>
              {onOpenTodo && (
                <button type="button" onClick={() => { dismiss(todo.id); onOpenTodo(todo); }}>
                  Open
                </button>
              )}
            </div>
          </div>
          <button
            type="button"
            className="toast__close"
            aria-label={`Dismiss reminder: ${todo.text}`}
            onClick={() => { dismiss(todo.id); markLogged(todo, 'dismissed'); }}
          >
            <X size={13} />
          </button>
        </div>
      ))}
    </div>,
    document.body,
  );
}
