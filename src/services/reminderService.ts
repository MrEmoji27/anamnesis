// ─────────────────────────────────────────────────────────────────────────────
// Reminder scheduler (0.7.1) — replaces the old 5-second localStorage
// polling loop in App.tsx.
//
// - ONE setTimeout aimed at the next pending reminder; nothing runs when no
//   reminder is scheduled. Rescheduled whenever todos change.
// - Window focused  → in-app toasts (subscribers render them; snooze/done).
// - Window blurred  → native notification via tauri-plugin-notification
//   (web Notification API in browser dev).
// - Launch catch-up → reminders that elapsed while the app was closed fire as
//   one summary notification instead of a backlog burst.
// - Privacy: if a reminder's diary is locked, the native body never contains
//   the task text.
// - Sleep/late timers: a focus listener re-checks, since setTimeout stalls
//   while the machine sleeps. Timer delay is also capped so a stale clock can
//   never push a wake infinitely far out.
// ─────────────────────────────────────────────────────────────────────────────

import type { Todo } from '../types';
import { todoService, onTodosChanged } from './todoService';
import { diaryService } from './diaryService';
import { notificationLog } from './notificationLog';
import { settingsService } from './settingsService';
import { isWindowVisible } from './windowMode';

function isTauri(): boolean {
  return typeof window !== 'undefined' && (window as any).__TAURI_INTERNALS__ !== undefined;
}

// ─── Pure planning helpers (unit-tested) ─────────────────────────────────────

/** Longest we let a single timer run; guards against clock jumps and sleep. */
export const MAX_WAKE_DELAY_MS = 6 * 60 * 60 * 1000; // 6h

/**
 * Delay until the scheduler should wake. null = nothing scheduled.
 * Already-due reminders return 0; far-future ones are capped (the wake
 * re-checks and re-arms).
 */
export function nextWakeDelay(nextIso: string | null, now: Date): number | null {
  if (!nextIso) return null;
  const t = new Date(nextIso).getTime();
  if (isNaN(t)) return null;
  return Math.max(0, Math.min(t - now.getTime(), MAX_WAKE_DELAY_MS));
}

export type NotificationPlan =
  | { kind: 'toast'; todos: Todo[] }
  | { kind: 'native'; items: { title: string; body: string }[] }
  /** Both channels are off. The reminder is still logged; it just goes quietly. */
  | { kind: 'silent'; todos: Todo[] };

/**
 * Which channels the user allows. Passed in rather than read here, so this
 * function stays pure and its tests stay as they were.
 */
export type NotifyPrefs = { toasts: boolean; native: boolean };
const ALL_CHANNELS: NotifyPrefs = { toasts: true, native: true };

/**
 * Decide how a batch of due reminders is presented.
 * - focused window → in-app toasts (full text; the diary is open anyway)
 * - blurred + catch-up batch → one summary, no task text
 * - blurred normal → one notification per task; generic body if diary locked
 */
export function planNotifications(
  due: Todo[],
  focused: boolean,
  unlocked: (diaryId: string) => boolean,
  catchUp: boolean,
  prefs: NotifyPrefs = ALL_CHANNELS,
): NotificationPlan {
  // A focused window whose owner turned toasts off should not be ambushed by an
  // OS notification for the same reminder: the app is right there.
  if (focused) {
    return prefs.toasts ? { kind: 'toast', todos: due } : { kind: 'silent', todos: due };
  }
  if (!prefs.native) return { kind: 'silent', todos: due };
  if (catchUp && due.length > 1) {
    return {
      kind: 'native',
      items: [{ title: 'Planner', body: `${due.length} reminders while you were away` }],
    };
  }
  return {
    kind: 'native',
    items: due.map(t => ({
      // v0.9.0 - a reminder for a day is not a planner task and should not say so.
      title: t.kind === 'reminder' ? 'Reminder' : 'Planner Reminder',
      body: unlocked(t.diaryId) ? t.text : t.kind === 'reminder' ? 'You left yourself a reminder' : 'A planner task is due',
    })),
  };
}

// ─── Chime (moved out of App.tsx) ────────────────────────────────────────────

export function playChime(): void {
  try {
    const Ctx = window.AudioContext ?? (window as any).webkitAudioContext;
    if (!Ctx) return;
    const ctx = new Ctx();

    const osc1 = ctx.createOscillator();
    const gain1 = ctx.createGain();
    osc1.type = 'sine';
    osc1.frequency.setValueAtTime(783.99, ctx.currentTime); // G5
    gain1.gain.setValueAtTime(0, ctx.currentTime);
    gain1.gain.linearRampToValueAtTime(0.25, ctx.currentTime + 0.05);
    gain1.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 0.4);
    osc1.connect(gain1);
    gain1.connect(ctx.destination);
    osc1.start(ctx.currentTime);
    osc1.stop(ctx.currentTime + 0.4);

    const osc2 = ctx.createOscillator();
    const gain2 = ctx.createGain();
    osc2.type = 'sine';
    osc2.frequency.setValueAtTime(1046.5, ctx.currentTime + 0.08); // C6
    gain2.gain.setValueAtTime(0, ctx.currentTime + 0.08);
    gain2.gain.linearRampToValueAtTime(0.25, ctx.currentTime + 0.13);
    gain2.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 0.5);
    osc2.connect(gain2);
    gain2.connect(ctx.destination);
    osc2.start(ctx.currentTime + 0.08);
    osc2.stop(ctx.currentTime + 0.5);
  } catch (err) {
    console.error('[anamnesis/reminders] chime failed:', err);
  }
}

// ─── Permission ──────────────────────────────────────────────────────────────

/**
 * Ask for notification permission at the moment a reminder is first set.
 *
 * Asking at launch trains people to refuse a prompt for a feature they have
 * not used yet, and the refusal is invisible: the reminder looks set, then
 * silently never arrives. Asked here, the answer is available where the
 * reminder was set, so the planner can say what will happen instead.
 *
 * Returns whether native notifications may be sent.
 */
export async function ensureNotifyPermission(): Promise<boolean> {
  try {
    if (isTauri()) {
      const { isPermissionGranted, requestPermission } =
        await import('@tauri-apps/plugin-notification');
      if (await isPermissionGranted()) return true;
      return (await requestPermission()) === 'granted';
    }
    if (typeof Notification === 'undefined') return false;
    if (Notification.permission === 'granted') return true;
    if (Notification.permission === 'denied') return false;
    return (await Notification.requestPermission()) === 'granted';
  } catch {
    // A refusal and a broken permission API land in the same place: no native
    // channel. The in-app one is unaffected either way.
    return false;
  }
}

// ─── Native notification delivery ────────────────────────────────────────────

async function sendNative(title: string, body: string): Promise<void> {
  try {
    if (isTauri()) {
      const { isPermissionGranted, requestPermission, sendNotification } =
        await import('@tauri-apps/plugin-notification');
      let granted = await isPermissionGranted();
      if (!granted) granted = (await requestPermission()) === 'granted';
      if (granted) sendNotification({ title, body });
      return;
    }
    // Browser dev fallback only — the packaged app always takes the Tauri path.
    if ('Notification' in window) {
      if (Notification.permission === 'default') {
        await Notification.requestPermission().catch(() => {});
      }
      if (Notification.permission === 'granted') {
        new Notification(title, { body });
      }
    }
  } catch (err) {
    console.error('[anamnesis/reminders] native notification failed', err);
  }
}

// ─── Scheduler ───────────────────────────────────────────────────────────────

export type ReminderHandler = (todos: Todo[]) => void;

const subscribers = new Set<ReminderHandler>();

/** Subscribe to in-app reminder toasts. Returns an unsubscribe function. */
export function onReminderToasts(handler: ReminderHandler): () => void {
  subscribers.add(handler);
  return () => subscribers.delete(handler);
}

let started = false;
let timer: ReturnType<typeof setTimeout> | null = null;
let checking = false;
let lastFocusCheck = 0;
let unsubTodos: (() => void) | null = null;

async function checkNow(catchUp: boolean): Promise<void> {
  if (checking) return; // markNotified re-triggers todos-changed; don't stack
  checking = true;
  try {
    const due = await todoService.getDueReminders(new Date());
    if (due.length) {
      // Mark BEFORE presenting so a crash can never re-fire the same reminder.
      for (const t of due) await todoService.markNotified(t);
      const settings = settingsService.load();
      if (settings.notifyChime) playChime();

      // v0.8.5 - every delivery is recorded before it is shown. The catch-up
      // path collapses a batch into one line, and without this the reminders
      // inside it were unrecoverable.
      notificationLog.add(due.map(t => ({
        todoId: t.id,
        diaryId: t.diaryId,
        // The same privacy rule the native body follows: a locked diary's task
        // text does not get written down outside it.
        text: diaryService.isUnlocked(t.diaryId) ? t.text : 'A planner task was due',
        at: new Date().toISOString(),
      })));

      /*
       * v0.8.9 - "focused" has to mean on screen, not just document.hasFocus().
       *
       * A window hidden to the system tray still reports hasFocus() true and
       * visibilityState 'visible' — every DOM signal insists it is up. Trusting
       * it sends the reminder down the in-app toast path and renders it into a
       * window nobody can see, which is precisely the delivery the tray exists
       * to rescue. Only the window itself knows, so ask it.
       */
      const onScreen = await isWindowVisible();
      const plan = planNotifications(
        due,
        document.hasFocus() && onScreen,
        id => diaryService.isUnlocked(id),
        catchUp,
        { toasts: settings.notifyToasts, native: settings.notifyNative },
      );
      if (plan.kind === 'silent') {
        // Nothing to show. It is in the log, which is the point of the log.
      } else if (plan.kind === 'toast' && subscribers.size > 0) {
        subscribers.forEach(h => h(plan.todos));
      } else if (plan.kind === 'toast') {
        // No toast renderer mounted — degrade to native, if that is allowed.
        if (settings.notifyNative) {
          for (const t of plan.todos) await sendNative(t.kind === 'reminder' ? 'Reminder' : 'Planner Reminder', t.text);
        }
      } else {
        for (const item of plan.items) await sendNative(item.title, item.body);
      }
    }
  } catch (err) {
    console.error('[anamnesis/reminders] check failed', err);
  } finally {
    checking = false;
  }
  await schedule();
}

async function schedule(): Promise<void> {
  if (timer) { clearTimeout(timer); timer = null; }
  try {
    const next = await todoService.getNextReminderAt();
    const delay = nextWakeDelay(next, new Date());
    if (delay === null) return; // nothing pending → nothing runs
    timer = setTimeout(() => { void checkNow(false); }, delay);
  } catch (err) {
    console.error('[anamnesis/reminders] schedule failed', err);
  }
}

function onFocus(): void {
  // Timers stall during OS sleep; re-check on focus, throttled to 5s.
  const now = Date.now();
  if (now - lastFocusCheck < 5000) return;
  lastFocusCheck = now;
  void checkNow(false);
}

/**
 * Start the scheduler. Call once after stores are initialized (so the legacy
 * todo import has run). The first pass treats overdue reminders as catch-up.
 */
export async function startReminderService(): Promise<void> {
  if (started) return;
  started = true;
  unsubTodos = onTodosChanged(() => { void schedule(); });
  window.addEventListener('focus', onFocus);
  await checkNow(true);
}

/** Stop and reset (tests / teardown). */
export function stopReminderService(): void {
  started = false;
  if (timer) { clearTimeout(timer); timer = null; }
  unsubTodos?.();
  unsubTodos = null;
  window.removeEventListener('focus', onFocus);
  subscribers.clear();
}

/** Snooze a toast's reminder (default 10 minutes). */
export async function snoozeReminder(todo: Todo, minutes = 10): Promise<void> {
  await todoService.setReminder(todo, new Date(Date.now() + minutes * 60_000).toISOString());
}
