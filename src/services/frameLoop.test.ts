/**
 * v0.8.9 — the shared frame loop.
 *
 * Every bug this module was extracted to fix was invisible in the measurement
 * you reach for first. The rAF cap drew at the right rate while waking 144
 * times a second. The deadline scheduler hit its target average exactly and
 * put nothing at all at the median. So these tests assert wake-ups and pacing,
 * not rates.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  QUIET_HOLD_MS,
  createFrameLoop,
  motionGain,
  resetTypingWatch,
  setDisplayPeriodForTest,
  typingNow,
} from './frameLoop';

/**
 * A fake display and clock.
 *
 * rAF fires on a fixed grid so pacing can be asserted: a callback armed part
 * way through a refresh lands on the next boundary, exactly as a real one does.
 */
function harness(opts: { fps: number; period?: number; gate?: () => boolean }) {
  const period = opts.period ?? 6.944;          // 144Hz
  setDisplayPeriodForTest(period);

  let now = 0;
  const timers: Array<{ at: number; fn: () => void; id: number }> = [];
  const rafs: Array<{ at: number; fn: (t: number) => void; id: number }> = [];
  let nextId = 1;

  const g = globalThis as Record<string, unknown>;
  const saved = {
    setTimeout: g.setTimeout, clearTimeout: g.clearTimeout,
    requestAnimationFrame: g.requestAnimationFrame,
    cancelAnimationFrame: g.cancelAnimationFrame,
    document: g.document,
  };

  g.setTimeout = (fn: () => void, ms: number) => {
    const id = nextId++;
    timers.push({ at: now + Math.max(0, ms || 0), fn, id });
    return id;
  };
  g.clearTimeout = (id: number) => {
    const i = timers.findIndex(t => t.id === id);
    if (i >= 0) timers.splice(i, 1);
  };
  g.requestAnimationFrame = (fn: (t: number) => void) => {
    const id = nextId++;
    // The next refresh boundary at or after now.
    const at = Math.ceil((now + 1e-9) / period) * period;
    rafs.push({ at, fn, id });
    return id;
  };
  g.cancelAnimationFrame = (id: number) => {
    const i = rafs.findIndex(r => r.id === id);
    if (i >= 0) rafs.splice(i, 1);
  };
  const listeners: Record<string, Array<() => void>> = {};
  g.document = {
    addEventListener: (t: string, fn: () => void) => { (listeners[t] ??= []).push(fn); },
    removeEventListener: (t: string, fn: () => void) => {
      const a = listeners[t]; if (!a) return;
      const i = a.indexOf(fn); if (i >= 0) a.splice(i, 1);
    },
  };
  const nowSpy = vi.spyOn(performance, 'now').mockImplementation(() => now);

  const frames: number[] = [];
  const gains: number[] = [];
  let rafFires = 0;
  const loop = createFrameLoop({
    fps: opts.fps,
    shouldRun: opts.gate,
    onFrame: (_dt, gain) => { frames.push(now); gains.push(gain); },
  });

  /** Advance the clock, firing timers and refreshes in true time order. */
  const run = (ms: number) => {
    const end = now + ms;
    for (;;) {
      const t = timers.length ? Math.min(...timers.map(x => x.at)) : Infinity;
      const r = rafs.length ? Math.min(...rafs.map(x => x.at)) : Infinity;
      const next = Math.min(t, r);
      if (!(next <= end)) break;
      now = next;
      if (r <= t) {
        const i = rafs.findIndex(x => x.at === r);
        const item = rafs.splice(i, 1)[0];
        rafFires++;
        item.fn(now);
      } else {
        const i = timers.findIndex(x => x.at === t);
        timers.splice(i, 1)[0].fn();
      }
    }
    now = end;
  };

  return {
    loop, frames, gains, period,
    rafFires: () => rafFires,
    pending: () => ({ timers: timers.length, rafs: rafs.length }),
    type() { listeners.keydown?.forEach(fn => fn()); },
    at: () => now,
    gaps() { return frames.slice(1).map((t, i) => +(t - frames[i]).toFixed(3)); },
    run,
    restore() {
      nowSpy.mockRestore();
      for (const [k, v] of Object.entries(saved)) {
        if (v === undefined) delete g[k]; else g[k] = v;
      }
      resetTypingWatch();
    },
  };
}

afterEach(() => { resetTypingWatch(); });

describe('createFrameLoop', () => {
  it('draws at the rate it was given', () => {
    const h = harness({ fps: 48 });
    h.loop.start();
    h.run(2000);
    // 48fps over two seconds, allowing for the first frame and the last edge.
    expect(h.frames.length).toBeGreaterThanOrEqual(92);
    expect(h.frames.length).toBeLessThanOrEqual(99);
    h.restore();
  });

  it('paces evenly when the interval is a multiple of the refresh', () => {
    /*
     * THE regression. 48fps on a 144Hz panel is exactly three refreshes per
     * frame, which is the entire reason 48 was chosen over 60. The first
     * implementation derived its slack from its own frame gaps rather than the
     * refresh period, so the timer stopped sleeping and frames came two and
     * four refreshes apart, averaging three and hitting it essentially never:
     * measured mean 20.83ms against a target of 20.83, sd 5.58.
     *
     * The average is the one number that cannot see this. Assert the spread.
     */
    const h = harness({ fps: 48, period: 6.944 });
    h.loop.start();
    h.run(2000);
    const gaps = h.gaps().slice(2);           // let the deadline settle
    const target = 3 * h.period;
    for (const gap of gaps) {
      expect(Math.abs(gap - target), `gap ${gap} is not ${target.toFixed(2)}`).toBeLessThan(1);
    }
    h.restore();
  });

  it('wakes once per drawn frame, not once per refresh', () => {
    /*
     * The finding that started all of this: a cap written as "arm rAF, then
     * return early" draws 48 times a second and wakes 144 times. One frame
     * callback per drawn frame is the whole point.
     */
    const h = harness({ fps: 48 });
    h.loop.start();
    h.run(1000);
    // Plus the one-time calibration burst, which is seven frames on start and
    // is the price of knowing the refresh period at all.
    expect(h.rafFires()).toBeLessThanOrEqual(h.frames.length + 8);
    // And well under the refresh rate it would otherwise sit at.
    expect(h.rafFires()).toBeLessThan(80);
    h.restore();
  });

  it('holds still while the keyboard is busy, then eases back', () => {
    const h = harness({ fps: 48 });
    h.loop.start();
    h.run(400);
    const running = h.frames.length;
    expect(running).toBeGreaterThan(10);

    // Type steadily for a while.
    const before = h.frames.length;
    for (let i = 0; i < 20; i++) { h.type(); h.run(100); }
    const duringTyping = h.frames.length - before;
    // A handful of frames while the gain falls, then nothing.
    expect(duringTyping).toBeLessThan(20);

    // And it comes back after the hold.
    const beforeQuiet = h.frames.length;
    h.run(3000);
    expect(h.frames.length - beforeQuiet).toBeGreaterThan(60);
    h.restore();
  });

  it('stops scheduling at the frame rate once fully still', () => {
    // While the gain is zero the loop must not be idling at 48fps -- it should
    // be looking again about once per hold. This is where the battery goes.
    const h = harness({ fps: 48 });
    h.loop.start();
    h.run(200);
    for (let i = 0; i < 6; i++) { h.type(); h.run(100); }
    const settled = h.frames.length;
    // Keep typing, but sparsely, so the gain stays pinned at zero.
    for (let i = 0; i < 10; i++) { h.type(); h.run(300); }
    expect(h.frames.length - settled, 'still ticking at frame rate while typing')
      .toBeLessThan(14);
    h.restore();
  });

  it('leaves nothing pending after stop', () => {
    // A timer or a frame callback surviving teardown is a loop that keeps
    // waking forever holding a dead closure.
    const h = harness({ fps: 48 });
    h.loop.start();
    h.run(300);
    h.loop.stop();
    expect(h.pending()).toEqual({ timers: 0, rafs: 0 });
    const after = h.frames.length;
    h.run(2000);
    expect(h.frames.length, 'kept drawing after stop').toBe(after);
    expect(h.loop.running).toBe(false);
    h.restore();
  });

  it('is idempotent on start and stop', () => {
    const h = harness({ fps: 48 });
    h.loop.start();
    h.loop.start();                 // must not arm a second chain
    h.run(500);
    const once = h.frames.length;
    h.restore();

    const h2 = harness({ fps: 48 });
    h2.loop.start();
    h2.run(500);
    expect(h.frames.length).toBe(once);
    expect(Math.abs(h2.frames.length - once)).toBeLessThanOrEqual(2);
    h2.loop.stop();
    h2.loop.stop();
    expect(h2.pending()).toEqual({ timers: 0, rafs: 0 });
    h2.restore();
  });

  it('survives a gate that throws', () => {
    // A broken gate must not take the wallpaper down. Erring toward running is
    // the safe direction: a wallpaper that moves when it should be still is a
    // nuisance, one that dies is a bug report.
    const h = harness({ fps: 48, gate: () => { throw new Error('nope'); } });
    h.loop.start();
    expect(() => h.run(500)).not.toThrow();
    expect(h.frames.length).toBeGreaterThan(10);
    h.restore();
  });

  it('holds still while a gate refuses, and resumes when it relents', () => {
    let open = false;
    const h = harness({ fps: 48, gate: () => open });
    h.loop.start();
    h.run(1000);
    expect(h.frames.length, 'drew while the gate was shut').toBe(0);
    open = true;
    h.run(500);
    expect(h.frames.length).toBeGreaterThan(10);
    h.restore();
  });
});

describe('motionGain', () => {
  it('does not run twice as fast when two loops read it', () => {
    /*
     * The first version kept a per-frame accumulator that whichever loop was
     * running stepped, so two loops advanced it at double speed and a loop
     * that stopped froze it for the other. It advances by ELAPSED TIME now, so
     * the number of readers cannot matter.
     */
    resetTypingWatch();
    const solo = (() => { motionGain(0); return motionGain(1000); })();
    resetTypingWatch();
    const duo = (() => {
      motionGain(0); motionGain(0);
      motionGain(1000); motionGain(1000);
      return motionGain(1000);
    })();
    expect(duo).toBeCloseTo(solo, 6);
  });

  it('is clamped to 0..1', () => {
    resetTypingWatch();
    motionGain(0);
    expect(motionGain(100000)).toBe(1);
  });
});

describe('typingNow', () => {
  it('is false with no keystroke ever seen', () => {
    // -Infinity, not 0: at 0 the very first frame of a session would read as
    // "typing" for the first second and hold the wallpaper still on load.
    resetTypingWatch();
    expect(typingNow(0)).toBe(false);
    expect(typingNow(QUIET_HOLD_MS / 2)).toBe(false);
  });
});
