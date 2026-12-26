// v0.9.0 - the days that link here, at the foot of an entry. Absent when
// there are none, so an entry nobody points at stays as clean as before.
import { useMemo, useState } from 'react';
import type { Entry } from '../types';
import { backlinkDays, contextOf } from '../document/linkIndex';
import { formatDayLabel } from '../document/dateQuery';
import { requestOpenDay } from '../document/dayLinkEvents';

const FIRST = 5;

export function MentionedOn({ date, entries }: { date: string; entries: Entry[] }) {
  // Which days link here is cheap; their context lines are only worked out
  // for the rows on screen, and cached per entry.
  const links = useMemo(() => backlinkDays(entries, date), [entries, date]);
  const [all, setAll] = useState(false);
  if (links.length === 0) return null;
  const shown = all ? links : links.slice(0, FIRST);
  return (
    <section className="mentioned-on" aria-label="Days that link here">
      <h3 className="mentioned-on__head">Mentioned on · {links.length} {links.length === 1 ? 'day' : 'days'}</h3>
      <ul className="mentioned-on__list">
        {shown.map(e => {
          const c = contextOf(e, date);
          return (
            <li key={e.date}>
              <button type="button" className="mentioned-on__row" onClick={() => requestOpenDay(e.date)}>
                <span className="mentioned-on__date">{formatDayLabel(e.date)}{e.title ? ` · ${e.title}` : ''}</span>
                <span className="mentioned-on__context">
                  {c.before}<mark>{c.link}</mark>{c.after}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
      {!all && links.length > FIRST && (
        <button type="button" className="mentioned-on__more" onClick={() => setAll(true)}>Show all {links.length}</button>
      )}
    </section>
  );
}
