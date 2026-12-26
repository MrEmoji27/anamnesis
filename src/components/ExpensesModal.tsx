// ─────────────────────────────────────────────────────────────────────────────
// Expense tracker · v0.7.9 — standalone modal, same chrome as the Planner.
// Four tabs:
//   Log       — income + expense entries, range picker (month/year/all/custom),
//               live search / category / amount filters, sorting, CSV in/out.
//   Reports   — headline stats, spend-vs-income trend, category breakdown.
//   Budgets   — per-category monthly limits with progress.
//   Recurring — monthly templates, applied on open.
// Storage lives entirely in expenseService (SQLite / localStorage fallback);
// every mutation re-broadcasts via onExpensesChanged so the UI stays reactive.
// ─────────────────────────────────────────────────────────────────────────────

import { useEffect, useMemo, useRef, useState } from 'react';
import {
  X, ChevronLeft, ChevronRight, Trash2, Pencil, Plus, Repeat, PiggyBank,
  ReceiptText, BarChart3, Download, Upload, Search,
} from 'lucide-react';
import { useChronicleStore } from '../hooks/useChronicleStore';
import {
  expenseService, onExpensesChanged, monthlyTrend, monthIncome, categoryTotals,
  filterExpenses, sumSpend, sumIncome, summarize, categoryColor, round2,
  expensesToCsv, DEFAULT_CATEGORIES,
} from '../services/expenseService';
import type { Expense, ExpenseBudget, RecurringExpense } from '../types';
import { EXPENSE_CURRENCY_KEY, loadExpenseCurrency, formatMoney } from '../utils/expenseFormat';
import { downloadText } from '../services/download';

type Props = { open: boolean; onClose: () => void };
type Tab = 'log' | 'reports' | 'budgets' | 'recurring';
type RangeMode = 'month' | 'year' | 'all' | 'custom';
type SortBy = 'date-desc' | 'date-asc' | 'amount-desc' | 'amount-asc';
type EntryKind = 'expense' | 'income';

const CURRENCIES = ['USD', 'EUR', 'GBP', 'JPY', 'NGN', 'INR', 'CAD', 'AUD'];

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

function ymOf(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
}
function shiftYm(ym: string, delta: number): string {
  const [y, m] = ym.split('-').map(Number);
  return ymOf(new Date(y, m - 1 + delta, 1));
}
function ymLabel(ym: string): string {
  const [y, m] = ym.split('-');
  return `${MONTHS[Number(m) - 1] ?? m} ${y}`;
}
function shortMonth(ym: string): string {
  const [, m] = ym.split('-');
  return (MONTHS[Number(m) - 1] ?? m).slice(0, 3);
}
function lastDayOfMonth(ym: string): string {
  const [y, m] = ym.split('-').map(Number);
  return `${ym}-${String(new Date(y, m, 0).getDate()).padStart(2, '0')}`;
}
function todayIso(): string {
  return new Date().toISOString().slice(0, 10);
}

export function ExpensesModal({ open, onClose }: Props) {
  const currentDiaryId = useChronicleStore(s => s.currentDiaryId);

  const [tab, setTab] = useState<Tab>('log');

  // ── Data ───────────────────────────────────────────────────────────────────
  const [expenses, setExpenses] = useState<Expense[]>([]);
  const [budgets, setBudgets] = useState<ExpenseBudget[]>([]);
  const [recurring, setRecurring] = useState<RecurringExpense[]>([]);
  const [currency, setCurrency] = useState(loadExpenseCurrency);

  // ── Range selection ──────────────────────────────────────────────────────
  const [rangeMode, setRangeMode] = useState<RangeMode>('month');
  const [ym, setYm] = useState(() => ymOf(new Date()));
  const [year, setYear] = useState(() => String(new Date().getFullYear()));
  const [customStart, setCustomStart] = useState(() => `${ymOf(new Date())}-01`);
  const [customEnd, setCustomEnd] = useState(todayIso);

  // ── Log filters ────────────────────────────────────────────────────────────
  const [search, setSearch] = useState('');
  const [filterCategory, setFilterCategory] = useState('');
  const [sortBy, setSortBy] = useState<SortBy>('date-desc');
  const [minAmt, setMinAmt] = useState('');
  const [maxAmt, setMaxAmt] = useState('');
  const [showFilters, setShowFilters] = useState(false);

  // ── Add / edit form (Log) ───────────────────────────────────────────────────
  const [editingId, setEditingId] = useState<string | null>(null);
  const [entryKind, setEntryKind] = useState<EntryKind>('expense');
  const [amount, setAmount] = useState('');
  const [category, setCategory] = useState('food');
  const [note, setNote] = useState('');
  const [date, setDate] = useState(todayIso);

  // ── Budgets / recurring forms ───────────────────────────────────────────────
  const [budgetCategory, setBudgetCategory] = useState('food');
  const [budgetLimit, setBudgetLimit] = useState('');
  const [recAmount, setRecAmount] = useState('');
  const [recCategory, setRecCategory] = useState('home');
  const [recNote, setRecNote] = useState('');
  const [recDay, setRecDay] = useState('1');

  const [csvMsg, setCsvMsg] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  // v0.7.9 — visible feedback for invalid form input (was silently ignored).
  const [formError, setFormError] = useState<string | null>(null);
  // v0.7.9 — focus trap + initial focus (a11y).
  const modalRef = useRef<HTMLDivElement>(null);
  const closeBtnRef = useRef<HTMLButtonElement>(null);
  // Keep a live reference to onClose so the focus/escape effect below only
  // depends on `open` (onClose's identity changes every App render).
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  const money = useMemo(() => (n: number) => formatMoney(n, currency), [currency]);

  const reload = async () => {
    const [xs, bs, rs] = await Promise.all([
      expenseService.list(currentDiaryId),
      expenseService.listBudgets(currentDiaryId),
      expenseService.listRecurring(currentDiaryId),
    ]);
    setExpenses(xs);
    setBudgets(bs);
    setRecurring(rs);
  };

  // Apply due recurring templates first, then load. Re-subscribe so any mutation
  // (including CSV import) refreshes every open view.
  useEffect(() => {
    if (!open) return;
    void expenseService.applyRecurring(currentDiaryId).then(reload);
    return onExpensesChanged(() => { void reload(); });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, currentDiaryId]);

  // Escape closes; plus a v0.7.9 focus trap so keyboard users can't tab behind
  // the overlay, and initial focus moves into the dialog on open.
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onCloseRef.current(); };
    window.addEventListener('keydown', onKey);

    // Move focus into the dialog (prefer the close button).
    closeBtnRef.current?.focus();

    const node = modalRef.current;
    if (node) {
      const onTab = (e: KeyboardEvent) => {
        if (e.key !== 'Tab') return;
        const focusables = Array.from(
          node.querySelectorAll<HTMLElement>('button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'),
        ).filter(el => el.offsetParent !== null);
        if (focusables.length === 0) return;
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
        else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
      };
      document.addEventListener('keydown', onTab);
      // Restore focus to whatever opened the modal on close.
      const prevActive = document.activeElement as HTMLElement | null;
      return () => {
        window.removeEventListener('keydown', onKey);
        document.removeEventListener('keydown', onTab);
        prevActive?.focus?.();
      };
    }
    return () => window.removeEventListener('keydown', onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  // Auto-dismiss the CSV toast.
  useEffect(() => {
    if (!csvMsg) return;
    const t = setTimeout(() => setCsvMsg(null), 4000);
    return () => clearTimeout(t);
  }, [csvMsg]);

  const pickCurrency = (c: string) => {
    setCurrency(c);
    try { localStorage.setItem(EXPENSE_CURRENCY_KEY, c); } catch { /* ignore */ }
  };

  const knownCategories = useMemo(() => {
    const set = new Set(DEFAULT_CATEGORIES);
    expenses.forEach(x => set.add(x.category));
    budgets.forEach(b => set.add(b.category));
    recurring.forEach(r => set.add(r.category));
    return [...set].sort();
  }, [expenses, budgets, recurring]);

  // ── Current range → [start, end] (inclusive, undefined = open) ──────────────
  const range = useMemo(() => {
    switch (rangeMode) {
      case 'year':
        return { start: `${year}-01-01`, end: `${year}-12-31`, label: year };
      case 'all':
        return { start: undefined as string | undefined, end: undefined as string | undefined, label: 'All time' };
      case 'custom': {
        const s = customStart || undefined;
        const e = customEnd || undefined;
        // Tolerate reversed inputs.
        if (s && e && s > e) return { start: e, end: s, label: `${e} → ${s}` };
        return { start: s, end: e, label: `${s ?? '…'} → ${e ?? '…'}` };
      }
      default:
        return { start: `${ym}-01`, end: lastDayOfMonth(ym), label: ymLabel(ym) };
    }
  }, [rangeMode, ym, year, customStart, customEnd]);

  const rangeExpenses = useMemo(
    () => filterExpenses(expenses, { start: range.start, end: range.end }),
    [expenses, range.start, range.end],
  );

  const visible = useMemo(() => {
    const min = minAmt.trim() && Number.isFinite(Number(minAmt)) ? Number(minAmt) : undefined;
    const max = maxAmt.trim() && Number.isFinite(Number(maxAmt)) ? Number(maxAmt) : undefined;
    const list = filterExpenses(rangeExpenses, { text: search, category: filterCategory, min, max });
    const arr = [...list];
    switch (sortBy) {
      case 'date-asc':   arr.sort((a, b) => a.date.localeCompare(b.date) || a.createdAt.localeCompare(b.createdAt)); break;
      case 'amount-desc': arr.sort((a, b) => b.amount - a.amount); break;
      case 'amount-asc':  arr.sort((a, b) => a.amount - b.amount); break;
      default:           arr.sort((a, b) => b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt));
    }
    return arr;
  }, [rangeExpenses, search, filterCategory, minAmt, maxAmt, sortBy]);

  const viewSpend = useMemo(() => sumSpend(visible), [visible]);
  const viewIncome = useMemo(() => sumIncome(visible), [visible]);
  const viewNet = round2(viewIncome - viewSpend);
  const filtersActive = search.trim() !== '' || filterCategory !== '' || minAmt.trim() !== '' || maxAmt.trim() !== '';

  // Budgets are inherently monthly → always evaluated against `ym`.
  const byCategoryMonth = useMemo(() => categoryTotals(expenses, ym), [expenses, ym]);

  // Keep the add-form date inside the month being viewed (month mode only).
  useEffect(() => {
    if (editingId || rangeMode !== 'month') return;
    setDate(ym === ymOf(new Date()) ? todayIso() : `${ym}-01`);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ym, rangeMode]);

  const resetForm = () => {
    setEditingId(null);
    setEntryKind('expense');
    setAmount('');
    setNote('');
    setFormError(null);
    setDate(rangeMode === 'month' && ym !== ymOf(new Date()) ? `${ym}-01` : todayIso());
  };

  const submitExpense = async (e: React.FormEvent) => {
    e.preventDefault();
    const value = round2(Number(amount));
    if (!Number.isFinite(value) || value <= 0) {
      setFormError('Enter an amount greater than zero before adding.');
      return;
    }
    setFormError(null);
    if (editingId) {
      const existing = expenses.find(x => x.id === editingId);
      if (existing) {
        await expenseService.update({ ...existing, amount: value, category, note: note.trim(), date, kind: entryKind });
      }
    } else {
      await expenseService.add({ diaryId: currentDiaryId, amount: value, category, note: note.trim(), date, kind: entryKind });
    }
    resetForm();
  };

  const startEdit = (x: Expense) => {
    setEditingId(x.id);
    setEntryKind(x.kind);
    setAmount(String(x.amount));
    setCategory(x.category);
    setNote(x.note);
    setDate(x.date);
    setFormError(null);
    setTab('log');
  };

  const submitBudget = async (e: React.FormEvent) => {
    e.preventDefault();
    const limit = round2(Number(budgetLimit));
    if (!Number.isFinite(limit) || limit <= 0) {
      setFormError('Enter a monthly limit greater than zero.');
      return;
    }
    setFormError(null);
    await expenseService.setBudget(currentDiaryId, budgetCategory, limit);
    setBudgetLimit('');
  };

  const submitRecurring = async (e: React.FormEvent) => {
    e.preventDefault();
    const value = round2(Number(recAmount));
    const day = Math.max(1, Math.min(28, Math.round(Number(recDay)) || 1));
    if (!Number.isFinite(value) || value <= 0) {
      setFormError('Enter a recurring amount greater than zero.');
      return;
    }
    setFormError(null);
    await expenseService.addRecurring({ diaryId: currentDiaryId, amount: value, category: recCategory, note: recNote.trim(), dayOfMonth: day });
    setRecAmount('');
    setRecNote('');
  };

  // ── CSV ─────────────────────────────────────────────────────────────────────
  const exportCsv = () => {
    if (!visible.length) { setCsvMsg('Nothing to export in this view.'); return; }
    const safe = range.label.replace(/[^a-zA-Z0-9_-]+/g, '-').replace(/^-+|-+$/g, '') || 'all';
    downloadText(expensesToCsv(visible), `anamnesis-expenses-${safe}.csv`, 'text/csv');
    setCsvMsg(`Exported ${visible.length} row${visible.length !== 1 ? 's' : ''}.`);
  };

  const importCsv = () => fileRef.current?.click();

  const onFilePicked = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = ''; // allow re-picking the same file
    if (!file) return;
    try {
      const text = await file.text();
      const { imported, skipped } = await expenseService.importCsv(currentDiaryId, text);
      setCsvMsg(imported ? `Imported ${imported} row${imported !== 1 ? 's' : ''}${skipped ? `, skipped ${skipped}` : ''}.` : 'No valid rows found in that file.');
    } catch {
      setCsvMsg('Could not read that file.');
    }
  };

  if (!open) return null;

  const rangeTabs: { id: RangeMode; label: string }[] = [
    { id: 'month', label: 'Month' },
    { id: 'year', label: 'Year' },
    { id: 'all', label: 'All' },
    { id: 'custom', label: 'Custom' },
  ];

  // v0.7.9 — ARIA tabs: roving tabindex + arrow-key navigation.
  const TAB_ICON: Record<Tab, typeof ReceiptText> = { log: ReceiptText, reports: BarChart3, budgets: PiggyBank, recurring: Repeat };
  const TAB_LABEL: Record<Tab, string> = { log: 'Log', reports: 'Reports', budgets: 'Budgets', recurring: 'Recurring' };
  const TABS: Tab[] = ['log', 'reports', 'budgets', 'recurring'];
  const setTabWithReset = (id: Tab) => { setFormError(null); setTab(id); };
  const onTabsKeyDown = (e: React.KeyboardEvent) => {
    const idx = TABS.indexOf(tab);
    let next: Tab | null = null;
    if (e.key === 'ArrowRight') next = TABS[(idx + 1) % TABS.length];
    else if (e.key === 'ArrowLeft') next = TABS[(idx - 1 + TABS.length) % TABS.length];
    else if (e.key === 'Home') next = TABS[0];
    else if (e.key === 'End') next = TABS[TABS.length - 1];
    if (next) { e.preventDefault(); setTabWithReset(next); }
  };

  // Range picker — same roving-tabindex + arrow-key semantics as the main tabs.
  const onRangeKeyDown = (e: React.KeyboardEvent) => {
    const idx = rangeTabs.findIndex(r => r.id === rangeMode);
    let next: RangeMode | null = null;
    if (e.key === 'ArrowRight') next = rangeTabs[(idx + 1) % rangeTabs.length].id;
    else if (e.key === 'ArrowLeft') next = rangeTabs[(idx - 1 + rangeTabs.length) % rangeTabs.length].id;
    else if (e.key === 'Home') next = rangeTabs[0].id;
    else if (e.key === 'End') next = rangeTabs[rangeTabs.length - 1].id;
    if (next) { e.preventDefault(); setRangeMode(next); }
  };

  return (
    <div
      className="settings-overlay"
      role="dialog"
      aria-modal="true"
      aria-label="Expenses"
      onClick={e => { if (e.target === e.currentTarget) onClose(); }}
    >
      <div
        ref={modalRef}
        tabIndex={-1}
        className="settings-modal settings-modal--wide expenses-modal"
        onClick={e => e.stopPropagation()}
        style={{ borderRadius: 12, maxHeight: 'min(860px, calc(100dvh - 40px))', width: 'min(780px, calc(100vw - 24px))' }}
      >
        <div className="settings-modal__header">
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <h2>Expenses</h2>
            <select
              className="expenses-currency"
              value={currency}
              onChange={e => pickCurrency(e.target.value)}
              aria-label="Currency"
              title="Currency (display only)"
            >
              {CURRENCIES.map(c => <option key={c} value={c}>{c}</option>)}
            </select>
          </div>
          <button ref={closeBtnRef} className="icon-button" type="button" onClick={onClose} aria-label="Close expenses"><X size={16} /></button>
        </div>

        <div className="expenses-tabs" role="tablist" aria-label="Expense tracker sections" onKeyDown={onTabsKeyDown}>
          {TABS.map(id => {
            const Icon = TAB_ICON[id];
            return (
              <button
                key={id}
                type="button"
                role="tab"
                id={`expenses-tab-${id}`}
                aria-selected={tab === id}
                aria-controls={`expenses-panel-${id}`}
                tabIndex={tab === id ? 0 : -1}
                className={`expenses-tab${tab === id ? ' is-active' : ''}`}
                onClick={() => setTabWithReset(id)}
              >
                <Icon size={13} /> {TAB_LABEL[id]}
              </button>
            );
          })}
        </div>

        {/* One shared datalist for every tab's category input. */}
        <datalist id="expense-categories">
          {knownCategories.map(c => <option key={c} value={c} />)}
        </datalist>

        <input
          ref={fileRef}
          type="file"
          accept=".csv,text/csv,text/plain"
          style={{ display: 'none' }}
          onChange={onFilePicked}
        />

        <div className="settings-modal__body expenses-body" style={{ padding: '14px 22px 20px', display: 'flex', flexDirection: 'column', gap: 14, overflowY: 'auto', borderTop: '1px solid var(--border)' }}>

          {/* v0.7.9, visible feedback for invalid form input. */}
          {formError && <div className="expenses-error" role="alert">{formError}</div>}

          {/* Range bar, shared by Log & Reports. */}
          {(tab === 'log' || tab === 'reports') && (
            <div className="expenses-rangebar">
              <div className="expenses-segmented" role="tablist" aria-label="Date range" onKeyDown={onRangeKeyDown}>
                {rangeTabs.map(r => (
                  <button
                    key={r.id}
                    type="button"
                    role="tab"
                    aria-selected={rangeMode === r.id}
                    tabIndex={rangeMode === r.id ? 0 : -1}
                    className={`expenses-seg${rangeMode === r.id ? ' is-active' : ''}`}
                    onClick={() => setRangeMode(r.id)}
                  >
                    {r.label}
                  </button>
                ))}
              </div>

              {rangeMode === 'month' && (
                <div className="expenses-navctl">
                  <button className="icon-button subtle" type="button" onClick={() => setYm(shiftYm(ym, -1))} aria-label="Previous month"><ChevronLeft size={15} /></button>
                  <span className="expenses-navctl__label">{ymLabel(ym)}</span>
                  <button className="icon-button subtle" type="button" onClick={() => setYm(shiftYm(ym, 1))} aria-label="Next month"><ChevronRight size={15} /></button>
                </div>
              )}
              {rangeMode === 'year' && (
                <div className="expenses-navctl">
                  <button className="icon-button subtle" type="button" onClick={() => setYear(String(Number(year) - 1))} aria-label="Previous year"><ChevronLeft size={15} /></button>
                  <span className="expenses-navctl__label">{year}</span>
                  <button className="icon-button subtle" type="button" onClick={() => setYear(String(Number(year) + 1))} aria-label="Next year"><ChevronRight size={15} /></button>
                </div>
              )}
              {rangeMode === 'custom' && (
                <div className="expenses-navctl expenses-navctl--custom">
                  <input className="expenses-input" type="date" value={customStart} max={customEnd || undefined} onChange={e => setCustomStart(e.target.value)} aria-label="Start date" />
                  <span className="expenses-navctl__dash">→</span>
                  <input className="expenses-input" type="date" value={customEnd} min={customStart || undefined} onChange={e => setCustomEnd(e.target.value)} aria-label="End date" />
                </div>
              )}
              {rangeMode === 'all' && <span className="expenses-navctl__label" style={{ marginLeft: 'auto', opacity: 0.7 }}>All time</span>}
            </div>
          )}

          {/* Summary bar, reflects exactly what's shown. */}
          {(tab === 'log' || tab === 'reports') && (
            <div className="expenses-summary">
              <div className="expenses-summary__cell">
                <span className="expenses-summary__k">Spent</span>
                <span className="expenses-summary__v is-spend">{money(viewSpend)}</span>
              </div>
              <div className="expenses-summary__cell">
                <span className="expenses-summary__k">Income</span>
                <span className="expenses-summary__v is-income">{money(viewIncome)}</span>
              </div>
              <div className="expenses-summary__cell">
                <span className="expenses-summary__k">Net</span>
                <span className={`expenses-summary__v${viewNet < 0 ? ' is-negative' : ' is-income'}`}>{viewNet < 0 ? `−${money(Math.abs(viewNet))}` : money(viewNet)}</span>
              </div>
            </div>
          )}

          {/* ─── LOG ─────────────────────────────────────────────────────── */}
          {tab === 'log' && (
            <div role="tabpanel" id="expenses-panel-log" aria-labelledby="expenses-tab-log" className="expenses-panel">
              <form className="expenses-form" onSubmit={submitExpense}>
                <div className="expenses-kindtoggle" role="group" aria-label="Entry type">
                  <button type="button" className={`expenses-kindbtn${entryKind === 'expense' ? ' is-active is-spend' : ''}`} onClick={() => setEntryKind('expense')} aria-pressed={entryKind === 'expense'}>Expense</button>
                  <button type="button" className={`expenses-kindbtn${entryKind === 'income' ? ' is-active is-income' : ''}`} onClick={() => setEntryKind('income')} aria-pressed={entryKind === 'income'}>Income</button>
                </div>
                <input
                  className="expenses-input expenses-input--amount"
                  type="number" step="0.01" min="0" inputMode="decimal"
                  placeholder="0.00" value={amount}
                  onChange={e => { setAmount(e.target.value); setFormError(null); }}
                  aria-label="Amount" required
                />
                <input
                  className="expenses-input"
                  list="expense-categories" value={category}
                  onChange={e => setCategory(e.target.value)}
                  aria-label="Category" placeholder="category"
                />
                <input
                  className="expenses-input expenses-input--note"
                  value={note} onChange={e => setNote(e.target.value)}
                  placeholder="note (optional)" aria-label="Note"
                />
                <input
                  className="expenses-input"
                  type="date" value={date}
                  onChange={e => setDate(e.target.value)}
                  aria-label="Date" required
                />
                <button className="export-btn expenses-submit" type="submit">
                  {editingId ? <Pencil size={13} /> : <Plus size={13} />} {editingId ? 'Save' : 'Add'}
                </button>
                {editingId && (
                  <button className="export-btn" type="button" onClick={resetForm}>Cancel</button>
                )}
              </form>

              {/* Filter / tools row */}
              <div className="expenses-toolrow">
                <div className="expenses-searchwrap">
                  <Search size={13} className="expenses-searchicon" />
                  <input
                    className="expenses-input expenses-search"
                    value={search}
                    onChange={e => setSearch(e.target.value)}
                    placeholder="Search notes & categories…"
                    aria-label="Search"
                  />
                </div>
                <button
                  type="button"
                  className={`export-btn expenses-toolbtn${showFilters || filtersActive ? ' is-active' : ''}`}
                  onClick={() => setShowFilters(v => !v)}
                  aria-expanded={showFilters}
                >
                  Filters{filtersActive ? ' •' : ''}
                </button>
                <button type="button" className="export-btn expenses-toolbtn" onClick={exportCsv} title="Export current view to CSV"><Download size={13} /> CSV</button>
                <button type="button" className="export-btn expenses-toolbtn" onClick={importCsv} title="Import expenses from a CSV file"><Upload size={13} /> Import</button>
              </div>

              {showFilters && (
                <div className="expenses-filters">
                  <label className="expenses-filterfield">
                    <span>Category</span>
                    <select className="expenses-input" value={filterCategory} onChange={e => setFilterCategory(e.target.value)} aria-label="Filter by category">
                      <option value="">All</option>
                      {knownCategories.map(c => <option key={c} value={c}>{c}</option>)}
                    </select>
                  </label>
                  <label className="expenses-filterfield">
                    <span>Sort</span>
                    <select className="expenses-input" value={sortBy} onChange={e => setSortBy(e.target.value as SortBy)} aria-label="Sort by">
                      <option value="date-desc">Newest first</option>
                      <option value="date-asc">Oldest first</option>
                      <option value="amount-desc">Amount: high → low</option>
                      <option value="amount-asc">Amount: low → high</option>
                    </select>
                  </label>
                  <label className="expenses-filterfield">
                    <span>Min</span>
                    <input className="expenses-input expenses-input--day" type="number" step="0.01" min="0" inputMode="decimal" value={minAmt} onChange={e => setMinAmt(e.target.value)} placeholder="0" aria-label="Minimum amount" />
                  </label>
                  <label className="expenses-filterfield">
                    <span>Max</span>
                    <input className="expenses-input expenses-input--day" type="number" step="0.01" min="0" inputMode="decimal" value={maxAmt} onChange={e => setMaxAmt(e.target.value)} placeholder="∞" aria-label="Maximum amount" />
                  </label>
                  {filtersActive && (
                    <button type="button" className="export-btn expenses-toolbtn" onClick={() => { setSearch(''); setFilterCategory(''); setMinAmt(''); setMaxAmt(''); }}>Clear</button>
                  )}
                </div>
              )}

              {csvMsg && <div className="expenses-toast" role="status">{csvMsg}</div>}

              <div className="expenses-list">
                {visible.length === 0 && (
                  <p className="expenses-empty">
                    {filtersActive ? 'No entries match these filters.' : 'Nothing logged for this range yet.'}
                  </p>
                )}
                {visible.map(x => (
                  <div key={x.id} className={`expenses-row${x.id === editingId ? ' is-editing' : ''}${x.kind === 'income' ? ' is-income' : ''}`}>
                    <span className="expenses-row__date" title={x.date}>{x.date.slice(5)}</span>
                    <span className="expenses-row__catdot" style={{ background: categoryColor(x.category) }} aria-hidden="true" />
                    <span className="expenses-row__category" style={{ '--cat-color': categoryColor(x.category) } as React.CSSProperties}>{x.category}</span>
                    <span className="expenses-row__note" title={x.note}>
                      {x.note}{x.recurringId ? <em title="Logged automatically from a recurring expense"> · recurring</em> : null}
                    </span>
                    <span className={`expenses-row__amount${x.kind === 'income' ? ' is-income' : ''}`}>
                      {x.kind === 'income' ? '+' : ''}{money(x.amount)}
                    </span>
                    <button className="icon-button subtle" type="button" onClick={() => startEdit(x)} aria-label="Edit entry"><Pencil size={13} /></button>
                    <button className="icon-button subtle" type="button" onClick={() => { if (window.confirm('Delete this entry? This cannot be undone.')) void expenseService.remove(currentDiaryId, x.id); }} aria-label="Delete entry"><Trash2 size={13} /></button>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* ─── REPORTS ─────────────────────────────────────────────────── */}
          {tab === 'reports' && (
            <div role="tabpanel" id="expenses-panel-reports" aria-labelledby="expenses-tab-reports" className="expenses-panel">
              {/* v0.7.9, month anchor is now always visible + adjustable here,
                  so the trend is never silently pinned to a hidden month. */}
              <div className="expenses-rangebar">
                <span className="expenses-navctl__label" style={{ marginLeft: 'auto' }}>Reporting month</span>
                <div className="expenses-navctl">
                  <button className="icon-button subtle" type="button" onClick={() => setYm(shiftYm(ym, -1))} aria-label="Previous report month"><ChevronLeft size={15} /></button>
                  <span className="expenses-navctl__label">{ymLabel(ym)}</span>
                  <button className="icon-button subtle" type="button" onClick={() => setYm(shiftYm(ym, 1))} aria-label="Next report month"><ChevronRight size={15} /></button>
                </div>
              </div>
              <ReportsView
                rangeExpenses={rangeExpenses}
                expenses={expenses}
                ym={ym}
                money={money}
              />
            </div>
          )}

          {/* ─── BUDGETS ─────────────────────────────────────────────────── */}
          {tab === 'budgets' && (
            <div role="tabpanel" id="expenses-panel-budgets" aria-labelledby="expenses-tab-budgets" className="expenses-panel">
              <form className="expenses-form" onSubmit={submitBudget}>
                <input
                  className="expenses-input" list="expense-categories"
                  value={budgetCategory} onChange={e => setBudgetCategory(e.target.value)}
                  aria-label="Budget category" placeholder="category"
                />
                <input
                  className="expenses-input expenses-input--amount"
                  type="number" step="0.01" min="0" inputMode="decimal"
                  placeholder="monthly limit" value={budgetLimit}
                  onChange={e => { setBudgetLimit(e.target.value); setFormError(null); }}
                  aria-label="Monthly limit" required
                />
                <button className="export-btn" type="submit"><Plus size={13} /> Set limit</button>
              </form>

              {/* v0.7.9, month anchor for budget usage is now adjustable here. */}
              <div className="expenses-rangebar">
                <span className="expenses-navctl__label" style={{ marginLeft: 'auto' }}>Budget month</span>
                <div className="expenses-navctl">
                  <button className="icon-button subtle" type="button" onClick={() => setYm(shiftYm(ym, -1))} aria-label="Previous budget month"><ChevronLeft size={15} /></button>
                  <span className="expenses-navctl__label">{ymLabel(ym)}</span>
                  <button className="icon-button subtle" type="button" onClick={() => setYm(shiftYm(ym, 1))} aria-label="Next budget month"><ChevronRight size={15} /></button>
                </div>
              </div>

              {budgets.length === 0 && <p className="expenses-empty">No budgets yet, set a monthly limit per category above.</p>}
              <div className="expenses-list">
                {budgets.map(b => {
                  const used = byCategoryMonth.find(c => c.category === b.category)?.total ?? 0;
                  const pct = b.monthlyLimit > 0 ? Math.round((used / b.monthlyLimit) * 100) : 0;
                  const over = used > b.monthlyLimit;
                  const barPct = Math.min(100, pct);
                  const color = categoryColor(b.category);
                  return (
                    <div key={b.category} className="expenses-budget">
                      <div className="expenses-budget__head">
                        <span className="expenses-row__catdot" style={{ background: color }} aria-hidden="true" />
                        <span className="expenses-row__category" style={{ '--cat-color': color } as React.CSSProperties}>{b.category}</span>
                        <span className={`expenses-budget__nums${over ? ' is-over' : ''}`}>
                          {money(used)} / {money(b.monthlyLimit)}
                          <span className={`expenses-budget__pct${over ? ' is-over' : ''}`}>{over ? 'over · ' : ''}{pct}%</span>
                        </span>
                        <button className="icon-button subtle" type="button" onClick={() => { if (window.confirm(`Remove the ${b.category} budget? This cannot be undone.`)) void expenseService.removeBudget(currentDiaryId, b.category); }} aria-label={`Remove ${b.category} budget`}>
                          <Trash2 size={13} />
                        </button>
                      </div>
                      <div className="expenses-budget__bar">
                        <div className={`expenses-budget__fill${over ? ' is-over' : ''}`} style={{ width: `${barPct}%`, background: over ? undefined : color }} />
                      </div>
                    </div>
                  );
                })}
              </div>
              <p className="expenses-empty" style={{ marginTop: 2 }}>Usage shown for {ymLabel(ym)}, adjust the month above.</p>
            </div>
          )}

          {/* ─── RECURRING ───────────────────────────────────────────────── */}
          {tab === 'recurring' && (
            <div role="tabpanel" id="expenses-panel-recurring" aria-labelledby="expenses-tab-recurring" className="expenses-panel">
              <form className="expenses-form" onSubmit={submitRecurring}>
                <input
                  className="expenses-input expenses-input--amount"
                  type="number" step="0.01" min="0" inputMode="decimal"
                  placeholder="0.00" value={recAmount}
                  onChange={e => { setRecAmount(e.target.value); setFormError(null); }}
                  aria-label="Recurring amount" required
                />
                <input
                  className="expenses-input" list="expense-categories"
                  value={recCategory} onChange={e => setRecCategory(e.target.value)}
                  aria-label="Recurring category" placeholder="category"
                />
                <input
                  className="expenses-input expenses-input--note"
                  value={recNote} onChange={e => setRecNote(e.target.value)}
                  placeholder="note (e.g. rent)" aria-label="Recurring note"
                />
                <label className="expenses-daylabel">
                  day
                  <input
                    className="expenses-input expenses-input--day"
                    type="number" min="1" max="28" value={recDay}
                    onChange={e => setRecDay(e.target.value)}
                    onBlur={() => setRecDay(String(Math.max(1, Math.min(28, Math.round(Number(recDay)) || 1))))}
                    aria-label="Day of month"
                  />
                </label>
                <button className="export-btn" type="submit"><Plus size={13} /> Add</button>
              </form>

              {recurring.length === 0 && (
                <p className="expenses-empty">No recurring expenses. Add rent, subscriptions, bills, they're logged automatically each month.</p>
              )}
              <div className="expenses-list">
                {recurring.map(r => (
                  <div key={r.id} className="expenses-row">
                    <label className="expenses-row__toggle" title={r.active ? 'Active' : 'Paused'}>
                      <input
                        type="checkbox" checked={r.active}
                        onChange={() => void expenseService.updateRecurring({ ...r, active: !r.active })}
                        aria-label={`${r.active ? 'Pause' : 'Resume'} ${r.note || r.category}`}
                      />
                    </label>
                    <span className="expenses-row__catdot" style={{ background: categoryColor(r.category) }} aria-hidden="true" />
                    <span className="expenses-row__category" style={{ '--cat-color': categoryColor(r.category) } as React.CSSProperties}>{r.category}</span>
                    <span className="expenses-row__note">{r.note || '-'} · day {r.dayOfMonth}{r.lastApplied ? ` · last ${r.lastApplied}` : ''}</span>
                    <span className="expenses-row__amount">{money(r.amount)}</span>
                    <button className="icon-button subtle" type="button" onClick={() => { if (window.confirm('Delete this recurring expense? It will no longer be logged automatically.')) void expenseService.removeRecurring(currentDiaryId, r.id); }} aria-label="Delete recurring expense"><Trash2 size={13} /></button>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// Reports tab — headline stats, spend-vs-income trend, category breakdown.
// Split out so its useMemos only run when the Reports tab is mounted.
// ─────────────────────────────────────────────────────────────────────────────

function ReportsView({ rangeExpenses, expenses, ym, money }: {
  rangeExpenses: Expense[];
  expenses: Expense[];
  ym: string;
  money: (n: number) => string;
}) {
  const stats = useMemo(() => summarize(rangeExpenses), [rangeExpenses]);

  const catBreakdown = useMemo(() => {
    const map = new Map<string, number>();
    for (const x of rangeExpenses) {
      if (x.kind === 'income') continue;
      map.set(x.category, (map.get(x.category) ?? 0) + x.amount);
    }
    return [...map.entries()]
      .map(([category, total]) => ({ category, total: round2(total) }))
      .sort((a, b) => b.total - a.total)
      .slice(0, 8);
  }, [rangeExpenses]);

  const trend = useMemo(() => {
    const months = monthlyTrend(expenses, ym, 6); // spend per month, oldest→newest
    return months.map(m => ({ month: m.month, spend: m.total, income: monthIncome(expenses, m.month) }));
  }, [expenses, ym]);

  const maxTrend = trend.reduce((m, t) => Math.max(m, t.spend, t.income), 0) || 1;
  const maxCat = catBreakdown.reduce((m, c) => Math.max(m, c.total), 0) || 1;

  if (rangeExpenses.length === 0) {
    return <p className="expenses-empty" style={{ marginTop: 6 }}>No data in this range yet, log some entries or widen the date range.</p>;
  }

  return (
    <div className="expenses-reports">
      <div className="expenses-stats">
        <StatCard label="Avg per spend day" value={money(stats.dailyAvgSpend)} />
        <StatCard label="Entries" value={String(stats.count)} />
        <StatCard label="Spend days" value={String(stats.spendDays)} />
        <StatCard label="Biggest" value={stats.biggest ? money(stats.biggest.amount) : '-'} sub={stats.biggest?.category} />
      </div>

      <section className="expenses-report-section">
        <p className="expenses-report-title">Spending vs income, last 6 months</p>
        <div className="expenses-trend">
          {trend.map(t => (
            <div key={t.month} className="expenses-trend__col" title={`${t.month} · spent ${money(t.spend)} · income ${money(t.income)}`}>
              <span className="expenses-trend__val">{t.spend > 0 ? money(t.spend) : ''}</span>
              <div className="expenses-trend__bars">
                <div className="expenses-trend__bar is-spend" style={{ height: `${Math.round((t.spend / maxTrend) * 100)}%` }} />
                <div className="expenses-trend__bar is-income" style={{ height: `${Math.round((t.income / maxTrend) * 100)}%` }} />
              </div>
              <span className={`expenses-trend__label${t.month === ym ? ' is-current' : ''}`}>{shortMonth(t.month)}</span>
            </div>
          ))}
        </div>
        <div className="expenses-legend">
          <span className="expenses-legend__item"><i className="expenses-legend__swatch is-spend" /> Spending</span>
          <span className="expenses-legend__item"><i className="expenses-legend__swatch is-income" /> Income</span>
        </div>
      </section>

      <section className="expenses-report-section">
        <p className="expenses-report-title">Where it went, this range</p>
        {catBreakdown.length === 0 ? (
          <p className="expenses-empty">No spending in this range.</p>
        ) : (
          <div className="expenses-catbars">
            {catBreakdown.map(({ category, total }) => (
              <div key={category} className="expenses-catbar">
                <span className="expenses-catbar__name" title={category}>{category}</span>
                <div className="expenses-catbar__track">
                  <div className="expenses-catbar__fill" style={{ width: `${Math.round((total / maxCat) * 100)}%`, background: categoryColor(category) }} />
                </div>
                <span className="expenses-catbar__val">
                  {money(total)}<em>{stats.spend > 0 ? ` ${Math.round((total / stats.spend) * 100)}%` : ''}</em>
                </span>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}

function StatCard({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div className="expenses-stat">
      <span className="expenses-stat__label">{label}</span>
      <span className="expenses-stat__value">{value}</span>
      {sub ? <span className="expenses-stat__sub">{sub}</span> : null}
    </div>
  );
}
