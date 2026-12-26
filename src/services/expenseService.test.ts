// @vitest-environment jsdom
import { describe, it, expect, beforeEach } from 'vitest';
import {
  expenseService,
  normalizeExpense,
  normalizeBudget,
  normalizeRecurring,
  monthTotal,
  monthIncome,
  monthNet,
  categoryTotals,
  monthlyTrend,
  dueRecurring,
  mergeFromBackup,
  filterExpenses,
  sumSpend,
  sumIncome,
  summarize,
  categoryColor,
  expensesToCsv,
  parseExpensesCsv,
} from './expenseService';
import type { Expense, RecurringExpense } from '../types';

// Non-Tauri environment → the service uses its localStorage fallback store,
// which exercises the same normalize/merge logic as the SQLite path.

const DIARY = 'test-diary';

beforeEach(() => {
  localStorage.clear();
});

function makeExpense(patch: Partial<Expense> = {}): Expense {
  return {
    id: crypto.randomUUID(),
    diaryId: DIARY,
    amount: 10,
    category: 'food',
    note: '',
    date: '2026-07-04',
    kind: 'expense',
    recurringId: null,
    createdAt: '2026-07-04T10:00:00Z',
    ...patch,
  };
}

describe('normalizeExpense', () => {
  it('defaults bad fields and rounds the amount to cents', () => {
    const x = normalizeExpense({ amount: '12.345', category: '  Food ', date: 'nope' }, DIARY);
    expect(x.amount).toBe(12.35);
    expect(x.category).toBe('food');
    expect(x.date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(x.diaryId).toBe(DIARY);
  });

  it('rejects negative and non-numeric amounts', () => {
    expect(normalizeExpense({ amount: -5 }, DIARY).amount).toBe(0);
    expect(normalizeExpense({ amount: 'abc' }, DIARY).amount).toBe(0);
    expect(normalizeExpense({ amount: Infinity }, DIARY).amount).toBe(0);
  });
});

describe('normalizeRecurring', () => {
  it('clamps dayOfMonth to 1–28', () => {
    expect(normalizeRecurring({ amount: 1, dayOfMonth: 31 }, DIARY).dayOfMonth).toBe(28);
    expect(normalizeRecurring({ amount: 1, dayOfMonth: 0 }, DIARY).dayOfMonth).toBe(1);
    expect(normalizeRecurring({ amount: 1 }, DIARY).dayOfMonth).toBe(1);
  });
});

describe('summaries', () => {
  const xs: Expense[] = [
    makeExpense({ amount: 10.10, category: 'food', date: '2026-07-01' }),
    makeExpense({ amount: 20.20, category: 'food', date: '2026-07-15' }),
    makeExpense({ amount: 5.5, category: 'fun', date: '2026-07-20' }),
    makeExpense({ amount: 99, category: 'food', date: '2026-06-30' }), // other month
  ];

  it('monthTotal sums only the month, to cents', () => {
    expect(monthTotal(xs, '2026-07')).toBe(35.8);
    expect(monthTotal(xs, '2026-06')).toBe(99);
    expect(monthTotal(xs, '2026-01')).toBe(0);
  });

  it('categoryTotals sorts descending within the month', () => {
    expect(categoryTotals(xs, '2026-07')).toEqual([
      { category: 'food', total: 30.3 },
      { category: 'fun', total: 5.5 },
    ]);
  });

  it('monthlyTrend spans n months ending at ym, oldest first', () => {
    const trend = monthlyTrend(xs, '2026-07', 3);
    expect(trend.map(t => t.month)).toEqual(['2026-05', '2026-06', '2026-07']);
    expect(trend[1].total).toBe(99);
    expect(trend[2].total).toBe(35.8);
  });

  it('monthlyTrend crosses year boundaries', () => {
    const trend = monthlyTrend([], '2026-01', 3);
    expect(trend.map(t => t.month)).toEqual(['2025-11', '2025-12', '2026-01']);
  });
});

describe('dueRecurring', () => {
  function rec(patch: Partial<RecurringExpense> = {}): RecurringExpense {
    return {
      id: crypto.randomUUID(),
      diaryId: DIARY,
      amount: 1200,
      category: 'home',
      note: 'rent',
      dayOfMonth: 5,
      active: true,
      lastApplied: null,
      createdAt: '2026-01-01T00:00:00Z',
      ...patch,
    };
  }

  it('is due once the day is reached and not yet applied this month', () => {
    expect(dueRecurring([rec()], '2026-07-05')).toHaveLength(1);
    expect(dueRecurring([rec()], '2026-07-04')).toHaveLength(0);           // day not reached
    expect(dueRecurring([rec({ lastApplied: '2026-07' })], '2026-07-05')).toHaveLength(0); // already applied
    expect(dueRecurring([rec({ active: false })], '2026-07-05')).toHaveLength(0);          // paused
    expect(dueRecurring([rec({ amount: 0 })], '2026-07-05')).toHaveLength(0);              // empty amount
  });

  it('never applies for months before the template existed', () => {
    expect(dueRecurring([rec({ createdAt: '2026-08-10T00:00:00Z' })], '2026-07-31')).toHaveLength(0);
  });
});

describe('expenseService (localStorage fallback)', () => {
  it('add / list / update / remove round-trip', async () => {
    const added = await expenseService.add({ diaryId: DIARY, amount: 4.2, category: 'Fun', date: '2026-07-04' });
    expect(added.category).toBe('fun');

    let list = await expenseService.list(DIARY);
    expect(list).toHaveLength(1);

    await expenseService.update({ ...list[0], amount: 5 });
    list = await expenseService.list(DIARY);
    expect(list[0].amount).toBe(5);

    await expenseService.remove(DIARY, list[0].id);
    expect(await expenseService.list(DIARY)).toHaveLength(0);
  });

  it('budgets: set, replace, remove via zero limit', async () => {
    await expenseService.setBudget(DIARY, 'food', 300);
    await expenseService.setBudget(DIARY, 'food', 350); // replace, not duplicate
    let budgets = await expenseService.listBudgets(DIARY);
    expect(budgets).toEqual([{ diaryId: DIARY, category: 'food', monthlyLimit: 350 }]);

    await expenseService.setBudget(DIARY, 'food', 0); // zero limit removes
    budgets = await expenseService.listBudgets(DIARY);
    expect(budgets).toHaveLength(0);
  });

  it('applyRecurring logs once per month, dated to dayOfMonth, idempotently', async () => {
    await expenseService.addRecurring({ diaryId: DIARY, amount: 9.99, category: 'fun', note: 'sub', dayOfMonth: 3, createdAt: '2026-07-01T00:00:00Z' });

    expect(await expenseService.applyRecurring(DIARY, '2026-07-02')).toBe(0); // not due yet
    expect(await expenseService.applyRecurring(DIARY, '2026-07-04')).toBe(1); // due
    expect(await expenseService.applyRecurring(DIARY, '2026-07-20')).toBe(0); // idempotent

    const list = await expenseService.list(DIARY);
    expect(list).toHaveLength(1);
    expect(list[0].date).toBe('2026-07-03');
    expect(list[0].recurringId).not.toBeNull();

    const recs = await expenseService.listRecurring(DIARY);
    expect(recs[0].lastApplied).toBe('2026-07');
  });

  it('mergeFromBackup restores all three shapes and skips junk', async () => {
    const n = await mergeFromBackup(DIARY, {
      expenses: [
        { id: 'x1', amount: 12, category: 'food', date: '2026-05-01' },
        { id: 'junk', amount: 0 },            // zero amount skipped
        'not-an-object',
      ],
      expenseBudgets: [{ category: 'food', monthlyLimit: 200 }],
      expenseRecurring: [{ id: 'r1', amount: 1200, category: 'home', dayOfMonth: 1 }],
    });
    expect(n).toBe(3);
    expect(await expenseService.list(DIARY)).toHaveLength(1);
    expect(await expenseService.listBudgets(DIARY)).toHaveLength(1);
    expect(await expenseService.listRecurring(DIARY)).toHaveLength(1);

    // Merging the same file again upserts by id — no duplicates.
    await mergeFromBackup(DIARY, { expenses: [{ id: 'x1', amount: 12, category: 'food', date: '2026-05-01' }] });
    expect(await expenseService.list(DIARY)).toHaveLength(1);
  });

  it('normalizeBudget lowercases and rounds', () => {
    expect(normalizeBudget({ category: ' RENT ', monthlyLimit: '100.005' }, DIARY))
      .toEqual({ diaryId: DIARY, category: 'rent', monthlyLimit: 100.01 });
  });
});

describe('income vs expense math', () => {
  const mixed: Expense[] = [
    makeExpense({ amount: 100, date: '2026-07-01', category: 'food', kind: 'expense' }),
    makeExpense({ amount: 40, date: '2026-07-02', category: 'fun', kind: 'expense' }),
    makeExpense({ amount: 1000, date: '2026-07-03', category: 'salary', kind: 'income' }),
  ];

  it('monthTotal counts only spending', () => {
    expect(monthTotal(mixed, '2026-07')).toBe(140);
  });
  it('monthIncome / monthNet track income and net flow', () => {
    expect(monthIncome(mixed, '2026-07')).toBe(1000);
    expect(monthNet(mixed, '2026-07')).toBe(860);
  });
  it('categoryTotals excludes income categories', () => {
    expect(categoryTotals(mixed, '2026-07')).toEqual([
      { category: 'food', total: 100 },
      { category: 'fun', total: 40 },
    ]);
  });
});

describe('filterExpenses / sums / summarize', () => {
  const list: Expense[] = [
    makeExpense({ amount: 5, date: '2026-07-01', category: 'food', note: 'coffee' }),
    makeExpense({ amount: 50, date: '2026-07-15', category: 'home', note: 'rent share' }),
    makeExpense({ amount: 1000, date: '2026-07-20', category: 'salary', note: 'paycheck', kind: 'income' }),
    makeExpense({ amount: 8, date: '2026-08-01', category: 'food', note: 'lunch' }),
  ];

  it('filters by range, category, text, amount bounds and kind', () => {
    expect(filterExpenses(list, { start: '2026-07-01', end: '2026-07-31' })).toHaveLength(3);
    expect(filterExpenses(list, { category: 'food' })).toHaveLength(2);
    expect(filterExpenses(list, { text: 'rent' })).toHaveLength(1);
    expect(filterExpenses(list, { min: 10 })).toHaveLength(2);   // 50 and 1000
    expect(filterExpenses(list, { max: 10 })).toHaveLength(2);   // 5 and 8
    expect(filterExpenses(list, { kind: 'income' })).toHaveLength(1);
    expect(filterExpenses(list, { kind: 'all' })).toHaveLength(4);
  });

  it('sumSpend / sumIncome split the list', () => {
    expect(sumSpend(list)).toBe(63);
    expect(sumIncome(list)).toBe(1000);
  });

  it('summarize rolls up headline stats over spending only', () => {
    const s = summarize(list);
    expect(s.spend).toBe(63);
    expect(s.income).toBe(1000);
    expect(s.net).toBe(937);
    expect(s.count).toBe(4);
    expect(s.spendDays).toBe(3);           // three distinct spend dates
    expect(s.dailyAvgSpend).toBe(21);      // 63 / 3
    expect(s.biggest?.amount).toBe(50);    // largest spend (income excluded)
  });
});

describe('categoryColor', () => {
  it('is stable, case-insensitive and a hex colour', () => {
    expect(categoryColor('food')).toBe(categoryColor('food'));
    expect(categoryColor('FOOD')).toBe(categoryColor('food'));
    expect(categoryColor('food')).toMatch(/^#[0-9a-f]{6}$/i);
  });
});

describe('CSV export / import', () => {
  const pick = (x: Expense) => ({ date: x.date, kind: x.kind, category: x.category, amount: x.amount, note: x.note });

  it('round-trips through expensesToCsv → parseExpensesCsv (incl. quoted commas)', () => {
    const xs: Expense[] = [
      makeExpense({ amount: 12.5, date: '2026-07-01', category: 'food', note: 'lunch, tip', kind: 'expense' }),
      makeExpense({ amount: 1000, date: '2026-07-05', category: 'salary', note: 'july', kind: 'income' }),
    ];
    const { expenses, imported, skipped } = parseExpensesCsv(expensesToCsv(xs), DIARY);
    expect(imported).toBe(2);
    expect(skipped).toBe(0);
    expect(expenses.map(pick)).toEqual(xs.map(pick));
  });

  it('reads positional rows without a header and skips zero amounts', () => {
    const { expenses, imported, skipped } = parseExpensesCsv(
      '2026-07-02,income,pay,1000,salary\n2026-07-03,expense,food,0,skip',
      DIARY,
    );
    expect(imported).toBe(1);
    expect(skipped).toBe(1);
    expect(expenses[0].kind).toBe('income');
  });

  it('maps reordered header columns and defaults kind to expense', () => {
    const { expenses } = parseExpensesCsv('amount,category,date\n9.99,fun,2026-07-04', DIARY);
    expect(expenses[0]).toMatchObject({ amount: 9.99, category: 'fun', date: '2026-07-04', kind: 'expense' });
  });

  it('treats a negative amount with no kind column as an expense (abs value)', () => {
    const { expenses } = parseExpensesCsv('date,amount\n2026-07-04,-15', DIARY);
    expect(expenses[0]).toMatchObject({ amount: 15, kind: 'expense' });
  });

  it('importCsv upserts valid rows into the store', async () => {
    const res = await expenseService.importCsv(DIARY, 'date,kind,category,amount,note\n2026-07-01,expense,food,10,x');
    expect(res.imported).toBe(1);
    expect(await expenseService.list(DIARY)).toHaveLength(1);
  });
});
