import { goalsSummary, isGoalDueSoon } from './todoService';
// @vitest-environment jsdom
import { describe, it, expect, beforeEach } from 'vitest';
import {
  todoService,
  normalizeTodo,
  importLegacyTodos,
  mergeFromBackup,
  bucketForTodo,
  bucketTodos,
  taskDate,
} from './todoService';
import type { Todo } from '../types';

// Non-Tauri environment → the service uses its localStorage fallback store,
// which exercises the same normalize/merge logic as the SQLite path.

const DIARY = 'test-diary';

beforeEach(() => {
  localStorage.clear();
});

function makeTodo(patch: Partial<Todo> = {}): Todo {
  return {
    id: crypto.randomUUID(),
    diaryId: DIARY,
    text: 'thing',
    completed: false,
    priority: 'low',
    kind: 'task',
    category: null,
    dueAt: null,
    progress: null,
    reminderAt: null,
    reminderNotified: false,
    createdAt: new Date().toISOString(),
    completedAt: null,
    ...patch,
  };
}

describe('normalizeTodo', () => {
  it('promotes the legacy "goal" category to kind=goal', () => {
    const t = normalizeTodo(
      { id: 'a', text: 'run a marathon', completed: false, priority: 'high', category: 'goal', createdAt: '2026-01-01T00:00:00Z' },
      DIARY,
    );
    expect(t.kind).toBe('goal');
    expect(t.category).toBeNull();
    expect(t.progress).toBe(0); // goals always carry progress
    expect(t.priority).toBe('high');
  });

  it('keeps task categories and defaults bad fields', () => {
    const t = normalizeTodo({ id: 'b', text: 'email bob', category: 'work', priority: 'urgent!!' }, DIARY);
    expect(t.kind).toBe('task');
    expect(t.category).toBe('work');
    expect(t.priority).toBe('low'); // invalid priority falls back
    expect(t.progress).toBeNull();
    expect(t.diaryId).toBe(DIARY);
    expect(t.id).toBe('b');
  });

  it('clamps goal progress to 0–100', () => {
    expect(normalizeTodo({ kind: 'goal', text: 'x', progress: 250 }, DIARY).progress).toBe(100);
    expect(normalizeTodo({ kind: 'goal', text: 'x', progress: -5 }, DIARY).progress).toBe(0);
  });
});

describe('importLegacyTodos', () => {
  it('imports pre-0.7.1 keys, then deletes them (idempotent)', async () => {
    localStorage.setItem(`anamnesis.todo.${DIARY}`, JSON.stringify([
      { id: '1', text: 'buy milk', completed: false, priority: 'low', category: 'personal', createdAt: '2026-01-01T00:00:00Z' },
      { id: '2', text: 'get fit', completed: false, priority: 'medium', category: 'goal', createdAt: '2026-01-02T00:00:00Z' },
    ]));

    const imported = await importLegacyTodos();
    expect(imported).toBe(2);
    expect(localStorage.getItem(`anamnesis.todo.${DIARY}`)).toBeNull();

    const todos = await todoService.list(DIARY);
    expect(todos).toHaveLength(2);
    expect(todos.find(t => t.id === '2')?.kind).toBe('goal');

    // second run: nothing left to import, nothing duplicated
    expect(await importLegacyTodos()).toBe(0);
    expect(await todoService.list(DIARY)).toHaveLength(2);
  });

  it('does not mistake the new store key for a legacy key', async () => {
    await todoService.add({ diaryId: DIARY, text: 'new-store item', kind: 'task' });
    expect(await importLegacyTodos()).toBe(0);
    expect(await todoService.list(DIARY)).toHaveLength(1);
  });
});

describe('todoService CRUD (fallback store)', () => {
  it('add / toggle / clearCompleted round-trip', async () => {
    const a = await todoService.add({ diaryId: DIARY, text: 'one', kind: 'task', priority: 'high', category: 'work' });
    await todoService.add({ diaryId: DIARY, text: 'two', kind: 'task' });

    let todos = await todoService.list(DIARY);
    expect(todos).toHaveLength(2);

    const toggled = await todoService.toggleCompleted(a);
    expect(toggled.completed).toBe(true);
    expect(toggled.completedAt).toBeTruthy();

    await todoService.clearCompleted(DIARY);
    todos = await todoService.list(DIARY);
    expect(todos).toHaveLength(1);
    expect(todos[0].text).toBe('two');
  });

  it('setProgress drives goal completion both ways', async () => {
    const g = await todoService.add({ diaryId: DIARY, text: 'ship 0.7.1', kind: 'goal' });
    const done = await todoService.setProgress(g, 100);
    expect(done.completed).toBe(true);

    const reopened = await todoService.setProgress(done, 60);
    expect(reopened.completed).toBe(false);
    expect(reopened.completedAt).toBeNull();
  });

  it('completing a goal snaps progress to 100', async () => {
    const g = await todoService.add({ diaryId: DIARY, text: 'goal', kind: 'goal' });
    const half = await todoService.setProgress(g, 50);
    const done = await todoService.toggleCompleted(half);
    expect(done.progress).toBe(100);
  });

  it('reminders set and clear', async () => {
    const t = await todoService.add({ diaryId: DIARY, text: 'remind me', kind: 'task' });
    const when = new Date(Date.now() - 1000).toISOString(); // already due
    await todoService.setReminder(t, when);

    const due = await todoService.getDueReminders(new Date());
    expect(due.map(d => d.id)).toContain(t.id);

    await todoService.markNotified({ ...t, reminderAt: when });
    expect(await todoService.getDueReminders(new Date())).toHaveLength(0);
  });
});

describe('mergeFromBackup', () => {
  it('incoming wins by id, new ids are added, junk is dropped', async () => {
    const existing = await todoService.add({ diaryId: DIARY, text: 'old text', kind: 'task' });
    const n = await mergeFromBackup(DIARY, [
      { ...existing, text: 'restored text' },
      { id: 'fresh', text: 'brand new', kind: 'task' },
      { id: 'junk' }, // empty text → dropped
      'not-an-object',
    ]);
    expect(n).toBe(2);
    const todos = await todoService.list(DIARY);
    expect(todos).toHaveLength(2);
    expect(todos.find(t => t.id === existing.id)?.text).toBe('restored text');
    expect(todos.find(t => t.id === 'fresh')?.text).toBe('brand new');
  });

  it('handles absent todos (pre-0.7.1 backups)', async () => {
    expect(await mergeFromBackup(DIARY, undefined)).toBe(0);
    expect(await mergeFromBackup(DIARY, [])).toBe(0);
  });
});

describe('date bucketing', () => {
  const now = new Date('2026-06-13T12:00:00');

  it('buckets by due date, falling back to reminder', () => {
    expect(taskDate(makeTodo({ dueAt: 'D', reminderAt: 'R' }))).toBe('D');
    expect(taskDate(makeTodo({ reminderAt: 'R' }))).toBe('R');

    expect(bucketForTodo(makeTodo({ dueAt: '2026-06-12T10:00:00' }), now)).toBe('overdue');
    expect(bucketForTodo(makeTodo({ dueAt: '2026-06-13T20:00:00' }), now)).toBe('today');
    expect(bucketForTodo(makeTodo({ dueAt: '2026-06-14T00:00:00' }), now)).toBe('upcoming');
    expect(bucketForTodo(makeTodo({}), now)).toBe('nodate');
    expect(bucketForTodo(makeTodo({ completed: true, dueAt: '2026-06-12T10:00:00' }), now)).toBe('completed');
    expect(bucketForTodo(makeTodo({ dueAt: 'garbage' }), now)).toBe('nodate');
  });

  it('groups in fixed order and sorts dated items first within a bucket', () => {
    const groups = bucketTodos([
      makeTodo({ id: 'n1', createdAt: '2026-06-01T00:00:00Z' }),
      makeTodo({ id: 'u2', dueAt: '2026-06-20T00:00:00' }),
      makeTodo({ id: 'u1', dueAt: '2026-06-15T00:00:00' }),
      makeTodo({ id: 'o1', dueAt: '2026-06-10T00:00:00' }),
      makeTodo({ id: 'c1', completed: true }),
    ], now);

    expect(groups.map(g => g.bucket)).toEqual(['overdue', 'upcoming', 'nodate', 'completed']);
    const upcoming = groups.find(g => g.bucket === 'upcoming')!;
    expect(upcoming.todos.map(t => t.id)).toEqual(['u1', 'u2']);
  });
});


describe('goalsSummary', () => {
  const goal = (p: number) => ({ id: String(Math.random()), diaryId: 'd', text: 'g', completed: p === 100, priority: 'low', kind: 'goal', category: null, dueAt: null, progress: p, reminderAt: null, reminderNotified: false, createdAt: '2026-01-01T00:00:00Z', completedAt: null } as Todo);
  it('averages progress with completed counting as 100', () => {
    const s = goalsSummary([goal(0), goal(50), goal(100)]);
    expect(s).toEqual({ total: 3, active: 2, completed: 1, avgProgress: 50 });
  });
  it('handles no goals', () => {
    expect(goalsSummary([])).toEqual({ total: 0, active: 0, completed: 0, avgProgress: 0 });
  });
});

describe('isGoalDueSoon', () => {
  const now = new Date('2026-06-16T12:00:00Z');
  const mk = (dueAt: string | null, completed = false) => ({ id: '1', diaryId: 'd', text: 'g', completed, priority: 'low', kind: 'goal', category: null, dueAt, progress: 0, reminderAt: null, reminderNotified: false, createdAt: '2026-01-01T00:00:00Z', completedAt: null } as Todo);
  it('is true within the horizon', () => {
    expect(isGoalDueSoon(mk('2026-06-20'), now)).toBe(true);
  });
  it('is false when past due, far off, completed, or undated', () => {
    expect(isGoalDueSoon(mk('2026-06-10'), now)).toBe(false);
    expect(isGoalDueSoon(mk('2026-08-01'), now)).toBe(false);
    expect(isGoalDueSoon(mk('2026-06-20', true), now)).toBe(false);
    expect(isGoalDueSoon(mk(null), now)).toBe(false);
  });
});
