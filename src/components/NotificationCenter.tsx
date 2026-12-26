/**
 * v0.9.0 - Reminders, redone.
 *
 * This button used to open a list of reminders that had already fired, and
 * nothing else: no way to see what was coming, no way to add one, and the only
 * way to make a reminder at all was a bell hidden on a planner task, counted
 * in minutes from now. It now opens the whole of it: add a reminder for any
 * day, see what is due today, what is coming, what was missed, and what has
 * already been shown.
 *
 * The scheduler underneath (reminderService) is unchanged.
 */
import { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { Bell, Check, Trash2, X } from 'lucide-react';
import type { Todo } from '../types';
import {
  notificationLog, onNotificationsChanged, type LoggedNotification,
} from '../services/notificationLog';
import { MAX_REMINDER_TEXT, dayReminders, groupReminders, reminderDay, reminderTime } from '../services/dayReminders';
import { ensureNotifyPermission } from '../services/reminderService';
import { useDiaryTodos } from '../hooks/useDiaryTodos';
import { useDialogChrome } from '../hooks/useDialogChrome';
import { formatDayLabel } from '../document/dateQuery';
import { formatRelativeTime } from '../utils/date';

const STATE_LABEL: Record<LoggedNotification['state'], string> = {
  delivered: '',
  done: 'done',
  snoozed: 'snoozed',
  dismissed: 'dismissed',
};

type Props = {
  diaryId: string;
  todayKey: string;
  /** Go to a day's page. */
  onOpenDate: (date: string) => void;
};

export function NotificationCenter({ diaryId, todayKey, onOpenDate }: Props) {
  const [items, setItems] = useState<LoggedNotification[]>([]);
  const [open, setOpen] = useState(false);
  const todos = useDiaryTodos(diaryId);
  const groups = useMemo(() => groupReminders(todos, todayKey), [todos, todayKey]);

  useEffect(() => {
    setItems(notificationLog.load());
    return onNotificationsChanged(() => setItems(notificationLog.load()));
  }, []);

  // Opening the list is what marks it read; a badge that clears on a glance
  // you did not take is a lie.
  useEffect(() => {
    if (open) setItems(notificationLog.markAllSeen());
  }, [open]);

  const unseen = items.filter(n => !n.seen).length;
  // What wants attention: fired and unread, plus what today still holds.
  const badge = unseen + groups.today.length + groups.overdue.length;

  return (
    <section className="notif" aria-label="Reminders">
      <button
        type="button"
        className="today-button notif__trigger"
        aria-haspopup="dialog"
        aria-label="Open reminders"
        onClick={() => setOpen(true)}
      >
        <Bell size={15} />
        Reminders
        {badge > 0 && <span className="notif__badge" aria-label={`${badge} waiting`}>{badge}</span>}
      </button>
      {open && createPortal(
        <RemindersDialog
          diaryId={diaryId}
          todayKey={todayKey}
          groups={groups}
          history={items}
          onClearHistory={() => setItems(notificationLog.clear())}
          onOpenDate={date => { setOpen(false); onOpenDate(date); }}
          onClose={() => setOpen(false)}
        />,
        document.body,
      )}
    </section>
  );
}

type DialogProps = {
  diaryId: string;
  todayKey: string;
  groups: ReturnType<typeof groupReminders>;
  history: LoggedNotification[];
  onClearHistory: () => void;
  onOpenDate: (date: string) => void;
  onClose: () => void;
};

function RemindersDialog({ diaryId, todayKey, groups, history, onClearHistory, onOpenDate, onClose }: DialogProps) {
  const { modalRef, closeRef } = useDialogChrome(true, onClose);
  const [text, setText] = useState('');
  const [date, setDate] = useState(todayKey);
  const [time, setTime] = useState('');

  const add = async () => {
    if (!text.trim() || !date) return;
    if (time) void ensureNotifyPermission();
    const made = await dayReminders.add(diaryId, text, date, time || null);
    if (made) { setText(''); setTime(''); }
  };

  const row = (t: Todo) => {
    const day = reminderDay(t)!;
    const at = reminderTime(t);
    const task = t.kind !== 'reminder';
    return (
      <li key={t.id} className="reminders__row">
        <button type="button" className="reminders__done" aria-label={`Done: ${t.text}`} onClick={() => void dayReminders.done(t)}>
          <Check size={13} />
        </button>
        <div className="reminders__body">
          <p className="reminders__text">{t.text}</p>
          <p className="reminders__meta">
            <button type="button" className="reminders__day" onClick={() => onOpenDate(day)}>{formatDayLabel(day)}</button>
            {at ? ` · ${at}` : ''}
            {task ? ' · Planner' : ''}
          </p>
        </div>
        <button type="button" className="icon-button"
          aria-label={task ? `Stop reminding about: ${t.text}` : `Delete reminder: ${t.text}`}
          title={task ? 'Stop reminding. The task stays in the planner' : 'Delete reminder'}
          onClick={() => void dayReminders.remove(t)}>
          <Trash2 size={13} />
        </button>
      </li>
    );
  };

  const section = (title: string, list: Todo[]) => list.length > 0 && (
    <section aria-label={title}>
      <h3 className="reminders__group">{title}</h3>
      <ul className="reminders__list">{list.map(row)}</ul>
    </section>
  );

  const nothing = groups.overdue.length + groups.today.length + groups.upcoming.length === 0;

  return (
    <div className="settings-overlay" role="dialog" aria-modal="true" aria-label="Reminders"
      onClick={e => { if (e.target === e.currentTarget) onClose(); }}>
      <div ref={modalRef} tabIndex={-1} className="settings-modal reminders" onClick={e => e.stopPropagation()}>
        <div className="settings-modal__header">
          <h2>Reminders</h2>
          <button ref={closeRef} className="icon-button" type="button" onClick={onClose} aria-label="Close reminders"><X size={16} /></button>
        </div>
        <form className="reminders__form" onSubmit={e => { e.preventDefault(); void add(); }}>
          <input
            className="reminders__input"
            aria-label="New reminder"
            placeholder="Remind me to..."
            maxLength={MAX_REMINDER_TEXT}
            value={text}
            onChange={e => setText(e.target.value)}
          />
          <input type="date" aria-label="Day" min={todayKey} value={date} onChange={e => setDate(e.target.value)} />
          <input type="time" aria-label="Time, if it matters" title="Time, if it matters" value={time} onChange={e => setTime(e.target.value)} />
          <button type="submit" className="reminders__add" disabled={!text.trim() || !date}>Add</button>
        </form>
        <div className="reminders__scroll">
          {nothing && (
            <p className="reminders__empty">
              Nothing to remember yet. Add a reminder above, or open a day that has not come yet and leave a note for it.
            </p>
          )}
          {section('Missed', groups.overdue)}
          {section('Today', groups.today)}
          {section('Coming up', groups.upcoming)}
          {history.length > 0 && (
            <section aria-label="Already shown">
              <h3 className="reminders__group">Already shown</h3>
              <div className="reminders__history">
                {history.map(n => (
                  <div className="notif__row" key={n.id} data-state={n.state}>
                    <p className="notif__text">{n.text}</p>
                    <small>
                      {formatRelativeTime(n.at)}
                      {STATE_LABEL[n.state] ? ` · ${STATE_LABEL[n.state]}` : ''}
                    </small>
                  </div>
                ))}
              </div>
              <button type="button" className="notif__clear" onClick={onClearHistory}>
                <Trash2 size={12} /> Clear history
              </button>
            </section>
          )}
        </div>
      </div>
    </div>
  );
}
