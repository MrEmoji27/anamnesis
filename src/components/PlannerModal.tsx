// ─────────────────────────────────────────────────────────────────────────────
// Planner & Goals (0.7.1 rework)
//
// - Storage: todoService (SQLite in Tauri; localStorage fallback in browser
//   dev). This component never touches storage directly.
// - Tasks and Goals are separate tabs. Tasks group by date bucket
//   (Overdue / Today / Upcoming / No date / Completed); goals carry a target
//   date and a 0–100% progress slider.
// - Sync: subscribes to todoService.onTodosChanged (reminder loop, restore).
// ─────────────────────────────────────────────────────────────────────────────

import React, { useState, useEffect, useCallback } from 'react';
import { useDialogChrome } from '../hooks/useDialogChrome';
import { X, CheckSquare, Square, Trash2, Plus, Bell, Clock, Trash, Target, ListTodo } from 'lucide-react';
import type { Todo, TodoKind, TodoPriority } from '../types';
import { ensureNotifyPermission } from '../services/reminderService';
import { settingsService } from '../services/settingsService';
import {
  todoService,
  onTodosChanged,
  bucketTodos,
  TASK_BUCKET_LABELS,
  goalsSummary,
  isGoalDueSoon,
} from '../services/todoService';

interface PlannerModalProps {
  open: boolean;
  onClose: () => void;
  diaryId: string;
}

// priority cycle + colors (dot replaces the old <select>)
const PRIORITY_NEXT: Record<TodoPriority, TodoPriority> = { low: 'medium', medium: 'high', high: 'low' };
const PRIORITY_COLOR: Record<TodoPriority, string> = {
  low: 'var(--border-strong)',
  medium: '#f97316',
  high: '#ef4444',
};

function PriorityDot({ priority, onCycle }: { priority: TodoPriority; onCycle?: () => void }) {
  return (
    <button
      type="button"
      onClick={onCycle}
      disabled={!onCycle}
      title={`${priority} priority${onCycle ? ', click to change' : ''}`}
      aria-label={`Priority: ${priority}`}
      style={{
        width: 14, height: 14, borderRadius: '50%', flexShrink: 0,
        border: `2px solid ${PRIORITY_COLOR[priority]}`,
        background: priority === 'low' ? 'transparent' : PRIORITY_COLOR[priority],
        cursor: onCycle ? 'pointer' : 'default',
        padding: 0,
      }}
    />
  );
}

export function PlannerModal({ open, onClose, diaryId }: PlannerModalProps) {
  const [tab, setTab] = useState<TodoKind>('task');
  const [todos, setTodos] = useState<Todo[]>([]);
  const [newText, setNewText] = useState('');
  const [newPriority, setNewPriority] = useState<TodoPriority>('low');
  const [newCategory, setNewCategory] = useState('personal');
  const [newDueAt, setNewDueAt] = useState('');
  const [activeReminderTodoId, setActiveReminderTodoId] = useState<string | null>(null);
  const [customDateTime, setCustomDateTime] = useState('');
  const [timeNow, setTimeNow] = useState(new Date());
  /** Set once a reminder has been asked for and Windows said no. */
  const [notifyBlocked, setNotifyBlocked] = useState(false);

  // Refresh countdown labels while open
  useEffect(() => {
    if (!open) return;
    const interval = setInterval(() => setTimeNow(new Date()), 10000);
    return () => clearInterval(interval);
  }, [open]);

  const loadTodos = useCallback(() => {
    todoService.list(diaryId).then(setTodos).catch(err => {
      console.error('[anamnesis/planner] load failed', err);
      setTodos([]);
    });
  }, [diaryId]);

  useEffect(() => { if (open) loadTodos(); }, [open, loadTodos]);

  // External mutations (reminder loop marking notified, backup restore)
  useEffect(() => {
    if (!open) return;
    return onTodosChanged(loadTodos);
  }, [open, loadTodos]);

  const { modalRef, closeRef } = useDialogChrome(open, onClose);

  // ── Mutations (always reload after — service is the source of truth) ──────
  const mutate = (fn: () => Promise<unknown>) => {
    fn().then(loadTodos).catch(err => console.error('[anamnesis/planner] update failed', err));
  };

  const handleAdd = (e: React.FormEvent) => {
    e.preventDefault();
    const text = newText.trim();
    if (!text) return;
    mutate(() => todoService.add({
      diaryId,
      text,
      kind: tab,
      priority: tab === 'task' ? newPriority : 'low',
      category: tab === 'task' ? newCategory : null,
      dueAt: newDueAt ? new Date(newDueAt).toISOString() : null,
    }));
    setNewText('');
    setNewPriority('low');
    setNewDueAt('');
  };

  /**
   * v0.8.5 - ask once, at the moment it matters, and say so if refused.
   *
   * Before this, setting a reminder looked like it worked whether or not
   * Windows would ever deliver it.
   */
  const checkPermission = () => {
    if (!settingsService.load().notifyNative) { setNotifyBlocked(false); return; }
    void ensureNotifyPermission().then(granted => setNotifyBlocked(!granted));
  };

  const handleSetReminder = (todo: Todo, minutes: number) => {
    mutate(() => todoService.setReminder(todo, new Date(Date.now() + minutes * 60_000).toISOString()));
    setActiveReminderTodoId(null);
    checkPermission();
  };

  const handleSetCustomReminder = (todo: Todo) => {
    if (!customDateTime) return;
    const t = new Date(customDateTime);
    if (isNaN(t.getTime())) return;
    mutate(() => todoService.setReminder(todo, t.toISOString()));
    setActiveReminderTodoId(null);
    setCustomDateTime('');
    checkPermission();
  };

  const getCountdownLabel = (todo: Todo): string | null => {
    if (!todo.reminderAt) return null;
    if (todo.reminderNotified) return 'Notified';
    const diffMs = new Date(todo.reminderAt).getTime() - timeNow.getTime();
    if (diffMs <= 0) return 'Triggering...';
    const diffMin = Math.round(diffMs / 60000);
    if (diffMin < 60) return `In ${diffMin}m`;
    const diffHours = Math.round(diffMin / 60);
    if (diffHours <= 24) return `In ${diffHours}h`;
    return new Date(todo.reminderAt).toLocaleDateString();
  };

  const fmtDate = (iso: string | null): string | null => {
    if (!iso) return null;
    const d = new Date(iso);
    return isNaN(d.getTime()) ? null : d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
  };

  if (!open) return null;

  const tasks = todos.filter(t => t.kind === 'task');
  const goals = todos.filter(t => t.kind === 'goal');
  const current = tab === 'task' ? tasks : goals;
  const pendingCount = current.filter(t => !t.completed).length;
  const hasCompleted = current.some(t => t.completed);

  // ── Shared row chrome ──────────────────────────────────────────────────────
  const renderRowShell = (todo: Todo, children: React.ReactNode) => {
    const isReminderOpen = activeReminderTodoId === todo.id;
    const countdown = getCountdownLabel(todo);
    return (
      <div
        key={todo.id}
        className="todo-item-card"
        style={{
          display: 'flex', flexDirection: 'column', padding: '10px 12px',
          borderRadius: 6, background: 'var(--paper-lift)',
          border: '1px solid var(--border)',
          opacity: todo.completed ? 0.7 : 1,
          transition: 'all 120ms ease',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, flex: 1, minWidth: 0 }}>
            <button
              type="button"
              onClick={() => mutate(() => todoService.toggleCompleted(todo))}
              aria-label={todo.completed ? 'Mark as not done' : 'Mark as done'}
              style={{
                background: 'none', border: 'none', padding: 0, cursor: 'pointer',
                display: 'flex', alignItems: 'center', flexShrink: 0,
                color: todo.completed ? 'var(--accent-ink)' : 'var(--ink-muted)',
              }}
            >
              {todo.completed ? <CheckSquare size={16} /> : <Square size={16} />}
            </button>
            {children}
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexShrink: 0 }}>
            {todo.reminderAt && (
              <div
                style={{
                  display: 'flex', alignItems: 'center', gap: 4, fontSize: 11,
                  color: todo.reminderNotified ? 'var(--ink-faint)' : 'var(--accent-ink)',
                  background: 'var(--paper)', padding: '3px 8px', borderRadius: 4,
                  border: '1px solid var(--border)',
                }}
                title={`Reminder set for ${new Date(todo.reminderAt).toLocaleString()}`}
              >
                <Clock size={11} />
                <span style={{ fontWeight: 600 }}>{countdown}</span>
                <button
                  type="button"
                  onClick={() => mutate(() => todoService.removeReminder(todo))}
                  style={{ background: 'none', border: 'none', color: '#ef4444', marginLeft: 4, cursor: 'pointer', padding: 0, display: 'flex', alignItems: 'center' }}
                  title="Remove reminder"
                >
                  <X size={10} />
                </button>
              </div>
            )}

            {!todo.completed && (
              <button
                type="button"
                className="icon-button subtle"
                onClick={() => setActiveReminderTodoId(isReminderOpen ? null : todo.id)}
                style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', color: isReminderOpen ? 'var(--accent-ink)' : 'var(--ink-muted)' }}
                title="Set reminder"
              >
                <Bell size={13} />
              </button>
            )}

            <button
              type="button"
              className="icon-button subtle"
              onClick={() => mutate(() => todoService.remove(todo))}
              style={{ display: 'flex', alignItems: 'center', justifyContent: 'center' }}
              title="Delete"
            >
              <Trash2 size={13} />
            </button>
          </div>
        </div>

        {isReminderOpen && (
          <div style={{ marginTop: 10, padding: '10px 12px', background: 'var(--paper)', border: '1px dashed var(--border)', borderRadius: 4, display: 'flex', flexDirection: 'column', gap: 8 }}>
            <span style={{ fontSize: 11, fontWeight: 600, color: 'var(--ink-muted)' }}>Remind me:</span>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
              {[['In 5 mins', 5], ['In 15 mins', 15], ['In 30 mins', 30], ['In 1 hr', 60], ['Tomorrow 9am', -1]].map(([label, mins]) => (
                <button
                  key={label as string}
                  type="button"
                  onClick={() => {
                    if (mins === -1) {
                      const t = new Date();
                      t.setDate(t.getDate() + 1);
                      t.setHours(9, 0, 0, 0);
                      mutate(() => todoService.setReminder(todo, t.toISOString()));
                      setActiveReminderTodoId(null);
                    } else {
                      handleSetReminder(todo, mins as number);
                    }
                  }}
                  className="font-size-btn"
                  style={{ width: 'auto', padding: '0 8px', fontSize: 10, height: 22 }}
                >
                  {label}
                </button>
              ))}
            </div>
            <div style={{ borderTop: '1px solid var(--border)', paddingTop: 6, display: 'flex', gap: 6, alignItems: 'center' }}>
              <span style={{ fontSize: 10, color: 'var(--ink-faint)' }}>Custom:</span>
              <input
                type="datetime-local"
                value={customDateTime}
                onChange={(e) => setCustomDateTime(e.target.value)}
                style={{ fontSize: 11, padding: '2px 6px', border: '1px solid var(--border-strong)', background: 'var(--paper-lift)', color: 'var(--ink)', borderRadius: 4 }}
              />
              <button
                type="button"
                onClick={() => handleSetCustomReminder(todo)}
                className="font-size-btn"
                style={{ width: 'auto', padding: '0 10px', fontSize: 10, height: 22, background: 'var(--accent)', color: 'var(--on-accent)' }}
              >
                Set
              </button>
            </div>
          </div>
        )}
      </div>
    );
  };

  const renderTaskRow = (todo: Todo) => renderRowShell(todo, (
    <>
      <PriorityDot
        priority={todo.priority}
        onCycle={todo.completed ? undefined : () => mutate(() => todoService.update(todo, { priority: PRIORITY_NEXT[todo.priority] }))}
      />
      <div style={{ display: 'flex', flexDirection: 'column', gap: 2, minWidth: 0 }}>
        <span style={{
          fontSize: 13,
          color: todo.completed ? 'var(--ink-muted)' : 'var(--ink)',
          textDecoration: todo.completed ? 'line-through' : 'none',
          fontWeight: todo.completed ? 400 : 500,
          wordBreak: 'break-word', textAlign: 'left',
        }}>
          {todo.text}
        </span>
        <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
          {todo.category && (
            <span style={{ fontSize: 9, textTransform: 'uppercase', letterSpacing: '0.05em', color: 'var(--ink-faint)', background: 'var(--paper)', padding: '1px 5px', borderRadius: 4, border: '1px solid var(--border)' }}>
              {todo.category}
            </span>
          )}
          {todo.dueAt && (
            <span style={{ fontSize: 10, color: 'var(--ink-faint)' }}>due {fmtDate(todo.dueAt)}</span>
          )}
        </div>
      </div>
    </>
  ));

  const renderGoalRow = (todo: Todo) => renderRowShell(todo, (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 6, flex: 1, minWidth: 0 }}>
      <div style={{ display: 'flex', alignItems: 'baseline', gap: 8, flexWrap: 'wrap' }}>
        <span style={{
          fontSize: 13,
          color: todo.completed ? 'var(--ink-muted)' : 'var(--ink)',
          textDecoration: todo.completed ? 'line-through' : 'none',
          fontWeight: 500, wordBreak: 'break-word', textAlign: 'left',
        }}>
          {todo.text}
        </span>
        {todo.dueAt && (
          <span style={{ fontSize: 10, color: 'var(--ink-faint)' }}>target {fmtDate(todo.dueAt)}</span>
        )}
        {isGoalDueSoon(todo, new Date()) && (
          <span style={{ fontSize: 9, textTransform: 'uppercase', letterSpacing: '0.05em', color: '#f97316', background: 'rgba(249,115,22,0.12)', padding: '1px 6px', borderRadius: 4, fontWeight: 700 }}>Due soon</span>
        )}
      </div>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        <input
          type="range"
          min={0}
          max={100}
          step={5}
          value={todo.progress ?? 0}
          onChange={(e) => mutate(() => todoService.setProgress(todo, Number(e.target.value)))}
          style={{ flex: 1, maxWidth: 220 }}
          aria-label={`Progress for ${todo.text}`}
        />
        <span style={{ fontSize: 11, fontWeight: 600, color: (todo.progress ?? 0) >= 100 ? 'var(--accent-ink)' : 'var(--ink-muted)', minWidth: 34 }}>
          {todo.progress ?? 0}%
        </span>
      </div>
    </div>
  ));

  // ── Lists ──────────────────────────────────────────────────────────────────
  const taskGroups = bucketTodos(tasks, timeNow);
  const activeGoals = goals.filter(g => !g.completed);
  const completedGoals = goals.filter(g => g.completed);

  const emptyState = (msg: string) => (
    <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', height: 160, border: '1px dashed var(--border)', borderRadius: 6 }}>
      {tab === 'task' ? <ListTodo size={24} style={{ color: 'var(--ink-faint)', marginBottom: 8 }} /> : <Target size={24} style={{ color: 'var(--ink-faint)', marginBottom: 8 }} />}
      <p style={{ margin: 0, fontSize: 12, color: 'var(--ink-faint)', fontStyle: 'italic' }}>{msg}</p>
    </div>
  );

  const sectionHeader = (label: string, accentRed = false) => (
    <h5 style={{
      margin: '6px 0 0', fontSize: 10, fontWeight: 700, textTransform: 'uppercase',
      letterSpacing: '0.08em', color: accentRed ? '#ef4444' : 'var(--ink-faint)',
    }}>
      {label}
    </h5>
  );

  return (
    <div className="settings-overlay" onClick={onClose}>
      <div
        ref={modalRef}
        role="dialog"
        aria-modal="true"
        aria-label="Planner and goals"
        className="settings-modal settings-modal--wide"
        onClick={e => e.stopPropagation()}
        style={{ borderRadius: 12, maxHeight: 'min(780px, calc(100dvh - 40px))', width: 'min(680px, calc(100vw - 32px))' }}
      >
        <div className="settings-modal__header">
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <h2>Planner & Goals</h2>
            <span style={{ fontSize: 11, background: 'var(--accent)', color: 'var(--on-accent)', padding: '2px 8px', borderRadius: 12, fontWeight: 600 }}>
              {pendingCount} Pending
            </span>
          </div>
          <button ref={closeRef} className="icon-button" type="button" onClick={onClose} aria-label="Close planner">
            <X size={16} />
          </button>
        </div>

        {/* v0.8.5 - said once, where the reminder was set. A refused permission
            used to be invisible: the reminder looked set and then never came. */}
        {notifyBlocked && (
          <p className="planner-notice" role="status">
            Windows is not letting this app show notifications, so reminders will only
            appear inside the app while it is open. You can find them under Reminders in
            the sidebar.
          </p>
        )}

        {/* Tabs */}
        <div style={{ display: 'flex', gap: 4, padding: '10px 24px 0' }}>
          {([['task', 'Tasks', ListTodo], ['goal', 'Goals', Target]] as const).map(([kind, label, Icon]) => (
            <button
              key={kind}
              type="button"
              onClick={() => { setTab(kind); setActiveReminderTodoId(null); }}
              style={{
                display: 'flex', alignItems: 'center', gap: 6,
                padding: '7px 14px', fontSize: 12, fontWeight: 600,
                border: '1px solid var(--border)', borderBottom: 'none',
                borderRadius: '8px 8px 0 0', cursor: 'pointer',
                background: tab === kind ? 'var(--paper-lift)' : 'transparent',
                color: tab === kind ? 'var(--ink)' : 'var(--ink-muted)',
              }}
            >
              <Icon size={13} />
              {label}
              <span style={{ fontSize: 10, color: 'var(--ink-faint)' }}>
                {(kind === 'task' ? tasks : goals).filter(t => !t.completed).length}
              </span>
            </button>
          ))}
        </div>

        <div className="settings-modal__body" style={{ padding: '16px 24px 20px', display: 'flex', flexDirection: 'column', gap: 16, overflowY: 'auto', borderTop: '1px solid var(--border)' }}>
          {/* Add form */}
          <form onSubmit={handleAdd} style={{ display: 'flex', flexDirection: 'column', gap: 10, padding: 14, background: 'var(--paper-lift)', border: '1px solid var(--border)', borderRadius: 8 }}>
            <div style={{ display: 'flex', gap: 8 }}>
              <input
                type="text"
                className="tag-input"
                placeholder={tab === 'task' ? 'What needs to be done?...' : 'What do you want to achieve?...'}
                value={newText}
                onChange={(e) => setNewText(e.target.value)}
                style={{ flex: 1, padding: '8px 12px', fontSize: 13, borderRadius: 6, border: '1px solid var(--border-strong)', background: 'var(--paper)', color: 'var(--ink)', outline: 'none' }}
              />
              <button
                type="submit"
                style={{ padding: '6px 14px', fontSize: 12, fontWeight: 600, background: 'var(--accent)', color: 'var(--on-accent)', border: 'none', borderRadius: 6, cursor: 'pointer', display: 'flex', alignItems: 'center', gap: 4 }}
              >
                <Plus size={14} /> Add
              </button>
            </div>

            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 14, alignItems: 'center' }}>
              {tab === 'task' ? (
                <>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    <span style={{ fontSize: 11, color: 'var(--ink-faint)' }}>Priority:</span>
                    <PriorityDot priority={newPriority} onCycle={() => setNewPriority(PRIORITY_NEXT[newPriority])} />
                    <span style={{ fontSize: 10, color: 'var(--ink-muted)', minWidth: 44, textTransform: 'capitalize' }}>{newPriority}</span>
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    <span style={{ fontSize: 11, color: 'var(--ink-faint)' }}>Category:</span>
                    <select
                      className="settings-select"
                      aria-label="Category"
                      value={newCategory}
                      onChange={(e) => setNewCategory(e.target.value)}
                      style={{ padding: '4px 8px', fontSize: 11, minWidth: 90, height: 26 }}
                    >
                      <option value="personal">Personal</option>
                      <option value="work">Work</option>
                    </select>
                  </div>
                </>
              ) : null}
              <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <span style={{ fontSize: 11, color: 'var(--ink-faint)' }}>{tab === 'task' ? 'Due (optional):' : 'Target date (optional):'}</span>
                <input
                  type="date"
                  aria-label={tab === 'task' ? 'Due date' : 'Target date'}
                  value={newDueAt}
                  onChange={(e) => setNewDueAt(e.target.value)}
                  style={{ fontSize: 11, padding: '3px 6px', border: '1px solid var(--border-strong)', background: 'var(--paper)', color: 'var(--ink)', borderRadius: 4, height: 26 }}
                />
              </div>
            </div>
          </form>

          {/* Clear completed */}
          {hasCompleted && (
            <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
              <button
                type="button"
                onClick={() => mutate(() => todoService.clearCompleted(diaryId))}
                style={{ background: 'none', border: 'none', color: '#ef4444', fontSize: 11, cursor: 'pointer', display: 'flex', alignItems: 'center', gap: 4, padding: 0 }}
              >
                <Trash size={12} /> Clear Completed
              </button>
            </div>
          )}

          {/* Lists */}
          {tab === 'task' ? (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8, minHeight: 200 }}>
              {tasks.length === 0
                ? emptyState('No tasks yet. Write one above to plan your day!')
                : taskGroups.map(({ bucket, todos: group }) => (
                    <React.Fragment key={bucket}>
                      {sectionHeader(`${TASK_BUCKET_LABELS[bucket]} · ${group.length}`, bucket === 'overdue')}
                      {group.map(renderTaskRow)}
                    </React.Fragment>
                  ))}
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8, minHeight: 200 }}>
              {goals.length === 0
                ? emptyState('No goals yet. Set one above, future you says thanks.')
                : (
                  <>
                    {activeGoals.length > 0 && (
                      <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '10px 12px', background: 'var(--paper-lift)', border: '1px solid var(--border)', borderRadius: 8 }}>
                        <span style={{ fontSize: 11, color: 'var(--ink-muted)', whiteSpace: 'nowrap' }}>Overall</span>
                        <div style={{ flex: 1, height: 8, background: 'var(--paper)', border: '1px solid var(--border)', borderRadius: 6, overflow: 'hidden' }}>
                          <div style={{ width: `${goalsSummary(goals).avgProgress}%`, height: '100%', background: 'var(--accent)' }} />
                        </div>
                        <span style={{ fontSize: 11, color: 'var(--ink-faint)', whiteSpace: 'nowrap' }}>
                          {goalsSummary(goals).avgProgress}% · {goalsSummary(goals).active} active · {goalsSummary(goals).completed} done
                        </span>
                      </div>
                    )}
                    {activeGoals.map(renderGoalRow)}
                    {completedGoals.length > 0 && (
                      <>
                        {sectionHeader(`Completed · ${completedGoals.length}`)}
                        {completedGoals.map(renderGoalRow)}
                      </>
                    )}
                  </>
                )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
