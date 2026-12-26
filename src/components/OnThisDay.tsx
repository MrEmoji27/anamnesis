import { useMemo } from 'react';
import { useChronicleStore } from '../hooks/useChronicleStore';
import { useWrittenEntries } from '../hooks/useWrittenEntries';
import { htmlToText } from '../document/htmlContent';

type OnThisDayProps = {
  selectedDate: string;
  onOpenDate: (date: string) => void;
};

export function OnThisDay({ selectedDate, onOpenDate }: OnThisDayProps) {
  const getOnThisDayEntries = useChronicleStore((state) => state.getOnThisDayEntries);
  const written = useWrittenEntries();
  const memories = useMemo(
    () => getOnThisDayEntries(selectedDate),
    [getOnThisDayEntries, selectedDate, written],
  );

  if (memories.length === 0) return null;

  return (
    <section className="on-this-day" aria-label="On this day in previous years">
      <p className="eyebrow">On this day</p>
      <h3>
        {memories.length === 1
          ? 'A memory from the past'
          : `${memories.length} memories from the past`}
      </h3>
      <div className="memory-cards">
        {memories.map((entry) => (
          <button
            key={entry.id}
            className="memory-card"
            type="button"
            onClick={() => onOpenDate(entry.date)}
            aria-label={`${entry.date.slice(0, 4)}: ${entry.title || 'Untitled entry'}`}
          >
            <span className="memory-year">{entry.date.slice(0, 4)}</span>
            <div className="memory-content">
              <span className="memory-title">{entry.title || 'Untitled entry'}</span>
              {(entry.contentText ?? htmlToText(entry.content)).trim() && (
                <p className="memory-preview">{(entry.contentText ?? htmlToText(entry.content)).trim()}</p>
              )}
            </div>
          </button>
        ))}
      </div>
    </section>
  );
}
