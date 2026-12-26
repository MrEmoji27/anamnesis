// Shared money formatting for every expense surface (Expenses modal, Insights).
// Currency is display-only and per-install: stored in localStorage so the
// tracker and the Insights charts always agree on symbols.

export const EXPENSE_CURRENCY_KEY = 'anamnesis.expenses.currency';

export function loadExpenseCurrency(): string {
  try { return localStorage.getItem(EXPENSE_CURRENCY_KEY) || 'USD'; } catch { return 'USD'; }
}

export function formatMoney(n: number, currency: string = loadExpenseCurrency()): string {
  try {
    return new Intl.NumberFormat(undefined, { style: 'currency', currency }).format(n);
  } catch {
    return new Intl.NumberFormat(undefined, { style: 'currency', currency: 'USD' }).format(n);
  }
}
