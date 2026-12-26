// v0.9.0 - reminders on the page of the day they are for.
//
// A day that has not come yet cannot be written in, so its page used to be a
// blank you could do nothing with. Now it takes a note to your later self.
// When that day arrives the note is the first thing on the page, above the
// writing, and it stays there until it is ticked off.
import { useState } from 'react';
import { Bell, Check, X } from 'lucide-react';
import { useDiaryTodos } from '../hooks/useDiaryTodos';
import { MAX_REMINDER_TEXT, dayReminders, reminderTime, remindersOn } from '../services/dayReminders';
import { ensureNotifyPermission } from '../services/reminderService';

type Props = { date: string; todayKey: string; diaryId: string };

export function DayReminders({ date, todayKey, diaryId }: Props) {
  const todos = useDiaryTodos(diaryId);
  const [text, setText] = useState('');
  const [time, setTime] = useState('');
  const list = remindersOn(todos, date);
  const future = date > todayKey;

  // The past needs no reminding, and today only speaks up when it has something.
  if (date < todayKey || (!future && list.length === 0)) return null;

  const add = async () => {
    if (!text.trim()) return;
    // Asked here, when a reminder is first wanted, never at launch.
    if (time) void ensureNotifyPermission();
    const made = await dayReminders.add(diaryId, text, date, time || null);
    if (made) { setText(''); setTime(''); }
  };

  return (
    <section className="day-reminders" data-when={future ? 'future' : 'today'} aria-label={future ? 'Reminders for this day' : 'Reminders for today'}>
      <h3 className="day-reminders__head"><Bell size={13} aria-hidden="true" /> {future ? 'Remind me on this day' : 'For today'}</h3>
      {list.length > 0 && (
        <ul className="day-reminders__list">
          {list.map(t => {
            const at = reminderTime(t);
            return (
              <li key={t.id} className="day-reminders__row">
                {!future && (
                  <button type="button" className="day-reminders__done" aria-label={`Done: ${t.text}`} onClick={() => void dayReminders.done(t)}>
                    <Check size={13} />
                  </button>
                )}
                <span className="day-reminders__text">{t.text}</span>
                {at && <span className="day-reminders__time">{at}</span>}
                {future && (
                  <button type="button" className="icon-button" aria-label={`Delete reminder: ${t.text}`} onClick={() => void dayReminders.remove(t)}>
                    <X size={13} />
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {future && (
        <form className="day-reminders__form" onSubmit={e => { e.preventDefault(); void add(); }}>
          <input
            className="day-reminders__input"
            aria-label="Reminder for this day"
            placeholder="What should this day remind you of?"
            maxLength={MAX_REMINDER_TEXT}
            value={text}
            onChange={e => setText(e.target.value)}
          />
          <input
            className="day-reminders__time-input"
            type="time"
            aria-label="Time, if it matters"
            title="Time, if it matters"
            value={time}
            onChange={e => setTime(e.target.value)}
          />
          <button type="submit" className="day-reminders__add" disabled={!text.trim()}>Add</button>
        </form>
      )}
      {future && (
        <p className="day-reminders__note">
          It will be the first thing on this page when the day comes. Give it a time to be notified then too.
        </p>
      )}
    </section>
  );
}
