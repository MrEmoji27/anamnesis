import { useEffect, useMemo, useRef, useState } from 'react';
import type { Entry } from '../types';
import { toDateKey } from '../utils/date';
import { StreakFlame } from './StreakFlame';
import { LottieCue } from './LottieCue';

const STREAK_MILESTONES = [7, 30, 100, 365];

interface ActivityHeatmapProps {
  entries: Entry[];
  onSelectDate?: (date: string) => void;
}

function intensityLevel(wordCount: number): 0 | 1 | 2 | 3 | 4 {
  if (wordCount === 0) return 0;
  if (wordCount <= 100) return 1;
  if (wordCount <= 300) return 2;
  if (wordCount <= 700) return 3;
  return 4;
}

const LEVEL_OPACITY: Record<number, number> = { 0: 0, 1: 0.22, 2: 0.44, 3: 0.67, 4: 1 };

const DAY_LABELS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const MONTH_NAMES = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];

export function ActivityHeatmap({ entries, onSelectDate }: ActivityHeatmapProps) {
  const { cells, monthMarkers, totalEntries, totalWords, longestStreak, currentStreak } = useMemo(() => {
    // Build map: dateKey → wordCount
    const entryMap = new Map<string, number>();
    entries.forEach(e => entryMap.set(e.date, e.wordCount ?? 0));

    // 364 days ending today (52 complete weeks)
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const startDate = new Date(today);
    startDate.setDate(today.getDate() - 363);

    // Pad so column 0 starts on Monday
    const startDow = (startDate.getDay() + 6) % 7; // 0=Mon

    const cells: { date: string; wordCount: number; level: 0|1|2|3|4; row: number; col: number }[] = [];
    const monthMap = new Map<number, string>(); // colIndex → month label

    for (let i = 0; i < 364; i++) {
      const d = new Date(startDate);
      d.setDate(startDate.getDate() + i);
      const key   = toDateKey(d);
      const wc    = entryMap.get(key) ?? 0;
      const dayIndex = startDow + i;
      const col   = Math.floor(dayIndex / 7);
      const row   = dayIndex % 7;

      // Record month label at first cell of each month
      if (d.getDate() === 1 || i === 0) {
        monthMap.set(col, MONTH_NAMES[d.getMonth()]);
      }

      cells.push({ date: key, wordCount: wc, level: intensityLevel(wc), row, col });
    }

    const monthMarkers = Array.from(monthMap.entries()).map(([col, label]) => ({ col, label }));

    // Stats (compare date-key strings to avoid UTC parsing of e.date)
    const startKey = toDateKey(startDate);
    const todayKey = toDateKey(today);
    const written  = entries.filter(e => e.date >= startKey && e.date <= todayKey);
    const totalEntries = written.length;
    const totalWords   = written.reduce((s, e) => s + (e.wordCount ?? 0), 0);

    // Longest streak (consecutive calendar days with entry)
    const allKeys = new Set(entries.map(e => e.date));
    let longestStreak = 0;
    let streak = 0;
    for (let i = 0; i < 364; i++) {
      const d = new Date(startDate);
      d.setDate(startDate.getDate() + i);
      if (allKeys.has(toDateKey(d))) { streak++; longestStreak = Math.max(longestStreak, streak); }
      else { streak = 0; }
    }

    // Current streak (consecutive calendar days ending today or yesterday)
    let currentStreak = 0;
    let checkDate = new Date(today);
    if (allKeys.has(toDateKey(checkDate))) {
      currentStreak = 1;
      while (true) {
        checkDate.setDate(checkDate.getDate() - 1);
        if (allKeys.has(toDateKey(checkDate))) {
          currentStreak++;
        } else {
          break;
        }
      }
    } else {
      checkDate.setDate(checkDate.getDate() - 1);
      if (allKeys.has(toDateKey(checkDate))) {
        currentStreak = 1;
        while (true) {
          checkDate.setDate(checkDate.getDate() - 1);
          if (allKeys.has(toDateKey(checkDate))) {
            currentStreak++;
          } else {
            break;
          }
        }
      }
    }

    return { cells, monthMarkers, totalEntries, totalWords, longestStreak, currentStreak };
  }, [entries]);

  // Fire a one-shot celebration burst when the streak crosses a milestone.
  const [burstTick, setBurstTick] = useState(0);
  const lastStreak = useRef(currentStreak);
  useEffect(() => {
    if (currentStreak > lastStreak.current && STREAK_MILESTONES.includes(currentStreak)) {
      setBurstTick(v => v + 1);
    }
    lastStreak.current = currentStreak;
  }, [currentStreak]);

  // Sized in CSS vars, not fixed pixels: 53 columns of 12px is 768px wide, so
  // on a narrow Settings window the heatmap used to overflow into a horizontal
  // scroller — invisible now that scrollbar chrome is gone. The cells shrink
  // with the window instead; --hm-cell/--hm-gap are declared in styles.css.
  const CELL = 'var(--hm-cell)';
  const GAP  = 'var(--hm-gap)';
  const COLS  = 53;
  const ROWS  = 7;
  const STEP = `(var(--hm-cell) + var(--hm-gap))`;
  const gridW = `calc(${COLS} * ${STEP} - var(--hm-gap))`;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <p style={{ margin: 0, fontSize: 13, fontWeight: 700, color: 'var(--ink)' }}>Writing Activity, Last 52 Weeks</p>

      <div role="region" aria-label="Writing activity by day" tabIndex={0} style={{ overflowX: 'auto', paddingBottom: 4 }}>
        {/* Month labels */}
        <div style={{ position: 'relative', height: 16, width: gridW, marginBottom: 4, marginLeft: 28 }}>
          {monthMarkers.map(({ col, label }) => (
            <span
              key={col}
              style={{
                position: 'absolute',
                left: `calc(${col} * ${STEP})`,
                fontSize: 10,
                color: 'var(--ink-muted)',
                whiteSpace: 'nowrap',
              }}
            >
              {label}
            </span>
          ))}
        </div>

        {/* Grid with day-of-week labels */}
        <div style={{ display: 'flex', gap: 6, alignItems: 'flex-start' }}>
          {/* Day labels */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: GAP, paddingTop: 0 }}>
            {DAY_LABELS.map((d, i) => (
              <div key={d} style={{ height: CELL, lineHeight: CELL, fontSize: 9, color: 'var(--ink-faint)', textAlign: 'right', width: 22 }}>
                {i % 2 === 0 ? d : ''}
              </div>
            ))}
          </div>

          {/* Cell grid */}
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: `repeat(${COLS}, ${CELL})`,
              gridTemplateRows:    `repeat(${ROWS}, ${CELL})`,
              gap: GAP,
            }}
          >
            {cells.map(cell => (
              <div
                key={cell.date}
                title={cell.wordCount > 0 ? `${cell.date} · ${cell.wordCount} words` : `${cell.date}`}
                onClick={() => {
                  if (onSelectDate) onSelectDate(cell.date);
                }}
                style={{
                  width:  CELL,
                  height: CELL,
                  borderRadius: 2,
                  background: cell.level === 0
                    ? 'var(--border)'
                    : `color-mix(in srgb, var(--accent) ${Math.round(LEVEL_OPACITY[cell.level] * 100)}%, transparent)`,
                  gridRow:    cell.row + 1,
                  gridColumn: cell.col + 1,
                  cursor: onSelectDate ? 'pointer' : 'default',
                  transition: 'transform 100ms ease',
                }}
                className="heatmap-cell"
              />
            ))}
          </div>
        </div>
      </div>

      {/* Stats row & Streak badge wrapper */}
      <div style={{ display: 'flex', gap: 32, alignItems: 'flex-start', flexWrap: 'wrap' }}>
        {/* Stats columns */}
        <div style={{ display: 'flex', gap: 24, flexWrap: 'wrap' }}>
          {[
            { label: 'Entries', value: totalEntries },
            { label: 'Total words', value: totalWords.toLocaleString() },
            { label: 'Longest streak', value: `${longestStreak} day${longestStreak !== 1 ? 's' : ''}` },
          ].map(({ label, value }) => (
            <div key={label} style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
              <span style={{ fontSize: 11, color: 'var(--ink-muted)' }}>{label}</span>
              <span style={{ fontSize: 18, fontWeight: 700, color: 'var(--ink)' }}>{value}</span>
            </div>
          ))}
        </div>

        {/* Visual Streak badge */}
        {currentStreak > 0 && (
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 12,
              background: 'linear-gradient(135deg, rgba(255, 120, 40, 0.12) 0%, rgba(255, 60, 0, 0.04) 100%)',
              border: '1px solid rgba(255, 90, 0, 0.22)',
              borderRadius: 8,
              padding: '8px 14px',
              boxShadow: '0 2px 8px rgba(255, 90, 0, 0.05)',
            }}
          >
            <span className="streak-flame-wrap" aria-hidden="true" style={{ position: 'relative', display: 'inline-flex' }}>
              <StreakFlame size={26} />
              {burstTick > 0 && (
                <LottieCue
                  name="burst"
                  size={64}
                  trigger={burstTick}
                  className="streak-burst"
                  ariaLabel=""
                />
              )}
            </span>
            <div style={{ display: 'flex', flexDirection: 'column' }}>
              <span style={{ fontSize: 9, fontWeight: 700, textTransform: 'uppercase', color: 'rgba(215, 75, 0, 0.95)', letterSpacing: '0.05em' }}>
                Active Streak
              </span>
              <span style={{ fontSize: 15, fontWeight: 800, color: 'var(--ink)' }}>
                {currentStreak} day{currentStreak !== 1 ? 's' : ''}
              </span>
            </div>
          </div>
        )}
      </div>

      {/* Legend */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
        <span style={{ fontSize: 10, color: 'var(--ink-faint)' }}>Less</span>
        {([0,1,2,3,4] as const).map(lvl => (
          <div
            key={lvl}
            style={{
              width: CELL, height: CELL, borderRadius: 2,
              background: lvl === 0 ? 'var(--border)' : `color-mix(in srgb, var(--accent) ${Math.round(LEVEL_OPACITY[lvl] * 100)}%, transparent)`,
            }}
          />
        ))}
        <span style={{ fontSize: 10, color: 'var(--ink-faint)' }}>More</span>
      </div>
    </div>
  );
}
