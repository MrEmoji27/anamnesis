import type { KeyboardEvent } from 'react';
import { memo, useEffect, useRef, useState } from 'react';
import { formatLongDate, getMonthDays, weekdayLabels, type WeekStart } from '../utils/date';

type CalendarMonthProps = {
  monthCursor: Date;
  selectedDate: string;
  entryDates: Set<string>;
  audioNoteDates: Set<string>;
  /** v0.9.0 - days holding a reminder that has not been ticked off. */
  reminderDates?: Set<string>;
  onSelectDate: (date: string) => void;
  /** 0 = Sunday, 1 = Monday. From settings.firstDayOfWeek. */
  weekStart?: WeekStart;
  /** date key → words written that day. Drives how heavy a day's mark is. */
  weights?: Map<string, number>;
  /** Step the month without going through the header buttons. */
  onShiftMonth?: (delta: number) => void;
};

/**
 * How much was written on a day, in three steps.
 *
 * A single dot said only "something happened here". Three weights turn the
 * month into a shape you can read at a glance, which is the thing a diary
 * calendar is actually for. The thresholds are a short note, a page, and more
 * than a page.
 */
export function weightOf(words: number | undefined): 1 | 2 | 3 {
  if (!words || words < 120) return 1;
  return words < 400 ? 2 : 3;
}

/** What a screen reader says for a day. It used to spell out 2026-12-05. */
const dayLabel = (key: string, written: boolean) =>
  `${formatLongDate(key)}${written ? ', written' : ''}`;

export const CalendarMonth = memo(function CalendarMonth({
  monthCursor,
  selectedDate,
  entryDates,
  audioNoteDates,
  reminderDates,
  onSelectDate,
  weekStart = 0,
  weights,
  onShiftMonth,
}: CalendarMonthProps) {
  const days = getMonthDays(monthCursor, weekStart);
  const gridRef = useRef<HTMLDivElement>(null);
  const selectedInView = days.some((d) => d.key === selectedDate);
  const fallbackFocusKey = days.find((d) => d.inMonth)?.key;

  /**
   * Which cell the keyboard is on, which is not the same as which day is open.
   *
   * Arrow keys used to call onSelectDate, so moving across a month loaded every
   * entry it passed over. Focus roves; Enter and Space are what open a day.
   */
  const [focusKey, setFocusKey] = useState<string | null>(null);
  const activeKey = focusKey ?? (selectedInView ? selectedDate : fallbackFocusKey ?? null);

  useEffect(() => { setFocusKey(null); }, [monthCursor, selectedDate]);

  const focusCell = (key: string) => {
    setFocusKey(key);
    const index = days.findIndex((d) => d.key === key);
    const buttons = gridRef.current?.querySelectorAll<HTMLButtonElement>('.day-button');
    buttons?.[index]?.focus();
  };

  const handleKeyDown = (e: KeyboardEvent, currentKey: string) => {
    const idx = days.findIndex((d) => d.key === currentKey);
    const step = (n: number) => {
      const next = idx + n;
      if (next < 0 || next >= days.length) return;
      e.preventDefault();
      focusCell(days[next].key);
    };
    switch (e.key) {
      case 'ArrowRight': return step(1);
      case 'ArrowLeft': return step(-1);
      case 'ArrowDown': return step(7);
      case 'ArrowUp': return step(-7);
      case 'Home': {
        const first = days.find((d) => d.inMonth);
        if (first) { e.preventDefault(); focusCell(first.key); }
        return;
      }
      case 'End': {
        const last = [...days].reverse().find((d) => d.inMonth);
        if (last) { e.preventDefault(); focusCell(last.key); }
        return;
      }
      case 'PageUp':
        if (onShiftMonth) { e.preventDefault(); onShiftMonth(-1); }
        return;
      case 'PageDown':
        if (onShiftMonth) { e.preventDefault(); onShiftMonth(1); }
        return;
      case 'Enter':
      case ' ':
        e.preventDefault();
        onSelectDate(currentKey);
        return;
      default:
    }
  };

  const written = days.filter((d) => d.inMonth && entryDates.has(d.key)).length;
  const words = days.reduce(
    (sum, d) => sum + (d.inMonth ? weights?.get(d.key) ?? 0 : 0), 0,
  );

  return (
    <>
      {/* Keyed by month so switching months remounts the grid and plays the
          slide-in (v0.7.9 animation pass); same-month re-renders don't animate. */}
      <div
        className="calendar-grid"
        ref={gridRef}
        role="group"
        aria-label="Calendar"
        key={`${monthCursor.getFullYear()}-${monthCursor.getMonth()}-${weekStart}`}
      >
        {weekdayLabels(weekStart).map((d, i) => (
          <span className="weekday" aria-hidden="true" key={`${d}-${i}`}>{d}</span>
        ))}

        {days.map((day) => (
          <button
            key={day.key}
            className="day-button"
            type="button"
            data-selected={day.key === selectedDate}
            data-muted={!day.inMonth}
            data-today={day.isToday}
            data-has-entry={entryDates.has(day.key)}
            data-has-audio={audioNoteDates.has(day.key)}
            data-has-reminder={reminderDates?.has(day.key) || undefined}
            data-weight={entryDates.has(day.key) ? weightOf(weights?.get(day.key)) : undefined}
            data-date={day.key}
            aria-label={dayLabel(day.key, entryDates.has(day.key))}
            title={reminderDates?.has(day.key) ? 'Has a reminder' : undefined}
            aria-pressed={day.key === selectedDate}
            tabIndex={day.key === activeKey ? 0 : -1}
            onClick={() => onSelectDate(day.key)}
            onKeyDown={(e) => handleKeyDown(e, day.key)}
          >
            <span>{day.date.getDate()}</span>
          </button>
        ))}
      </div>

      {/* What the month amounts to. Cheap to read, and the reason the weights
          above exist at all. */}
      <p className="calendar-summary">
        {written === 0
          ? 'Nothing written this month yet.'
          : `${written} ${written === 1 ? 'day' : 'days'} written${words ? ` · ${words.toLocaleString()} words` : ''}`}
      </p>
    </>
  );
})
