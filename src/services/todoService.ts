// ─────────────────────────────────────────────────────────────────────────────
// Todo service (0.7.1) — the ONLY module that reads/writes planner
// tasks & goals. Storage:
//   - Tauri: SQLite `todo` table (rides in encrypted backups/restore).
//   - Browser dev: localStorage fallback (same shape, key below).
// Legacy `anamnesis.todo.<diaryId>` keys (pre-0.7.1 PlannerModal format) are
// imported once and deleted.
//
// UI sync: every mutation dispatches TODOS_CHANGED_EVENT on window; the
// planner and the reminder loop subscribe instead of abusing 'storage' events.
// ─────────────────────────────────────────────────────────────────────────────

import type { Todo, TodoKind, TodoPriority } from '../types';
import * as db from './db';

export const TODOS_CHANGED_EVENT = 'anamnesis:todos-changed';

const FALLBACK_PREFIX = 'anamnesis.todos.v2.'; // browser-dev storage
const LEGACY_PREFIX = 'anamnesis.todo.';       // pre-0.7.1 PlannerModal storage

function isTauri(): boolean {
  return typeof window !== 'undefined' && (window as any).__TAURI_INTERNALS__ !== undefined;
}

function emitChanged(): void {
  window.dispatchEvent(new CustomEvent(TODOS_CHANGED_EVENT));
}

/** Subscribe to todo mutations; returns an unsubscribe function. */
export function onTodosChanged(handler: () => void): () => void {
  window.addEventListener(TODOS_CHANGED_EVENT, handler);
  return () => window.removeEventListener(TODOS_CHANGED_EVENT, handler);
}

// ─── Normalization (legacy import + backup restore both go through this) ────

const PRIORITIES: TodoPriority[] = ['low', 'medium', 'high'];
const KINDS: TodoKind[] = ['task', 'goal', 'reminder'];

/** Build a valid Todo from untrusted JSON (legacy localStorage or backup file). */
export function normalizeTodo(raw: Record<string, unknown>, diaryId: string): Todo {
  const nowIso = new Date().toISOString();
  const legacyCategory = typeof raw.category === 'string' ? raw.category : null;
  // Pre-0.7.1 had no `kind`; "goal" was a category. Promote it.
  const kind: TodoKind = KINDS.includes(raw.kind as TodoKind)
    ? (raw.kind as TodoKind)
    : legacyCategory === 'goal' ? 'goal' : 'task';
  const progress = typeof raw.progress === 'number'
    ? Math.max(0, Math.min(100, Math.round(raw.progress)))
    : null;
  return {
    id:               typeof raw.id === 'string' && raw.id ? raw.id : crypto.randomUUID(),
    diaryId,
    text:             typeof raw.text === 'string' ? raw.text : '',
    completed:        raw.completed === true,
    priority:         PRIORITIES.includes(raw.priority as TodoPriority) ? (raw.priority as TodoPriority) : 'low',
    kind,
    category:         kind === 'goal' ? null : (legacyCategory === 'goal' ? null : legacyCategory),
    dueAt:            typeof raw.dueAt === 'string' ? raw.dueAt : null,
    progress:         kind === 'goal' ? (progress ?? 0) : null,
    reminderAt:       typeof raw.reminderAt === 'string' ? raw.reminderAt : null,
    reminderNotified: raw.reminderNotified === true,
    createdAt:        typeof raw.createdAt === 'string' ? raw.createdAt : nowIso,
    completedAt:      typeof raw.completedAt === 'string' ? raw.completedAt : null,
  };
}

// ─── Storage backends ────────────────────────────────────────────────────────

function fallbackLoad(diaryId: string): Todo[] {
  try {
    const raw = localStorage.getItem(FALLBACK_PREFIX + diaryId);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.map(t => normalizeTodo(t, diaryId)) : [];
  } catch {
    return [];
  }
}

function fallbackSave(diaryId: string, todos: Todo[]): void {
  try {
    localStorage.setItem(FALLBACK_PREFIX + diaryId, JSON.stringify(todos));
  } catch (err) {
    console.error('[anamnesis/todos] fallback save failed', err);
  }
}

async function backendList(diaryId: string): Promise<Todo[]> {
  return isTauri() ? db.loadTodos(diaryId) : fallbackLoad(diaryId);
}

async function backendUpsert(todo: Todo): Promise<void> {
  if (isTauri()) {
    await db.upsertTodos([todo]);
  } else {
    const todos = fallbackLoad(todo.diaryId);
    const i = todos.findIndex(t => t.id === todo.id);
    if (i >= 0) todos[i] = todo; else todos.push(todo);
    fallbackSave(todo.diaryId, todos);
  }
}

async function backendDelete(diaryId: string, id: string): Promise<void> {
  if (isTauri()) {
    await db.deleteTodo(id);
  } else {
    fallbackSave(diaryId, fallbackLoad(diaryId).filter(t => t.id !== id));
  }
}

// ─── One-time legacy import ──────────────────────────────────────────────────

/**
 * Import every pre-0.7.1 `anamnesis.todo.<diaryId>` key into the new store,
 * then delete the key. Idempotent: imported keys are gone on the next run.
 * Safe on failure: the key is only removed after a successful write.
 */
export async function importLegacyTodos(): Promise<number> {
  const keys: string[] = [];
  for (let i = 0; i < localStorage.length; i++) {
    const key = localStorage.key(i);
    if (key && key.startsWith(LEGACY_PREFIX)) keys.push(key);
  }

  let imported = 0;
  for (const key of keys) {
    const diaryId = key.slice(LEGACY_PREFIX.length);
    if (!diaryId) continue;
    try {
      const raw = localStorage.getItem(key);
      const parsed = raw ? JSON.parse(raw) : null;
      const todos = Array.isArray(parsed) ? parsed.map(t => normalizeTodo(t, diaryId)) : [];
      if (todos.length) {
        if (isTauri()) {
          await db.upsertTodos(todos);
        } else {
          // merge with anything already in the fallback store
          const existing = fallbackLoad(diaryId);
          const byId = new Map(existing.map(t => [t.id, t]));
          for (const t of todos) byId.set(t.id, t);
          fallbackSave(diaryId, [...byId.values()]);
        }
      }
      localStorage.removeItem(key);
      imported += todos.length;
    } catch (err) {
      console.error('[anamnesis/todos] legacy import failed for', key, err);
      // key untouched — retried on next launch
    }
  }
  if (imported) emitChanged();
  return imported;
}

// ─── Backup integration ──────────────────────────────────────────────────────

/** All todos for a diary (used by buildFullBackup). Never throws. */
export async function todosForBackup(diaryId: string): Promise<Todo[]> {
  try {
    return await backendList(diaryId);
  } catch (err) {
    console.error('[anamnesis/todos] backup read failed', err);
    return [];
  }
}

/** Merge todos from a restored backup: incoming wins by id, new ids are added. */
export async function mergeFromBackup(diaryId: string, rawTodos: unknown): Promise<number> {
  if (!Array.isArray(rawTodos) || rawTodos.length === 0) return 0;
  const incoming = rawTodos
    .filter((t): t is Record<string, unknown> => !!t && typeof t === 'object')
    .map(t => normalizeTodo(t, diaryId))
    .filter(t => t.text.trim() !== '');
  if (!incoming.length) return 0;

  if (isTauri()) {
    await db.upsertTodos(incoming);
  } else {
    const existing = fallbackLoad(diaryId);
    const byId = new Map(existing.map(t => [t.id, t]));
    for (const t of incoming) byId.set(t.id, t);
    fallbackSave(diaryId, [...byId.values()]);
  }
  emitChanged();
  return incoming.length;
}

// ─── Public CRUD ─────────────────────────────────────────────────────────────

export interface NewTodoInput {
  diaryId: string;
  text: string;
  kind: TodoKind;
  priority?: TodoPriority;
  category?: string | null;
  dueAt?: string | null;
}

export const todoService = {
  list: backendList,

  async add(input: NewTodoInput): Promise<Todo> {
    const todo: Todo = {
      id: crypto.randomUUID(),
      diaryId: input.diaryId,
      text: input.text.trim(),
      completed: false,
      priority: input.priority ?? 'low',
      kind: input.kind,
      category: input.kind === 'goal' ? null : (input.category ?? null),
      dueAt: input.dueAt ?? null,
      progress: input.kind === 'goal' ? 0 : null,
      reminderAt: null,
      reminderNotified: false,
      createdAt: new Date().toISOString(),
      completedAt: null,
    };
    await backendUpsert(todo);
    emitChanged();
    return todo;
  },

  /** Patch and persist; returns the updated todo. */
  async update(todo: Todo, patch: Partial<Todo>): Promise<Todo> {
    const next = { ...todo, ...patch };
    await backendUpsert(next);
    emitChanged();
    return next;
  },

  async toggleCompleted(todo: Todo): Promise<Todo> {
    const completed = !todo.completed;
    return this.update(todo, {
      completed,
      completedAt: completed ? new Date().toISOString() : null,
      // completing a goal snaps progress to 100; un-completing leaves it
      ...(todo.kind === 'goal' && completed ? { progress: 100 } : {}),
    });
  },

  async setProgress(todo: Todo, progress: number): Promise<Todo> {
    const clamped = Math.max(0, Math.min(100, Math.round(progress)));
    return this.update(todo, {
      progress: clamped,
      ...(clamped >= 100
        ? { completed: true, completedAt: todo.completedAt ?? new Date().toISOString() }
        : { completed: false, completedAt: null }),
    });
  },

  async setReminder(todo: Todo, reminderAt: string): Promise<Todo> {
    return this.update(todo, { reminderAt, reminderNotified: false });
  },

  async removeReminder(todo: Todo): Promise<Todo> {
    return this.update(todo, { reminderAt: null, reminderNotified: false });
  },

  async remove(todo: Todo): Promise<void> {
    await backendDelete(todo.diaryId, todo.id);
    emitChanged();
  },

  async clearCompleted(diaryId: string): Promise<void> {
    if (isTauri()) {
      await db.deleteCompletedTodos(diaryId);
    } else {
      fallbackSave(diaryId, fallbackLoad(diaryId).filter(t => !t.completed));
    }
    emitChanged();
  },

  /** Due, unnotified reminders across all diaries (reminder loop). */
  async getDueReminders(now: Date): Promise<Todo[]> {
    const nowIso = now.toISOString();
    if (isTauri()) return db.loadDueReminders(nowIso);
    // fallback: scan all fallback keys
    const due: Todo[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (!key || !key.startsWith(FALLBACK_PREFIX)) continue;
      for (const t of fallbackLoad(key.slice(FALLBACK_PREFIX.length))) {
        if (t.reminderAt && !t.reminderNotified && t.reminderAt <= nowIso) due.push(t);
      }
    }
    return due;
  },

  async markNotified(todo: Todo): Promise<void> {
    await backendUpsert({ ...todo, reminderNotified: true });
    emitChanged();
  },

  /** Earliest pending reminder time across all diaries (scheduler wake time). */
  async getNextReminderAt(): Promise<string | null> {
    if (isTauri()) return db.loadNextReminderTime();
    let next: string | null = null;
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (!key || !key.startsWith(FALLBACK_PREFIX)) continue;
      for (const t of fallbackLoad(key.slice(FALLBACK_PREFIX.length))) {
        if (t.reminderAt && !t.reminderNotified && (!next || t.reminderAt < next)) {
          next = t.reminderAt;
        }
      }
    }
    return next;
  },
};

// ─── Date bucketing (pure; unit-tested) ──────────────────────────────────────

export type TaskBucket = 'overdue' | 'today' | 'upcoming' | 'nodate' | 'completed';

export const TASK_BUCKET_ORDER: TaskBucket[] = ['overdue', 'today', 'upcoming', 'nodate', 'completed'];

export const TASK_BUCKET_LABELS: Record<TaskBucket, string> = {
  overdue: 'Overdue',
  today: 'Today',
  upcoming: 'Upcoming',
  nodate: 'No date',
  completed: 'Completed',
};

/** The date a task is bucketed by: explicit due date, else its reminder. */
export function taskDate(todo: Todo): string | null {
  return todo.dueAt ?? todo.reminderAt;
}

export function bucketForTodo(todo: Todo, now: Date): TaskBucket {
  if (todo.completed) return 'completed';
  const date = taskDate(todo);
  if (!date) return 'nodate';
  const d = new Date(date);
  if (isNaN(d.getTime())) return 'nodate';
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const startOfTomorrow = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
  if (d < startOfToday) return 'overdue';
  if (d < startOfTomorrow) return 'today';
  return 'upcoming';
}

/** Group todos into ordered buckets (empty buckets omitted). */
export function bucketTodos(todos: Todo[], now: Date): Array<{ bucket: TaskBucket; todos: Todo[] }> {
  const groups = new Map<TaskBucket, Todo[]>();
  for (const t of todos) {
    const b = bucketForTodo(t, now);
    const list = groups.get(b) ?? [];
    list.push(t);
    groups.set(b, list);
  }
  // within a bucket: dated first (ascending), then by created
  for (const list of groups.values()) {
    list.sort((a, b) => {
      const da = taskDate(a); const db_ = taskDate(b);
      if (da && db_) return da.localeCompare(db_);
      if (da) return -1;
      if (db_) return 1;
      return a.createdAt.localeCompare(b.createdAt);
    });
  }
  return TASK_BUCKET_ORDER
    .filter(b => groups.has(b))
    .map(b => ({ bucket: b, todos: groups.get(b)! }));
}


// ─────────────────────────────────────────────────────────────────────────────
// v0.7.5 R3 — goal helpers (pure): overall progress summary + due-soon flag.
// ─────────────────────────────────────────────────────────────────────────────

export type GoalsSummary = { total: number; active: number; completed: number; avgProgress: number };

/** Overall progress across goals (completed counts as 100%). */
export function goalsSummary(goals: Todo[]): GoalsSummary {
  const total = goals.length;
  const completed = goals.filter(g => g.completed).length;
  const sum = goals.reduce((s, g) => s + (g.completed ? 100 : (g.progress ?? 0)), 0);
  return { total, active: total - completed, completed, avgProgress: total ? Math.round(sum / total) : 0 };
}

/** True when an incomplete goal's target date is within `days` (and not past-due). */
export function isGoalDueSoon(goal: Todo, now: Date, days = 7): boolean {
  if (goal.completed || !goal.dueAt) return false;
  const due = new Date(goal.dueAt).getTime();
  if (Number.isNaN(due)) return false;
  const horizon = now.getTime() + days * 24 * 3_600_000;
  return due >= now.getTime() && due <= horizon;
}
