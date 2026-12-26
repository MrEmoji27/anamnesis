import { ChevronDown, ChevronRight } from 'lucide-react';
import { useMemo, useState } from 'react';
import { useChronicleStore } from '../hooks/useChronicleStore';
import { useWrittenEntries } from '../hooks/useWrittenEntries';
import type { Entry } from '../types';
import { formatMonthKey, formatShortDate } from '../utils/date';
import { LottieCue } from './LottieCue';

type HistoryPanelProps = {
  onOpenDate: (date: string) => void;
};

export function HistoryPanel({ onOpenDate }: HistoryPanelProps) {
  const entries = useWrittenEntries();
  const selectedDate = useChronicleStore((state) => state.selectedDate);
  const [isOpen, setIsOpen] = useState(false);

  const grouped = useMemo(() => {
    // Deferred until first interaction: while collapsed, no
    // sorting/grouping work happens on any entries change.
    if (!isOpen) return new Map<string, Entry[]>();
    const sorted = [...entries].sort((a, b) => b.date.localeCompare(a.date));
    const map = new Map<string, Entry[]>();
    for (const entry of sorted) {
      const monthKey = entry.date.slice(0, 7);
      if (!map.has(monthKey)) map.set(monthKey, []);
      map.get(monthKey)!.push(entry);
    }
    return map;
  }, [entries, isOpen]);

  const toggle = () => setIsOpen((o) => !o);

  return (
    <div className="history-panel" aria-label="Entry history">
      <div
        className="history-panel__header"
        role="button"
        tabIndex={0}
        aria-expanded={isOpen}
        onClick={toggle}
        onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') toggle(); }}
      >
        <div>
          <p className="eyebrow">History</p>
          <h3>{entries.length} {entries.length === 1 ? 'entry' : 'entries'}</h3>
        </div>
        {isOpen ? <ChevronDown size={15} /> : <ChevronRight size={15} />}
      </div>

      {isOpen && (
        <div className="history-panel__body">
          {grouped.size === 0 ? (
            <div className="empty-state">
              <LottieCue name="book" loop size={64} ariaLabel="" />
              <p className="history-empty">No entries yet. Start writing today.</p>
            </div>
          ) : (
            Array.from(grouped.entries()).map(([monthKey, monthEntries]) => (
              <div className="history-month" key={monthKey}>
                <p className="history-month-label">{formatMonthKey(`${monthKey}-01`)}</p>
                {monthEntries.map((entry) => (
                  <button
                    key={entry.id}
                    className="history-entry-btn"
                    type="button"
                    data-active={entry.date === selectedDate}
                    onClick={() => onOpenDate(entry.date)}
                    title={entry.title || entry.date}
                  >
                    <span>{entry.title || 'Untitled entry'}</span>
                    <small>{formatShortDate(entry.date)}</small>
                  </button>
                ))}
              </div>
            ))
          )}
        </div>
      )}
    </div>
  );
}
