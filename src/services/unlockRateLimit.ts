/**
 * v0.8.6 - the cooldown after failed unlock attempts.
 *
 * Extracted from diaryService, where it was a module-level Map: closing the app
 * cleared it, which handed anyone poking at the running app another five tries.
 *
 * It is deliberately not claimed as protection. Someone holding the files does
 * not use the UI at all -- they read the wrapped key out of localStorage and
 * attack it offline, where nothing here applies. This slows a person at the
 * keyboard, and that is all it is for, which is also why it does not matter
 * that the same person could clear the key it stores.
 */
const KEY = 'anamnesis.unlockCooldown';

export const MAX_FAILURES = 5;
export const COOLDOWN_MS = 30_000;

type Entry = { failures: number; blockedUntil: number };
type State = Record<string, Entry>;

function rlKey(diaryId: string, kind: string): string {
  return `${diaryId}:${kind}`;
}

function load(): State {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    return parsed as State;
  } catch {
    // Unreadable state means no cooldown rather than a locked-out user.
    return {};
  }
}

function save(state: State): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(state));
  } catch {
    // Storage can be full or blocked. Losing the cooldown is better than
    // failing an unlock the user is entitled to.
  }
}

/** Whether another attempt is allowed right now. */
export function checkRateLimit(diaryId: string, kind: string): boolean {
  const entry = load()[rlKey(diaryId, kind)];
  if (!entry) return true;
  return entry.blockedUntil <= Date.now();
}

/** Record a failed attempt, starting a cooldown once the limit is reached. */
export function bumpFailure(diaryId: string, kind: string): void {
  const state = load();
  const key = rlKey(diaryId, kind);
  const entry = state[key] ?? { failures: 0, blockedUntil: 0 };
  entry.failures += 1;
  if (entry.failures >= MAX_FAILURES) {
    entry.blockedUntil = Date.now() + COOLDOWN_MS;
    entry.failures = 0;
  }
  state[key] = entry;
  save(state);
}

/** Forget the failures for this diary and kind, after a success. */
export function clearRateLimit(diaryId: string, kind: string): void {
  const state = load();
  delete state[rlKey(diaryId, kind)];
  save(state);
}