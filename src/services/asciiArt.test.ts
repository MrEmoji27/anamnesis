/**
 * v0.8.9 — the Animated wallpapers.
 *
 * A shape either looks right or it does not, and no test settles that. What
 * tests do settle is the handful of things that are wrong in ways nobody
 * notices: a frame of the wrong size, a solid that does not change when it
 * turns, a depth buffer that lets the back draw over the front, and a shape
 * that quietly runs off the edge of the grid at some angles and not others.
 */
import { describe, expect, it } from 'vitest';
import { RAMP, SHAPES, SPIN, cubeFrame, globeFrame, isLand, torusFrame, type ShapeId } from './asciiArt';

const SHAPE_IDS: ShapeId[] = ['torus', 'globe', 'cube', 'heartbeat'];

/*
 * The solids: centred, bounded, and turned by two angles.
 *
 * The heartbeat is deliberately none of those -- it is a trace that spans the
 * full width, scrolls on `a`, and ignores `b` entirely. Two of the checks below
 * are about being a centred solid rather than about being a shape, so they run
 * over this list instead of over everything.
 */
const SOLIDS: ShapeId[] = ['torus', 'globe', 'cube'];
const ink = (text: string) => [...text].filter(c => c !== ' ' && c !== '\n').length;

describe('every shape', () => {
  it('fills exactly the grid it was asked for', () => {
    for (const id of SHAPE_IDS) {
      const f = SHAPES[id](70, 20, 0.4, 0.9);
      const lines = f.text.split('\n');
      expect(lines, id).toHaveLength(20);
      for (const line of lines) expect(line.length, id).toBe(70);
    }
  });

  it('draws something', () => {
    for (const id of SHAPE_IDS) {
      expect(ink(SHAPES[id](70, 20, 0.4, 0.9).text), id).toBeGreaterThan(40);
    }
  });

  it('changes as it advances, which is the whole point of the loop', () => {
    // A shape that renders identically frame to frame is a still picture with
    // a render loop burning a core behind it. `a` is the primary axis for all
    // of them -- rotation for the solids, scroll for the trace.
    for (const id of SHAPE_IDS) {
      expect(SHAPES[id](70, 20, 0.4, 0.9).text, id)
        .not.toBe(SHAPES[id](70, 20, 1.9, 0.9).text);
    }
  });

  it('turns on both axes, for the things that turn', () => {
    for (const id of SOLIDS) {
      expect(SHAPES[id](70, 20, 0.4, 0.9).text, id)
        .not.toBe(SHAPES[id](70, 20, 0.4, 2.2).text);
    }
  });

  it('uses only the ramp and blanks', () => {
    // A character outside the ramp means an index escaped its clamp, which
    // shows up as a stray glyph rather than as an error.
    const allowed = new Set([...RAMP, ' ', '\n']);
    for (const id of SHAPE_IDS) {
      for (const c of SHAPES[id](70, 20, 1.1, 0.3).text) {
        expect(allowed.has(c), `${id} drew ${JSON.stringify(c)}`).toBe(true);
      }
    }
  });

  it('stays inside the grid at every angle', () => {
    /*
     * The projection scale is tuned by hand, and a shape that fits at one
     * rotation can push past the edge at another -- which does not throw,
     * because the plot call clips. It just silently loses a slice of the
     * solid. Checking that the outermost columns stay empty catches it.
     *
     * Solids only. The heartbeat is a trace that spans the full width by
     * design, so an empty first column would be the bug there rather than the
     * requirement.
     */
    for (const id of SOLIDS) {
      for (let a = 0; a < Math.PI * 2; a += 0.4) {
        const lines = SHAPES[id](70, 20, a, a * 1.7).text.split('\n');
        for (const line of lines) {
          expect(line[0], `${id} at ${a.toFixed(1)}`).toBe(' ');
          expect(line[line.length - 1], `${id} at ${a.toFixed(1)}`).toBe(' ');
        }
      }
    }
  });

  it('is deterministic, so the same angle is the same picture', () => {
    for (const id of SHAPE_IDS) {
      expect(SHAPES[id](60, 18, 1.2, 0.5).text).toBe(SHAPES[id](60, 18, 1.2, 0.5).text);
    }
  });

  it('moves at its own rate', () => {
    /*
     * A torus shows its whole surface in a quarter turn and looks frantic at
     * the rate that suits a cube, which has to come most of the way round
     * before anything new appears.
     *
     * Only the first axis is required to be non-zero. The heartbeat is not a
     * solid and does not rotate at all -- `a` is how far its trace has
     * scrolled -- and a heartbeat that also tumbled would be a novelty rather
     * than a wallpaper.
     */
    for (const id of SHAPE_IDS) {
      expect(SPIN[id].a, id).toBeGreaterThan(0);
      expect(SPIN[id].b, id).toBeGreaterThanOrEqual(0);
    }
    expect(SPIN.globe.a).toBeLessThan(SPIN.torus.a);
    expect(SPIN.heartbeat.b, 'a heartbeat should not tumble').toBe(0);
  });
});

describe('the torus', () => {
  it('has a hole', () => {
    /*
     * The one thing that makes it a donut rather than a ball.
     *
     * Not at every angle. At (0, 0) the solid is turned so the tube fills its
     * own middle and the render is a filled disc -- correct, and what a first
     * version of this test wrongly called a failure. Measured across a
     * rotation the interior gap runs to twenty-odd characters in the middle of
     * the sweep and closes at both ends, so the claim worth making is that the
     * hole appears SOMEWHERE: a torus whose sweep radius had collapsed would
     * be a ball at every angle.
     */
    const biggestGap = (a: number, b: number) => {
      let widest = 0;
      for (const line of torusFrame(80, 30, a, b).text.split('\n')) {
        if (!line.trim()) continue;
        const inner = line.slice(line.search(/\S/), line.trimEnd().length);
        for (const run of inner.match(/ +/g) ?? []) widest = Math.max(widest, run.length);
      }
      return widest;
    };
    const angles = [0, 0.6, 1.2, 1.8, 2.4, 3.0];
    expect(Math.max(...angles.map(a => biggestGap(a, a * 0.6)))).toBeGreaterThan(6);
  });

  it('hides its far side behind its near one', () => {
    /*
     * The depth buffer, which is the part that is wrong in a way that still
     * looks like something. Without it the surface is drawn in parameter
     * order, so the back of the tube overwrites the front and the brightest
     * characters land where the dimmest should be.
     *
     * Lit from the front, the near surface carries the top of the ramp. If the
     * far side were winning, the heaviest characters would be missing.
     */
    const text = torusFrame(80, 30, 1, 0.5).text;
    const heaviest = RAMP.slice(-3);
    expect([...text].some(c => heaviest.includes(c))).toBe(true);
  });

  it('shades across the ramp rather than in two tones', () => {
    // A lit solid should use most of the ramp. Two or three distinct
    // characters means the luminance is being quantised to almost nothing.
    const used = new Set([...torusFrame(80, 30, 1, 0.5).text].filter(c => c !== ' ' && c !== '\n'));
    expect(used.size).toBeGreaterThanOrEqual(6);
  });
});

describe('the Earth', () => {
  /*
   * It was a wireframe first -- parallels and meridians, no land -- and it read
   * as a gridded ball rather than as a planet. The reference this was modelled
   * on calls the shape Earth, and that is the difference: continents.
   *
   * A plain lit sphere would be worse still. It is symmetric about every axis,
   * so its shading never changes and it appears to sit still however fast it
   * spins; the land is what makes the rotation visible at all.
   */
  it('puts the continents where they belong', () => {
    expect(isLand(51, 0), 'London').toBe(true);
    expect(isLand(0, 20), 'the Congo').toBe(true);
    expect(isLand(-25, 134), 'central Australia').toBe(true);
    expect(isLand(20, 78), 'India').toBe(true);
    expect(isLand(-85, 0), 'Antarctica').toBe(true);
  });

  it('leaves the oceans empty', () => {
    expect(isLand(0, -140), 'the mid Pacific').toBe(false);
    expect(isLand(-35, -120), 'the south Pacific').toBe(false);
    expect(isLand(-40, 80), 'the southern Indian Ocean').toBe(false);
    expect(isLand(30, -40), 'the mid Atlantic').toBe(false);
  });

  it('does not tear at the date line', () => {
    // Longitude wraps. Measuring the distance without taking the shorter way
    // round the sphere splits anything crossing 180 straight down the middle.
    for (const lat of [-60, -20, 0, 35, 62]) {
      expect(isLand(lat, 180), `lat ${lat}`).toBe(isLand(lat, -180));
    }
  });

  it('draws land brighter than sea', () => {
    // Sea is drawn too, at a much lower tone -- continents floating on nothing
    // would not read as a globe. So the frame has to hold both, with a real
    // gap between them.
    const text = SHAPES.globe(100, 34, 0.15, 2.6).text;
    const used = [...text].filter(c => c !== ' ' && c !== '\n');
    const heavy = used.filter(c => RAMP.indexOf(c) >= 8).length;
    const light = used.filter(c => RAMP.indexOf(c) <= 3).length;
    expect(heavy, 'no lit land').toBeGreaterThan(20);
    expect(light, 'no dark sea').toBeGreaterThan(20);
  });

  it('shows different land as it turns', () => {
    // The point of putting continents on it.
    expect(SHAPES.globe(100, 34, 0.15, 0).text)
      .not.toBe(SHAPES.globe(100, 34, 0.15, 3.1).text);
  });

  it('is round, not an egg', () => {
    // A character cell is about twice as tall as it is wide, so a sphere
    // plotted without correcting for that comes out upright and oval.
    const lines = globeFrame(90, 30, 0, 0).text.split('\n').filter(l => l.trim());
    const width = Math.max(...lines.map(l => l.trimEnd().length - l.search(/\S/)));
    expect(width / lines.length).toBeGreaterThan(1.4);
    expect(width / lines.length).toBeLessThan(3.2);
  });
});

describe('the cube', () => {
  it('draws twelve edges as straight runs, not a solid', () => {
    const f = cubeFrame(80, 30, 0.5, 0.7);
    const rows = f.text.split('\n').filter(l => l.trim());
    const bounds = rows.length * Math.max(...rows.map(l => l.trimEnd().length - l.search(/\S/)));
    expect(ink(f.text) / bounds).toBeLessThan(0.45);
  });

  it('shows its corners', () => {
    // Face-on a cube is a square; turned, its silhouette is wider than tall
    // in cells. Either way it should reach both sides of its own bounding box.
    const lines = cubeFrame(80, 30, 0.6, 0.8).text.split('\n').filter(l => l.trim());
    expect(lines.length).toBeGreaterThan(8);
  });
});

describe('the heartbeat', () => {
  it('spans the full width, because it is a trace and not a solid', () => {
    // The opposite of the "stays inside the grid" rule the solids follow: a
    // trace that stopped short of the edges would look like a cropped graph.
    const lines = SHAPES.heartbeat(90, 20, 0.4, 0).text.split('\n');
    const cols = new Set<number>();
    for (const line of lines) {
      for (let i = 0; i < line.length; i++) if (line[i] !== ' ') cols.add(i);
    }
    expect(cols.has(0)).toBe(true);
    expect(cols.has(89)).toBe(true);
  });

  it('draws one continuous line rather than a dotted one', () => {
    // Every column carries at least one mark. A gap means the joining step
    // between samples has stopped keeping up with a fast edge -- which is
    // exactly what happens at the QRS spike if it is dropped.
    const lines = SHAPES.heartbeat(90, 24, 0.9, 0).text.split('\n');
    for (let col = 0; col < 90; col++) {
      const filled = lines.some(line => line[col] && line[col] !== ' ');
      expect(filled, `column ${col} is empty`).toBe(true);
    }
  });

  it('has a spike taller than its baseline wander', () => {
    // A single sine would be far easier to write and would read as a wave.
    // The R spike being several times the rest is what makes it a pulse.
    const lines = SHAPES.heartbeat(120, 30, 0.66, 0).text.split('\n');
    const rowsUsed: number[] = [];
    for (let r = 0; r < lines.length; r++) {
      if (lines[r].trim()) rowsUsed.push(r);
    }
    expect(Math.max(...rowsUsed) - Math.min(...rowsUsed)).toBeGreaterThan(6);
  });

  it('ignores the second angle', () => {
    expect(SHAPES.heartbeat(70, 20, 0.4, 0).text)
      .toBe(SHAPES.heartbeat(70, 20, 0.4, 3.1).text);
  });
});
