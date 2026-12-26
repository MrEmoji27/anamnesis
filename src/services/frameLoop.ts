/**
 * v0.8.9 — the one place that knows how to run an animation slowly.
 *
 * Two things in this app draw continuously: the ASCII shapes and the WebGL
 * backdrop. Both had their own copy of the same delicate timing code, both got
 * it subtly wrong, and both got it wrong in ways that looked fine on the
 * measurement everybody reaches for first. This module exists so there is one
 * copy, with tests.
 *
 * ## Why not just `requestAnimationFrame`
 *
 * Because rAF has no rate. The obvious cap — arm the next frame, then return
 * early on the ones you do not want — draws at the rate you asked for and
 * WAKES THE MAIN THREAD AT THE REFRESH RATE. On a 144Hz panel that is 144
 * wake-ups a second to produce 48 pictures, forever, behind a text editor.
 * Every frame-rate cap written that way buys drawing work and no idle power at
 * all, which is the half that matters on a laptop.
 *
 * ## Why not just `setTimeout`
 *
 * Because a timer has no phase. It fires at an arbitrary offset from the
 * display refresh, so the picture judders even when the average rate is exactly
 * right — which is the thing capping the rate was supposed to cure.
 *
 * ## So: a timer for WHEN, one frame callback for WHERE IT LANDS
 *
 * The timer sleeps until just before the frame is due and a single rAF puts the
 * paint on a real display frame. That gives one wake-up per drawn frame and
 * vsync alignment at the same time.
 *
 * ### The part that took measuring
 *
 * Scheduling `interval - workDone` runs SLOW, because the timer delay and the
 * wait for the next display frame ADD: 20.8ms of sleep plus up to 6.9ms of rAF
 * measured 40.5fps against a target of 48. So frames are counted from an
 * absolute deadline and the timer wakes EARLY by a slack.
 *
 * Getting the slack wrong is worse than it sounds, and it is invisible in the
 * average. Slack too large means the timer fires immediately every time, the
 * rAF lands on whatever vsync comes next, and the deadline runs ahead of real
 * time until it catches up — which produces frames alternating between two and
 * four display frames apart, averaging exactly the target and never once
 * hitting it. Measured: mean 20.83ms against a target of 20.83, and a standard
 * deviation of 5.58ms with nothing at all at the median.
 *
 * The slack has to be about HALF a display period. Wake half a frame early and
 * the next vsync is the one the deadline was aiming at, so an interval that is
 * a whole multiple of the display period stays locked to it. Which means the
 * display period has to be measured rather than assumed — this ships to 60Hz
 * and 144Hz screens — and that is what `calibrate` is for.
 */

/** A running animation. */
export type FrameLoop = {
  start(): void;
  stop(): void;
  /** True between `start` and `stop`, whether or not it is currently drawing. */
  readonly running: boolean;
};

export type FrameLoopOptions = {
  /** Target frames per second. */
  fps: number;
  /**
   * One frame. `dtMs` is real elapsed time since the previous frame, so motion
   * driven by it does not change speed when the cadence does. `gain` is the
   * quiet-while-typing multiplier, 0 while the keyboard is busy and 1 at rest.
   */
  onFrame(dtMs: number, gain: number): void;
  /**
   * Optional extra gate. Returning false holds the loop still without stopping
   * it — used for nothing yet, and the seam a "pause when the window is
   * occluded" would arrive through.
   */
  shouldRun?(): boolean;
};

/* ------------------------------------------------------------------ *
 * Quiet while typing
 * ------------------------------------------------------------------ */

/*
 * The wallpaper is the only surface in this app that can move while somebody is
 * mid-sentence, and moving is exactly what it should not do then.
 *
 * The asymmetry is the whole design. Falling is quick, because motion lingering
 * under a sentence is the thing being fixed. Rising is slow, because motion
 * arriving at full speed the instant somebody pauses to think is an attention
 * grab of its own — worse than never having stopped.
 */

/** Stillness holds this long after the last keystroke. */
export const QUIET_HOLD_MS = 1100;
/** Motion falls away over this. */
export const QUIET_FALL_MS = 220;
/** And comes back over this much longer. */
export const QUIET_RISE_MS = 1900;

let watchers = 0;
let lastKeyAt = -Infinity;
let gainValue = 1;
let gainAt = 0;

function onTyping() {
  lastKeyAt = performance.now();
}

/** Whether the keyboard has been busy recently enough to hold things still. */
export function typingNow(now: number): boolean {
  return now - lastKeyAt < QUIET_HOLD_MS;
}

/**
 * The current motion multiplier, advanced to `now`.
 *
 * Advanced by ELAPSED TIME rather than by a per-call delta, so it does not
 * matter how many loops read it or how often. The first version kept a
 * per-frame accumulator stepped by whichever loop happened to be running,
 * which meant two loops advanced it twice as fast as one, and a loop that
 * stopped froze it for everybody else.
 */
export function motionGain(now: number): number {
  const dt = gainAt ? Math.min(500, now - gainAt) : 0;
  gainAt = now;
  const perMs = typingNow(now) ? -1 / QUIET_FALL_MS : 1 / QUIET_RISE_MS;
  gainValue = Math.max(0, Math.min(1, gainValue + perMs * dt));
  return gainValue;
}

/** There is no keyboard without a document, and this module is imported by
 *  tests and by any code path that runs before one exists. */
function hasDocument(): boolean {
  return typeof document !== 'undefined' && typeof document.addEventListener === 'function';
}

function watchTyping() {
  if (watchers++ > 0) return;
  if (!hasDocument()) return;
  // Capture, so it counts inside the editor's own handlers, and passive so it
  // can never delay a keystroke reaching the page.
  document.addEventListener('keydown', onTyping, { capture: true, passive: true });
  document.addEventListener('input', onTyping, { capture: true, passive: true });
}

function unwatchTyping() {
  if (--watchers > 0) return;
  watchers = 0;
  if (hasDocument()) {
    document.removeEventListener('keydown', onTyping, { capture: true });
    document.removeEventListener('input', onTyping, { capture: true });
  }
  gainValue = 1;
  gainAt = 0;
  lastKeyAt = -Infinity;
}

/** Test seam: forget every listener and reset the gain. */
export function resetTypingWatch() {
  if (watchers > 0 && hasDocument()) {
    document.removeEventListener('keydown', onTyping, { capture: true });
    document.removeEventListener('input', onTyping, { capture: true });
  }
  watchers = 0;
  gainValue = 1;
  gainAt = 0;
  lastKeyAt = -Infinity;
}

/* ------------------------------------------------------------------ *
 * The display period
 * ------------------------------------------------------------------ */

/** Measured refresh period in ms. 60Hz until something better is known. */
let displayPeriod = 16.7;
let calibrating = false;

/**
 * Measure the refresh period from a short burst of consecutive frames.
 *
 * It cannot be derived from the loop's own frames: those are one interval
 * apart, not one refresh apart, and using them is precisely the bug described
 * at the top of this file — the slack converges on the interval, the timer
 * stops sleeping, and the pacing goes bimodal.
 *
 * Six frames, once, costs nothing and is the only honest way to know.
 */
function calibrate(): void {
  if (calibrating || typeof requestAnimationFrame !== 'function') return;
  calibrating = true;
  const gaps: number[] = [];
  let previous = 0;
  const step = (now: number) => {
    if (previous) gaps.push(now - previous);
    previous = now;
    if (gaps.length < 6) { requestAnimationFrame(step); return; }
    gaps.sort((a, b) => a - b);
    const median = gaps[gaps.length >> 1];
    // Sanity: anything outside 240Hz..30Hz is a throttled or hidden window.
    if (median > 3 && median < 34) displayPeriod = median;
    calibrating = false;
  };
  requestAnimationFrame(step);
}

/** Test seam. */
export function setDisplayPeriodForTest(ms: number) { displayPeriod = ms; }
export function displayPeriodMs() { return displayPeriod; }

/* ------------------------------------------------------------------ *
 * The loop
 * ------------------------------------------------------------------ */

export function createFrameLoop(options: FrameLoopOptions): FrameLoop {
  const interval = 1000 / options.fps;

  let running = false;
  let timer = 0;
  let raf = 0;
  let due = 0;
  let previous = 0;

  const clearPending = () => {
    if (timer) clearTimeout(timer);
    if (raf && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(raf);
    timer = 0;
    raf = 0;
  };

  const schedule = (delay: number) => {
    if (timer) clearTimeout(timer);
    // Bare `setTimeout`, not `window.setTimeout`: this module is imported by
    // tests that run without a DOM, and the two are the same function.
    timer = setTimeout(wake, Math.max(0, delay)) as unknown as number;
  };

  function wake() {
    timer = 0;
    if (!running) return;
    if (typeof requestAnimationFrame !== 'function') { frame(performance.now()); return; }
    raf = requestAnimationFrame(frame);
  }

  function frame(now: number) {
    raf = 0;
    if (!running) return;

    const dtMs = previous ? Math.min(250, now - previous) : interval;
    previous = now;

    const gain = motionGain(now);
    const allowed = options.shouldRun ? safeGate(options.shouldRun) : true;

    if (gain > 0 && allowed) options.onFrame(dtMs, gain);

    if (gain === 0 || !allowed) {
      /*
       * Held still. Stop running at the frame rate and just look again when the
       * hold is due to expire. This is the point of the mechanism: while
       * somebody types the loop is not idling, it has stopped scheduling
       * itself, and a diary is mostly typing.
       */
      due = 0;
      schedule(Math.max(80, QUIET_HOLD_MS - (now - lastKeyAt)));
      return;
    }

    due = due ? due + interval : now + interval;
    // Far behind — a hidden window, a long GC. Start again rather than burst.
    if (performance.now() - due > interval * 3) due = performance.now() + interval;
    // Wake HALF a display period early, so the vsync the deadline was aiming
    // at is the one the frame callback lands on. See the header.
    schedule(due - performance.now() - displayPeriod / 2);
  }

  return {
    get running() { return running; },
    start() {
      if (running) return;
      running = true;
      due = 0;
      previous = 0;
      watchTyping();
      calibrate();
      schedule(0);
    },
    stop() {
      if (!running) return;
      running = false;
      clearPending();
      unwatchTyping();
    },
  };
}

/** A gate that throws must not take the loop down with it. */
function safeGate(gate: () => boolean): boolean {
  try {
    return gate();
  } catch {
    return true;
  }
}
