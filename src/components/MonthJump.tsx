/**
 * v0.8.5 - jumping to a month.
 *
 * Stepping the calendar was one month per click, so last January was twelve
 * clicks away and 2024 was thirty-two. The month label is now the control:
 * click it, pick a year and a month, land there.
 */
import { useEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';

type Props = {
  cursor: Date;
  /** Years that actually have something in them, so the picker marks them. */
  activeYears: Set<number>;
  onPick: (year: number, month: number) => void;
  onClose: () => void;
};

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export function MonthJump({ cursor, activeYears, onPick, onClose }: Props) {
  const [year, setYear] = useState(cursor.getFullYear());
  const ref = useRef<HTMLDivElement>(null);

  // Escape and a click outside both close it. A picker that can only be closed
  // by picking something is a trap.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); onClose(); } };
    const onDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) onClose();
    };
    document.addEventListener('keydown', onKey, true);
    document.addEventListener('mousedown', onDown);
    return () => {
      document.removeEventListener('keydown', onKey, true);
      document.removeEventListener('mousedown', onDown);
    };
  }, [onClose]);

  useEffect(() => {
    ref.current?.querySelector<HTMLButtonElement>('.month-jump__month')?.focus();
  }, []);

  return (
    <div className="month-jump" ref={ref} role="dialog" aria-label="Jump to a month">
      <div className="month-jump__years">
        <button type="button" className="icon-button" aria-label="Previous year" onClick={() => setYear(y => y - 1)}>
          <ChevronLeft size={14} />
        </button>
        <strong>{year}</strong>
        <button type="button" className="icon-button" aria-label="Next year" onClick={() => setYear(y => y + 1)}>
          <ChevronRight size={14} />
        </button>
      </div>
      <div className="month-jump__grid">
        {MONTHS.map((label, index) => (
          <button
            key={label}
            type="button"
            className="month-jump__month"
            data-current={year === cursor.getFullYear() && index === cursor.getMonth()}
            aria-label={`${label} ${year}`}
            onClick={() => { onPick(year, index); onClose(); }}
          >
            {label}
          </button>
        ))}
      </div>
      {activeYears.size > 0 && (
        <div className="month-jump__shortcuts">
          {[...activeYears].sort((a, b) => b - a).slice(0, 6).map(y => (
            <button key={y} type="button" className="month-jump__year" data-current={y === year} onClick={() => setYear(y)}>
              {y}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
