// ─────────────────────────────────────────────────────────────────────────────
// v0.7.5 N3 — Insights & life-timeline. Read-only over existing entries.
// 0.7.9 rework — card-based panel inside Settings → Insights:
//   streak hero · animated stat tiles · words-by-month draw-in chart with a
//   trend badge · weekday rhythm · top tags · spending overview · timeline.
// Motion budget stays small: one shared fade/rise variant staggered by the
// parent, a short tween per stat number, and pure-CSS bar growth reusing the
// app's barGrowY/X keyframes. Everything renders static under
// prefers-reduced-motion, and every color comes from theme custom properties.
// ─────────────────────────────────────────────────────────────────────────────

import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { animate, motion, useReducedMotion, type Variants } from 'motion/react';
import {
  Flame, NotebookPen, PenLine, Hash, Bookmark, CalendarDays, Star,
  Sparkles, Wallet, TrendingUp, TrendingDown, Minus,
} from 'lucide-react';
import { useChronicleStore } from '../hooks/useChronicleStore';
import { useWrittenEntries } from '../hooks/useWrittenEntries';
import { computeInsights, buildTimeline, type TimelineItem, type WordsTrend } from '../services/insights';
import {
  expenseService, onExpensesChanged, categoryTotals, monthlyTrend,
  monthTotal, monthIncome, categoryColor,
} from '../services/expenseService';
import type { Expense } from '../types';
import { toDateKey, formatShortDate } from '../utils/date';
import { formatMoney, loadExpenseCurrency } from '../utils/expenseFormat';

type Props = { onSelectDate?: (date: string) => void };

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const DAY_LETTERS = ['M', 'T', 'W', 'T', 'F', 'S', 'S']; // Monday-first display order
const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

function monthLabel(ym: string): string {
  const [y, m] = ym.split('-');
  return `${MONTHS[Number(m) - 1] ?? m} ${String(y).slice(2)}`;
}

function sinceLabel(dateKey: string | null): string | null {
  if (!dateKey) return null;
  const [y, m] = dateKey.split('-');
  return `${MONTHS[Number(m) - 1] ?? m} ${y}`;
}

const KIND_ICON: Record<TimelineItem['kind'], typeof Star> = {
  'first-entry': Sparkles,
  'month-start': CalendarDays,
  'bookmark': Star,
};
const KIND_LABEL: Record<TimelineItem['kind'], string> = {
  'first-entry': 'First entry',
  'month-start': 'Month start',
  'bookmark': 'Bookmarked',
};

// One shared entrance; the parent staggers its cards. Cheap transform+opacity.
const CARD: Variants = {
  hidden: { opacity: 0, y: 12 },
  show: { opacity: 1, y: 0, transition: { duration: 0.4, ease: 'easeOut' } },
};

/** Tweens once whenever `value` changes; static rendering when reduced. */
function AnimatedNumber({ value, format, reduced }: { value: number; format?: (n: number) => string; reduced: boolean }) {
  const [shown, setShown] = useState(value);
  const fromRef = useRef(value);

  useEffect(() => {
    if (reduced || fromRef.current === value) {
      setShown(value);
      fromRef.current = value;
      return;
    }
    const controls = animate(fromRef.current, value, {
      duration: 0.7,
      ease: 'easeOut',
      onUpdate: setShown,
    });
    fromRef.current = value;
    return () => controls.stop();
  }, [value, reduced]);

  const rounded = Math.round(shown);
  return <>{format ? format(rounded) : rounded.toLocaleString()}</>;
}

function Stat({ icon, label, value, format, reduced }: {
  icon: ReactNode; label: string; value: number;
  format?: (n: number) => string; reduced: boolean;
}) {
  return (
    <div className="insight-stat">
      <span className="insight-stat__label">{icon}{label}</span>
      <strong className="insight-stat__value">
        <AnimatedNumber value={value} format={format} reduced={reduced} />
      </strong>
    </div>
  );
}

function TrendBadge({ trend }: { trend: WordsTrend }) {
  const Icon = trend.direction === 'up' ? TrendingUp : trend.direction === 'down' ? TrendingDown : Minus;
  const sign = trend.direction === 'down' ? '−' : '+';
  return (
    <span
      className={`ins-trend ins-trend--${trend.direction}`}
      title={`${monthLabel(trend.lastMonth)} vs ${monthLabel(trend.prevMonth)}`}
    >
      <Icon size={11} />
      {trend.direction === 'flat' ? '≈' : `${sign}${trend.percent}%`}
    </span>
  );
}

function HBar({ name, value, max, display, color, delay }: {
  name: string; value: number; max: number; display: string;
  color?: string; delay?: number;
}) {
  const pct = Math.max(2, Math.round((value / max) * 100));
  return (
    <div className="ins-hrow" title={`${name}: ${display}`}>
      <span className="ins-hrow__name">{name}</span>
      <span className="ins-hrow__track">
        <span
          className="ins-hfill"
          style={{ width: `${pct}%`, animationDelay: `${delay ?? 0}ms`, ...(color ? { background: color } : null) }}
        />
      </span>
      <span className="ins-hrow__val">{display}</span>
    </div>
  );
}

/** Insights body — rendered inside Settings → Insights. */
export function InsightsPanel({ onSelectDate }: Props) {
  const entries = useWrittenEntries();
  const currentDiaryId = useChronicleStore((s) => s.currentDiaryId);
  const reduceMotion = useReducedMotion() ?? false;
  const today = useMemo(() => toDateKey(new Date()), []);

  const insights = useMemo(() => computeInsights(entries, today), [entries, today]);
  const timeline = useMemo(() => buildTimeline(entries), [entries]);

  // Spending data (read-only over expenseService). Re-subscribes so charts
  // refresh when recurring expenses are applied or data is imported.
  const [expenses, setExpenses] = useState<Expense[]>([]);
  useEffect(() => {
    let alive = true;
    const load = () =>
      expenseService.list(currentDiaryId).then(xs => { if (alive) setExpenses(xs); }).catch(() => { if (alive) setExpenses([]); });
    load();
    const unsub = onExpensesChanged(load);
    return () => { alive = false; unsub(); };
  }, [currentDiaryId]);
  const ym = today.slice(0, 7);
  const money = useMemo(() => {
    const currency = loadExpenseCurrency();
    return (n: number) => formatMoney(n, currency);
  }, []);

  const hasEntries = insights.totalEntries > 0;
  const hasExpenses = expenses.length > 0;

  const spendCats = useMemo(() => categoryTotals(expenses, ym).slice(0, 8), [expenses, ym]);
  const spendTrend = useMemo(() => monthlyTrend(expenses, ym, 6), [expenses, ym]);
  const spendThisMonth = monthTotal(expenses, ym);
  const incomeThisMonth = monthIncome(expenses, ym);
  const netThisMonth = Math.round((incomeThisMonth - spendThisMonth) * 100) / 100;

  const visibleTimeline = hasEntries ? timeline.slice(0, 10) : [];
  const hiddenTimeline = timeline.length - visibleTimeline.length;

  const maxWordsMonth = insights.wordsByMonth.reduce((m, x) => Math.max(m, x.count), 0) || 1;
  const maxTag = insights.topTags.reduce((m, x) => Math.max(m, x.count), 0) || 1;
  const topWeekday = insights.mostProductiveWeekday;
  const week = useMemo(
    () => [1, 2, 3, 4, 5, 6, 0].map((i) => insights.weekdayProductivity[i]),
    [insights],
  );
  const maxDayWords = week.reduce((m, d) => Math.max(m, d.words), 0) || 1;
  const lastMonthIdx = insights.wordsByMonth.length - 1;

  if (!hasEntries && !hasExpenses) {
    return (
      <div className="ins-empty">
        <NotebookPen size={22} strokeWidth={1.6} />
        <p>Your diary is quiet</p>
        <span>Write a few entries and your streaks, tags and spending will bloom here.</span>
      </div>
    );
  }

  return (
    <motion.div
      className="insights-root"
      variants={{ hidden: {}, show: { transition: { staggerChildren: reduceMotion ? 0 : 0.07 } } }}
      initial={reduceMotion ? false : 'hidden'}
      animate="show"
    >
      {hasEntries && (
        <>
          {/* ── Streak hero ── */}
          <motion.section className="insight-card insight-hero" variants={CARD}>
            <span className="insight-hero__badge"><Flame size={24} strokeWidth={1.8} /></span>
            <div className="insight-hero__main">
              <p className="insight-hero__label">Current streak</p>
              <p className="insight-hero__num">
                <AnimatedNumber value={insights.currentStreak} reduced={reduceMotion} />
                <span className="insight-hero__unit"> day{insights.currentStreak === 1 ? '' : 's'}</span>
              </p>
              <p className="ins-caption">
                {insights.currentStreak > 0
                  ? insights.currentStreak >= insights.longestStreak
                    ? 'Your longest streak yet — keep it alive.'
                    : `${insights.longestStreak - insights.currentStreak} more day${insights.longestStreak - insights.currentStreak === 1 ? '' : 's'} to tie your best.`
                  : 'Write today to start a fresh streak.'}
              </p>
            </div>
            <dl className="insight-hero__meta">
              <div><dt>Longest</dt><dd><AnimatedNumber value={insights.longestStreak} reduced={reduceMotion} /></dd></div>
              <div><dt>Active days</dt><dd><AnimatedNumber value={insights.activeDays} reduced={reduceMotion} /></dd></div>
              <div><dt>Since</dt><dd>{sinceLabel(insights.firstEntryDate) ?? '—'}</dd></div>
            </dl>
          </motion.section>

          {/* ── Headline stats ── */}
          <motion.div className="insight-grid" variants={CARD}>
            <Stat icon={<NotebookPen size={13} />} label="Entries" value={insights.totalEntries} reduced={reduceMotion} />
            <Stat icon={<Hash size={13} />} label="Words" value={insights.totalWords} reduced={reduceMotion} />
            <Stat icon={<Bookmark size={13} />} label="Bookmarked" value={insights.bookmarkedCount} reduced={reduceMotion} />
            <Stat icon={<PenLine size={13} />} label="Avg words / entry" value={insights.avgWordsPerEntry} reduced={reduceMotion} />
          </motion.div>

          {/* ── Words by month ── */}
          {insights.wordsByMonth.length > 0 && (
            <motion.section className="insight-card" variants={CARD}>
              <div className="insight-card__head">
                <p className="insight-card__title">Words by month</p>
                {insights.wordsPerMonthTrend && <TrendBadge trend={insights.wordsPerMonthTrend} />}
              </div>
              <div className="ins-chart">
                {insights.wordsByMonth.map(({ month, count }, i) => (
                  <div key={month} className={`ins-chart__col${i === lastMonthIdx ? ' is-top' : ''}`} title={`${month}: ${count.toLocaleString()} words`}>
                    <span className="ins-chart__track">
                      <span
                        className="ins-vbar"
                        style={{ height: `${Math.max(3, Math.round((count / maxWordsMonth) * 100))}%`, animationDelay: `${i * 45}ms` }}
                      />
                    </span>
                    <span className="ins-chart__label">{monthLabel(month)}</span>
                  </div>
                ))}
              </div>
            </motion.section>
          )}

          {/* ── Weekday rhythm + top tags ── */}
          <motion.div className="ins-cols" variants={CARD}>
            {topWeekday && (
              <section className="insight-card">
                <p className="insight-card__title">Weekly rhythm</p>
                <div className="ins-chart ins-chart--days">
                  {week.map((d) => (
                    <div
                      key={d.weekday}
                      className={`ins-chart__col${d.words > 0 && d.weekday === topWeekday.weekday ? ' is-top' : ''}`}
                      title={`${DAY_NAMES[d.weekday]}: ${d.entries} ${d.entries === 1 ? 'entry' : 'entries'}, ${d.words.toLocaleString()} words`}
                    >
                      <span className="ins-chart__track">
                        <span
                          className="ins-vbar"
                          style={{
                            height: d.words > 0 ? `${Math.max(6, Math.round((d.words / maxDayWords) * 100))}%` : '4%',
                            animationDelay: `${d.weekday * 40}ms`,
                          }}
                        />
                      </span>
                      <span className="ins-chart__label">{DAY_LETTERS[(d.weekday + 6) % 7]}</span>
                    </div>
                  ))}
                </div>
                <p className="ins-caption">
                  Most words land on <strong>{DAY_NAMES[topWeekday.weekday]}</strong> —{' '}
                  {topWeekday.words.toLocaleString()} across {topWeekday.entries}{' '}
                  {topWeekday.entries === 1 ? 'entry' : 'entries'}.
                </p>
              </section>
            )}
            {insights.topTags.length > 0 && (
              <section className="insight-card">
                <p className="insight-card__title">Top tags</p>
                <div className="ins-hrows">
                  {insights.topTags.map(({ tag, count }, i) => (
                    <HBar key={tag} name={tag} value={count} max={maxTag} display={String(count)} delay={80 + i * 45} />
                  ))}
                </div>
              </section>
            )}
          </motion.div>
        </>
      )}

      {/* ── Spending overview ── */}
      {hasExpenses && (
        <motion.section className="insight-card" variants={CARD}>
          <div className="insight-card__head">
            <p className="insight-card__title insight-card__title--icon"><Wallet size={12} /> Spending · {monthLabel(ym)}</p>
          </div>
          <div className="ins-chips">
            <span className="ins-chip">Spent<strong>{money(spendThisMonth)}</strong></span>
            {incomeThisMonth > 0 && (
              <span className="ins-chip ins-chip--in">Income<strong>{money(incomeThisMonth)}</strong></span>
            )}
            {(incomeThisMonth > 0 || netThisMonth !== 0) && (
              <span className={`ins-chip ${netThisMonth >= 0 ? 'ins-chip--in' : 'ins-chip--out'}`}>
                Net<strong>{netThisMonth > 0 ? '+' : ''}{money(netThisMonth)}</strong>
              </span>
            )}
          </div>
          {spendCats.length > 0 && (
            <>
              <p className="ins-subhead">By category</p>
              <div className="ins-hrows">
                {spendCats.map(({ category, total }, i) => (
                  <HBar
                    key={category}
                    name={category}
                    value={total}
                    max={spendCats[0]?.total || 1}
                    display={money(total)}
                    color={categoryColor(category)}
                    delay={60 + i * 45}
                  />
                ))}
              </div>
            </>
          )}
          <p className="ins-subhead">Last 6 months</p>
          <div className="ins-chart ins-chart--spend">
            {(() => {
              const maxSpend = Math.max(...spendTrend.map((x) => x.total), 0) || 1;
              return spendTrend.map(({ month, total }, i) => (
                <div key={month} className={`ins-chart__col${month === ym ? ' is-top' : ''}`} title={`${monthLabel(month)}: ${money(total)}`}>
                  <span className="ins-chart__val">{total > 0 ? money(Math.round(total)) : ''}</span>
                  <span className="ins-chart__track">
                    <span
                      className="ins-vbar"
                      style={{
                        height: `${Math.max(total > 0 ? 5 : 3, Math.round((total / maxSpend) * 100))}%`,
                        animationDelay: `${i * 45}ms`,
                      }}
                    />
                  </span>
                  <span className="ins-chart__label">{monthLabel(month)}</span>
                </div>
              ));
            })()}
          </div>
        </motion.section>
      )}

      {/* ── Life timeline ── */}
      {hasEntries && visibleTimeline.length > 0 && (
        <motion.section className="insight-card" variants={CARD}>
          <p className="insight-card__title">Life timeline</p>
          <div className="ins-timeline">
            {visibleTimeline.map((it) => {
              const Icon = KIND_ICON[it.kind];
              return (
                <button
                  key={`${it.date}-${it.kind}`}
                  type="button"
                  className="ins-timeline__row"
                  onClick={() => onSelectDate?.(it.date)}
                  title={`Open ${formatShortDate(it.date)}`}
                >
                  <Icon size={14} className="ins-timeline__icon" />
                  <span className="ins-timeline__text">{it.title}</span>
                  <span className="ins-timeline__kind">{KIND_LABEL[it.kind]}</span>
                  <span className="ins-timeline__date">{formatShortDate(it.date)}</span>
                </button>
              );
            })}
          </div>
          {hiddenTimeline > 0 && (
            <p className="ins-timeline__more">+ {hiddenTimeline} earlier milestone{hiddenTimeline === 1 ? '' : 's'}</p>
          )}
        </motion.section>
      )}
    </motion.div>
  );
}
