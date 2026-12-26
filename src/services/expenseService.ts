// ─────────────────────────────────────────────────────────────────────────────
// Expense service (0.7.9) — the ONLY module that reads/writes expenses,
// budgets and recurring templates. Mirrors todoService:
//   - Tauri: SQLite tables (ride in encrypted backups/restore).
//   - Browser dev: localStorage fallback (same shapes, keys below).
// UI sync: every mutation dispatches EXPENSES_CHANGED_EVENT on window.
// ─────────────────────────────────────────────────────────────────────────────

import type { Expense, ExpenseBudget, RecurringExpense } from '../types';
import * as db from './db';

export const EXPENSES_CHANGED_EVENT = 'anamnesis:expenses-changed';

const FB_EXPENSES  = 'anamnesis.expenses.';          // + diaryId
const FB_BUDGETS   = 'anamnesis.expense-budgets.';   // + diaryId
const FB_RECURRING = 'anamnesis.expense-recurring.'; // + diaryId

export const DEFAULT_CATEGORIES = ['food', 'transport', 'home', 'health', 'fun', 'shopping', 'other'];

function isTauri(): boolean {
  return typeof window !== 'undefined' && (window as any).__TAURI_INTERNALS__ !== undefined;
}

function emitChanged(): void {
  window.dispatchEvent(new CustomEvent(EXPENSES_CHANGED_EVENT));
}

/** Subscribe to expense mutations; returns an unsubscribe function. */
export function onExpensesChanged(handler: () => void): () => void {
  window.addEventListener(EXPENSES_CHANGED_EVENT, handler);
  return () => window.removeEventListener(EXPENSES_CHANGED_EVENT, handler);
}

// ─── Normalization (untrusted JSON: fallback storage + backup restore) ──────

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const MONTH_RE = /^\d{4}-\d{2}$/;

function cleanAmount(v: unknown): number {
  const n = typeof v === 'number' ? v : Number(v);
  if (!Number.isFinite(n) || n < 0) return 0;
  return Math.round(n * 100) / 100;
}

function cleanCategory(v: unknown): string {
  const s = typeof v === 'string' ? v.trim().toLowerCase() : '';
  return s ? s.slice(0, 40) : 'other';
}

export function normalizeExpense(raw: Record<string, unknown>, diaryId: string): Expense {
  const nowIso = new Date().toISOString();
  return {
    id:          typeof raw.id === 'string' && raw.id ? raw.id : crypto.randomUUID(),
    diaryId,
    amount:      cleanAmount(raw.amount),
    category:    cleanCategory(raw.category),
    note:        typeof raw.note === 'string' ? raw.note : '',
    date:        typeof raw.date === 'string' && DATE_RE.test(raw.date) ? raw.date : nowIso.slice(0, 10),
    kind:        raw.kind === 'income' ? 'income' : 'expense',
    recurringId: typeof raw.recurringId === 'string' ? raw.recurringId : null,
    createdAt:   typeof raw.createdAt === 'string' ? raw.createdAt : nowIso,
  };
}

export function normalizeBudget(raw: Record<string, unknown>, diaryId: string): ExpenseBudget {
  return {
    diaryId,
    category:     cleanCategory(raw.category),
    monthlyLimit: cleanAmount(raw.monthlyLimit),
  };
}

export function normalizeRecurring(raw: Record<string, unknown>, diaryId: string): RecurringExpense {
  const nowIso = new Date().toISOString();
  const day = typeof raw.dayOfMonth === 'number' ? Math.round(raw.dayOfMonth) : 1;
  return {
    id:          typeof raw.id === 'string' && raw.id ? raw.id : crypto.randomUUID(),
    diaryId,
    amount:      cleanAmount(raw.amount),
    category:    cleanCategory(raw.category),
    note:        typeof raw.note === 'string' ? raw.note : '',
    dayOfMonth:  Math.max(1, Math.min(28, day)),
    active:      raw.active !== false,
    lastApplied: typeof raw.lastApplied === 'string' && MONTH_RE.test(raw.lastApplied) ? raw.lastApplied : null,
    createdAt:   typeof raw.createdAt === 'string' ? raw.createdAt : nowIso,
  };
}

// ─── Storage backends ────────────────────────────────────────────────────────

function fbLoad<T>(key: string, normalize: (r: Record<string, unknown>) => T): T[] {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.map(normalize) : [];
  } catch {
    return [];
  }
}

function fbSave(key: string, items: unknown[]): void {
  try {
    localStorage.setItem(key, JSON.stringify(items));
  } catch (err) {
    console.error('[anamnesis/expenses] fallback save failed', err);
  }
}

async function backendListExpenses(diaryId: string): Promise<Expense[]> {
  return isTauri()
    ? db.loadExpenses(diaryId)
    : fbLoad(FB_EXPENSES + diaryId, r => normalizeExpense(r, diaryId));
}

async function backendUpsertExpenses(diaryId: string, items: Expense[]): Promise<void> {
  if (!items.length) return;
  if (isTauri()) {
    await db.upsertExpenses(items);
  } else {
    const all = fbLoad(FB_EXPENSES + diaryId, r => normalizeExpense(r, diaryId));
    const byId = new Map(all.map(x => [x.id, x]));
    for (const x of items) byId.set(x.id, x);
    fbSave(FB_EXPENSES + diaryId, [...byId.values()]);
  }
}

async function backendDeleteExpense(diaryId: string, id: string): Promise<void> {
  if (isTauri()) {
    await db.deleteExpense(id);
  } else {
    fbSave(FB_EXPENSES + diaryId,
      fbLoad(FB_EXPENSES + diaryId, r => normalizeExpense(r, diaryId)).filter(x => x.id !== id));
  }
}

async function backendListBudgets(diaryId: string): Promise<ExpenseBudget[]> {
  return isTauri()
    ? db.loadExpenseBudgets(diaryId)
    : fbLoad(FB_BUDGETS + diaryId, r => normalizeBudget(r, diaryId));
}

async function backendUpsertBudget(b: ExpenseBudget): Promise<void> {
  if (isTauri()) {
    await db.upsertExpenseBudget(b);
  } else {
    const all = fbLoad(FB_BUDGETS + b.diaryId, r => normalizeBudget(r, b.diaryId))
      .filter(x => x.category !== b.category);
    all.push(b);
    fbSave(FB_BUDGETS + b.diaryId, all);
  }
}

async function backendDeleteBudget(diaryId: string, category: string): Promise<void> {
  if (isTauri()) {
    await db.deleteExpenseBudget(diaryId, category);
  } else {
    fbSave(FB_BUDGETS + diaryId,
      fbLoad(FB_BUDGETS + diaryId, r => normalizeBudget(r, diaryId)).filter(x => x.category !== category));
  }
}

async function backendListRecurring(diaryId: string): Promise<RecurringExpense[]> {
  return isTauri()
    ? db.loadRecurringExpenses(diaryId)
    : fbLoad(FB_RECURRING + diaryId, r => normalizeRecurring(r, diaryId));
}

async function backendUpsertRecurring(r: RecurringExpense): Promise<void> {
  if (isTauri()) {
    await db.upsertRecurringExpense(r);
  } else {
    const all = fbLoad(FB_RECURRING + r.diaryId, x => normalizeRecurring(x, r.diaryId));
    const i = all.findIndex(x => x.id === r.id);
    if (i >= 0) all[i] = r; else all.push(r);
    fbSave(FB_RECURRING + r.diaryId, all);
  }
}

async function backendDeleteRecurring(diaryId: string, id: string): Promise<void> {
  if (isTauri()) {
    await db.deleteRecurringExpense(id);
  } else {
    fbSave(FB_RECURRING + diaryId,
      fbLoad(FB_RECURRING + diaryId, r => normalizeRecurring(r, diaryId)).filter(x => x.id !== id));
  }
}

// ─── Pure summary helpers (unit-tested; UI + Insights both use these) ───────

/** True for money-out rows. Income is excluded from spending/budget maths. */
export function isSpend(x: Expense): boolean {
  return x.kind !== 'income';
}

/** Sum of SPENDING in a 'YYYY-MM' month, rounded to cents (income excluded). */
export function monthTotal(expenses: Expense[], ym: string): number {
  return round2(expenses.filter(x => isSpend(x) && x.date.startsWith(ym)).reduce((s, x) => s + x.amount, 0));
}

/** Sum of INCOME in a 'YYYY-MM' month, rounded to cents. */
export function monthIncome(expenses: Expense[], ym: string): number {
  return round2(expenses.filter(x => x.kind === 'income' && x.date.startsWith(ym)).reduce((s, x) => s + x.amount, 0));
}

/** Net cash flow (income − spending) for a 'YYYY-MM' month, rounded to cents. */
export function monthNet(expenses: Expense[], ym: string): number {
  return round2(monthIncome(expenses, ym) - monthTotal(expenses, ym));
}

/** Per-category SPENDING totals for a 'YYYY-MM' month, descending (income excluded). */
export function categoryTotals(expenses: Expense[], ym: string): { category: string; total: number }[] {
  const map = new Map<string, number>();
  for (const x of expenses) {
    if (!isSpend(x) || !x.date.startsWith(ym)) continue;
    map.set(x.category, (map.get(x.category) ?? 0) + x.amount);
  }
  return [...map.entries()]
    .map(([category, total]) => ({ category, total: round2(total) }))
    .sort((a, b) => b.total - a.total);
}

/** Totals for the last `n` months ending at `ym` (inclusive), oldest first. */
export function monthlyTrend(expenses: Expense[], ym: string, n: number): { month: string; total: number }[] {
  const [y, m] = ym.split('-').map(Number);
  const out: { month: string; total: number }[] = [];
  for (let i = n - 1; i >= 0; i--) {
    const d = new Date(y, (m - 1) - i, 1);
    const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
    out.push({ month: key, total: monthTotal(expenses, key) });
  }
  return out;
}

/** Recurring templates due in `todayDate`'s month that haven't been applied
 *  yet (pure — the service wraps this with storage). */
export function dueRecurring(recurring: RecurringExpense[], todayDate: string): RecurringExpense[] {
  const ym = todayDate.slice(0, 7);
  const day = Number(todayDate.slice(8, 10));
  return recurring.filter(r =>
    r.active &&
    r.amount > 0 &&
    r.lastApplied !== ym &&
    day >= r.dayOfMonth &&
    // never apply for months before the template existed
    r.createdAt.slice(0, 7) <= ym,
  );
}

export function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

// ─── Filtering / summarising an arbitrary list (Log filters + Reports) ───────

export interface ExpenseFilter {
  start?: string;   // inclusive YYYY-MM-DD lower bound
  end?: string;     // inclusive YYYY-MM-DD upper bound
  category?: string; // exact category (lower-cased); '' / undefined = all
  text?: string;     // case-insensitive substring over note + category
  min?: number;      // minimum amount (inclusive)
  max?: number;      // maximum amount (inclusive)
  kind?: 'expense' | 'income' | 'all';
}

/** Filter a list by date range, category, free text, and amount bounds. Pure. */
export function filterExpenses(list: Expense[], f: ExpenseFilter): Expense[] {
  const text = f.text?.trim().toLowerCase() ?? '';
  const cat = f.category?.trim().toLowerCase() ?? '';
  return list.filter(x => {
    if (f.start && x.date < f.start) return false;
    if (f.end && x.date > f.end) return false;
    if (f.kind && f.kind !== 'all' && x.kind !== f.kind) return false;
    if (cat && x.category !== cat) return false;
    if (typeof f.min === 'number' && x.amount < f.min) return false;
    if (typeof f.max === 'number' && x.amount > f.max) return false;
    if (text && !(`${x.note} ${x.category}`.toLowerCase().includes(text))) return false;
    return true;
  });
}

/** Sum of the spending rows in an arbitrary list, to cents. */
export function sumSpend(list: Expense[]): number {
  return round2(list.filter(isSpend).reduce((s, x) => s + x.amount, 0));
}

/** Sum of the income rows in an arbitrary list, to cents. */
export function sumIncome(list: Expense[]): number {
  return round2(list.filter(x => x.kind === 'income').reduce((s, x) => s + x.amount, 0));
}

export interface ExpenseSummary {
  spend: number;
  income: number;
  net: number;         // income − spend
  count: number;       // number of rows
  spendDays: number;   // distinct calendar days with spending
  dailyAvgSpend: number;
  biggest: Expense | null; // largest single spending row
}

/** Roll an arbitrary list up into headline stats for the Reports tab. Pure. */
export function summarize(list: Expense[]): ExpenseSummary {
  const spends = list.filter(isSpend);
  const spend = sumSpend(list);
  const income = sumIncome(list);
  const days = new Set(spends.map(x => x.date)).size;
  const biggest = spends.reduce<Expense | null>((m, x) => (!m || x.amount > m.amount ? x : m), null);
  return {
    spend,
    income,
    net: round2(income - spend),
    count: list.length,
    spendDays: days,
    dailyAvgSpend: days ? round2(spend / days) : 0,
    biggest,
  };
}

// ─── Deterministic per-category colours (chips, budget bars, charts) ─────────

const CATEGORY_PALETTE = [
  '#e0607e', '#e08a3f', '#e0c93f', '#7bbf5a', '#3fb6a8',
  '#4a9be0', '#6b6be0', '#a463e0', '#c0567f', '#8a9b52',
  '#d08a5a', '#5a9e8a', '#7a8ad0', '#b06fb0', '#5f9e6b',
];

/** Stable colour for a category name (same input → same colour, any session). */
export function categoryColor(category: string): string {
  const key = (category || 'other').toLowerCase();
  let h = 0;
  for (let i = 0; i < key.length; i++) h = (h * 31 + key.charCodeAt(i)) >>> 0;
  return CATEGORY_PALETTE[h % CATEGORY_PALETTE.length];
}

// ─── CSV export / import ─────────────────────────────────────────────────────

const CSV_HEADER = ['date', 'kind', 'category', 'amount', 'note'];

function csvCell(s: string): string {
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** Render a list to CSV (date,kind,category,amount,note), oldest first. */
export function expensesToCsv(list: Expense[]): string {
  const rows = [CSV_HEADER.join(',')];
  for (const x of [...list].sort((a, b) => a.date.localeCompare(b.date))) {
    rows.push([x.date, x.kind, x.category, String(x.amount), x.note ?? ''].map(csvCell).join(','));
  }
  return rows.join('\r\n');
}

/** RFC-4180-ish CSV tokeniser: handles quotes, escaped quotes and CRLF/LF. */
function parseCsvRows(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inQuotes) {
      if (c === '"') {
        if (text[i + 1] === '"') { cell += '"'; i++; } else inQuotes = false;
      } else cell += c;
    } else if (c === '"') {
      inQuotes = true;
    } else if (c === ',') {
      row.push(cell); cell = '';
    } else if (c === '\n') {
      row.push(cell); rows.push(row); row = []; cell = '';
    } else if (c !== '\r') {
      cell += c;
    }
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
  return rows.filter(r => !(r.length === 1 && r[0].trim() === ''));
}

/** Best-effort date coercion to YYYY-MM-DD (ISO, slashes, and M/D/YYYY). */
function coerceCsvDate(s: string): string {
  const t = s.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(t)) return t;
  const slashed = t.replace(/\//g, '-');
  if (/^\d{4}-\d{2}-\d{2}$/.test(slashed)) return slashed;
  const m = t.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/); // assume M/D/YYYY (US)
  if (m) return `${m[3]}-${m[1].padStart(2, '0')}-${m[2].padStart(2, '0')}`;
  return t; // normalizeExpense falls back to today for anything unparseable
}

/**
 * Parse CSV text into normalised entries. Recognises a header row
 * (date/kind|type/category/amount/note|description, in any order); without one,
 * columns are read positionally as date,kind,category,amount,note. Rows with a
 * zero/blank amount are skipped. Round-trips `expensesToCsv` losslessly.
 */
export function parseExpensesCsv(text: string, diaryId: string): { expenses: Expense[]; imported: number; skipped: number } {
  const rows = parseCsvRows(text);
  if (!rows.length) return { expenses: [], imported: 0, skipped: 0 };

  const header = rows[0].map(h => h.trim().toLowerCase());
  const isHeader = header.some(h => ['date', 'amount', 'category', 'note', 'kind', 'type', 'description'].includes(h));
  let idx = { date: 0, kind: 1, category: 2, amount: 3, note: 4 };
  let dataRows = rows;
  if (isHeader) {
    const find = (...names: string[]) => {
      for (const n of names) { const i = header.indexOf(n); if (i >= 0) return i; }
      return -1;
    };
    idx = {
      date:     find('date'),
      kind:     find('kind', 'type'),
      category: find('category', 'cat'),
      amount:   find('amount', 'value', 'price'),
      note:     find('note', 'description', 'memo', 'desc'),
    };
    dataRows = rows.slice(1);
  }

  const expenses: Expense[] = [];
  let skipped = 0;
  for (const r of dataRows) {
    const at = (i: number) => (i >= 0 && i < r.length ? r[i] : '');
    const amount = Number(at(idx.amount).replace(/[^0-9.-]/g, ''));
    if (!Number.isFinite(amount) || amount === 0) { skipped++; continue; }
    const kindRaw = at(idx.kind).trim().toLowerCase();
    const isIncome = /^(income|in|credit|deposit)$/.test(kindRaw);
    expenses.push(normalizeExpense({
      amount:   Math.abs(amount),
      category: at(idx.category),
      note:     at(idx.note),
      date:     coerceCsvDate(at(idx.date)),
      kind:     isIncome ? 'income' : 'expense',
    }, diaryId));
  }
  return { expenses, imported: expenses.length, skipped };
}

// ─── Backup integration ──────────────────────────────────────────────────────

export type ExpenseBackupSlice = {
  expenses: Expense[];
  expenseBudgets: ExpenseBudget[];
  expenseRecurring: RecurringExpense[];
};

/** Everything for a diary (used by buildFullBackup). Never throws. */
export async function expensesForBackup(diaryId: string): Promise<ExpenseBackupSlice> {
  try {
    const [expenses, expenseBudgets, expenseRecurring] = await Promise.all([
      backendListExpenses(diaryId),
      backendListBudgets(diaryId),
      backendListRecurring(diaryId),
    ]);
    return { expenses, expenseBudgets, expenseRecurring };
  } catch (err) {
    console.error('[anamnesis/expenses] backup read failed', err);
    return { expenses: [], expenseBudgets: [], expenseRecurring: [] };
  }
}

/** Merge restored data: incoming wins by id (budgets: by category). */
export async function mergeFromBackup(
  diaryId: string,
  raw: { expenses?: unknown; expenseBudgets?: unknown; expenseRecurring?: unknown },
): Promise<number> {
  let merged = 0;
  const objects = (v: unknown): Record<string, unknown>[] =>
    Array.isArray(v) ? v.filter((x): x is Record<string, unknown> => !!x && typeof x === 'object') : [];

  const expenses = objects(raw.expenses).map(x => normalizeExpense(x, diaryId)).filter(x => x.amount > 0);
  if (expenses.length) {
    await backendUpsertExpenses(diaryId, expenses);
    merged += expenses.length;
  }
  for (const b of objects(raw.expenseBudgets).map(x => normalizeBudget(x, diaryId))) {
    if (b.monthlyLimit > 0) { await backendUpsertBudget(b); merged += 1; }
  }
  for (const r of objects(raw.expenseRecurring).map(x => normalizeRecurring(x, diaryId))) {
    if (r.amount > 0) { await backendUpsertRecurring(r); merged += 1; }
  }
  if (merged) emitChanged();
  return merged;
}

// ─── Public API ──────────────────────────────────────────────────────────────

export interface NewExpenseInput {
  diaryId: string;
  amount: number;
  category: string;
  note?: string;
  date?: string; // YYYY-MM-DD; defaults to today
  kind?: 'expense' | 'income'; // defaults to 'expense'
}

const recurringApplyInFlight = new Map<string, Promise<number>>();

export const expenseService = {
  async list(diaryId: string): Promise<Expense[]> {
    return backendListExpenses(diaryId);
  },

  async add(input: NewExpenseInput): Promise<Expense> {
    const nowIso = new Date().toISOString();
    const expense = normalizeExpense(
      { amount: input.amount, category: input.category, note: input.note ?? '', date: input.date, kind: input.kind ?? 'expense', createdAt: nowIso },
      input.diaryId,
    );
    await backendUpsertExpenses(input.diaryId, [expense]);
    emitChanged();
    return expense;
  },

  /** Import CSV text, upserting every valid row. Returns counts for a toast. */
  async importCsv(diaryId: string, text: string): Promise<{ imported: number; skipped: number }> {
    const { expenses, imported, skipped } = parseExpensesCsv(text, diaryId);
    if (expenses.length) {
      await backendUpsertExpenses(diaryId, expenses);
      emitChanged();
    }
    return { imported, skipped };
  },

  async update(expense: Expense): Promise<void> {
    await backendUpsertExpenses(expense.diaryId, [normalizeExpense(expense as unknown as Record<string, unknown>, expense.diaryId)]);
    emitChanged();
  },

  async remove(diaryId: string, id: string): Promise<void> {
    await backendDeleteExpense(diaryId, id);
    emitChanged();
  },

  async listBudgets(diaryId: string): Promise<ExpenseBudget[]> {
    return backendListBudgets(diaryId);
  },

  async setBudget(diaryId: string, category: string, monthlyLimit: number): Promise<void> {
    const b = normalizeBudget({ category, monthlyLimit }, diaryId);
    if (b.monthlyLimit <= 0) await backendDeleteBudget(diaryId, b.category);
    else await backendUpsertBudget(b);
    emitChanged();
  },

  async removeBudget(diaryId: string, category: string): Promise<void> {
    await backendDeleteBudget(diaryId, cleanCategory(category));
    emitChanged();
  },

  async listRecurring(diaryId: string): Promise<RecurringExpense[]> {
    return backendListRecurring(diaryId);
  },

  async addRecurring(input: { diaryId: string; amount: number; category: string; note?: string; dayOfMonth: number; createdAt?: string }): Promise<RecurringExpense> {
    const r = normalizeRecurring(
      { amount: input.amount, category: input.category, note: input.note ?? '', dayOfMonth: input.dayOfMonth, createdAt: input.createdAt },
      input.diaryId,
    );
    await backendUpsertRecurring(r);
    emitChanged();
    return r;
  },

  async updateRecurring(r: RecurringExpense): Promise<void> {
    await backendUpsertRecurring(normalizeRecurring(r as unknown as Record<string, unknown>, r.diaryId));
    emitChanged();
  },

  async removeRecurring(diaryId: string, id: string): Promise<void> {
    await backendDeleteRecurring(diaryId, id);
    emitChanged();
  },

  /**
   * Apply due recurring templates for the current month (idempotent via
   * `lastApplied`). Called when the expenses UI opens. Skipped months are NOT
   * backfilled — a diary is a record, not an accounting system.
   */
  async applyRecurring(diaryId: string, todayDate?: string): Promise<number> {
    const inFlight = recurringApplyInFlight.get(diaryId);
    if (inFlight) return inFlight;

    const run = (async () => {
      const today = todayDate ?? new Date().toISOString().slice(0, 10);
      const ym = today.slice(0, 7);
      const recurring = await backendListRecurring(diaryId);
      const due = dueRecurring(recurring, today);
      for (const r of due) {
        const date = `${ym}-${String(r.dayOfMonth).padStart(2, '0')}`;
        const expense = normalizeExpense(
          { amount: r.amount, category: r.category, note: r.note, date, recurringId: r.id },
          diaryId,
        );
        await backendUpsertExpenses(diaryId, [expense]);
        await backendUpsertRecurring({ ...r, lastApplied: ym });
      }
      if (due.length) emitChanged();
      return due.length;
    })();

    recurringApplyInFlight.set(diaryId, run);
    try {
      return await run;
    } finally {
      if (recurringApplyInFlight.get(diaryId) === run) recurringApplyInFlight.delete(diaryId);
    }
  },
};
