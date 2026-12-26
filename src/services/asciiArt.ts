/**
 * The Animated wallpapers: 3D shapes drawn in text, a frame at a time.
 *
 * Every other wallpaper is a CSS image the compositor slides about for free.
 * These are a real render loop, so they can show a turning solid and they can
 * never cost nothing. The picker keeps the two kinds apart for that reason.
 *
 * ## How it draws
 *
 * One ray per half character. Each ray either misses, or lands on the solid and
 * brings back how much light is there. The first version worked the other way
 * round, walking the surface and plotting dots: it had to guess how many dots
 * were enough, left holes when it guessed low, and burned a core when it
 * guessed high. A ray cannot leave a hole.
 *
 * ## Everything here is pure
 *
 * A shape takes a size and two numbers and returns a string. No DOM, no clock,
 * no state. The loop lives in `backgroundLayers`.
 */
import { isLand } from './landMask';

export { isLand };

/** Light to dark, as ink on the page. The ramp from Andy Sloane's donut.c. */
export const RAMP = '.,-~:;=!*#$@';

export type Frame = { cols: number; rows: number; text: string };

/**
 * How wide a character cell is for its height.
 *
 * It depends on the font the machine picked, so `backgroundLayers` measures it
 * and passes it in. This is only for callers that have nothing to measure.
 */
export type Aspect = number;
const CELL_ASPECT = 0.5;

const glyph = (tone: number) =>
  RAMP[Math.max(0, Math.min(RAMP.length - 1, Math.floor(tone * RAMP.length)))];

/** The viewer sits this far in front of the middle, looking along +z. */
const EYE = 5;
const MISS = -1;

type Vec = [number, number, number];
const unit = ([x, y, z]: Vec): Vec => {
  const n = Math.sqrt(x * x + y * y + z * z);
  return [x / n, y / n, z / n];
};

/** Over the viewer's left shoulder, for all of them, so they look like a set. */
const LIGHT = unit([-0.52, 0.66, -0.62]);

/** Light found along one ray from the eye, 0 to 1, or MISS. `dir` is unit length. */
type Trace = (dx: number, dy: number, dz: number) => number;

/**
 * Trace a solid that fits in a ball of `radius`.
 *
 * `fill` is how much of the tighter side of the grid that ball takes up, seen
 * from the eye. Under 1, whatever is inside can turn any way it likes and never
 * touch the edge.
 *
 * A cell is about twice as tall as it is wide, so it gets two rays, one above
 * the other. A cell only half covered comes out half as heavy, which is what
 * takes the stairs off the outline.
 */
function render(cols: number, rows: number, aspect: Aspect, radius: number, fill: number,
                trace: Trace): Frame {
  const seen = radius / Math.sqrt(EYE * EYE - radius * radius);
  // Both in cells: rows are the taller unit, so a row is worth 1 / aspect columns.
  const scale = fill * Math.min(cols / 2, rows / 2 / aspect) / seen;
  const reach = scale * seen;
  const lines: string[] = [];

  for (let row = 0; row < rows; row++) {
    const y = (rows / 2 - row - 0.5) / aspect;
    let line = '';
    if (Math.abs(y) < reach + 2) {
      for (let col = 0; col < cols; col++) {
        const x = col + 0.5 - cols / 2;
        if (x * x + y * y > (reach + 2) * (reach + 2)) { line += ' '; continue; }
        let sum = 0, hits = 0;
        for (let half = -0.25; half < 0.5; half += 0.5) {
          const vx = x / scale, vy = (y - half / aspect) / scale;
          const n = 1 / Math.sqrt(vx * vx + vy * vy + 1);
          const tone = trace(vx * n, vy * n, n);
          if (tone !== MISS) { sum += tone; hits++; }
        }
        line += hits === 0 ? ' ' : glyph(sum / 2);
      }
    } else line = ' '.repeat(cols);
    lines.push(line);
  }
  return { cols, rows, text: lines.join('\n') };
}

/**
 * The donut. Andy Sloane's, which is the reason anybody knows you can do this.
 *
 * A tube one unit thick swept two units out. Each ray steps along by however
 * far the surface is at least away, which gets there in a handful of steps, and
 * a second ray from there towards the light says whether the donut is standing
 * in its own way. That shadow is what makes the hole look like a hole. The side
 * facing away from the light is dim, not missing: it used to be left out, and
 * the donut looked bitten.
 */
export function torusFrame(cols: number, rows: number, a: number, b: number,
  aspect: Aspect = CELL_ASPECT): Frame {
  const R = 2, r = 1;
  const cosA = Math.cos(a), sinA = Math.sin(a);
  const cosB = Math.cos(b), sinB = Math.sin(b);

  // Turning the ray the other way is cheaper than turning the donut.
  const turn = (x: number, y: number, z: number): Vec => {
    const x1 = x * cosB + y * sinB, y1 = y * cosB - x * sinB;
    return [x1, y1 * cosA + z * sinA, z * cosA - y1 * sinA];
  };
  const distance = (x: number, y: number, z: number) => {
    const q = Math.sqrt(x * x + z * z) - R;
    return Math.sqrt(q * q + y * y) - r;
  };
  const [ox, oy, oz] = turn(0, 0, -EYE);
  const [lx, ly, lz] = turn(...LIGHT);

  return render(cols, rows, aspect, R + r, 0.78, (vx, vy, vz) => {
    const [dx, dy, dz] = turn(vx, vy, vz);
    // Straight to the ball around it. Empty space takes the most steps.
    const mid = -(ox * dx + oy * dy + oz * dz);
    const room = (R + r) * (R + r) - (EYE * EYE - mid * mid);
    if (room < 0) return MISS;
    const half = Math.sqrt(room);

    let t = mid - half;
    const end = mid + half;
    for (let step = 0; ; step++) {
      const d = distance(ox + dx * t, oy + dy * t, oz + dz * t);
      if (d < 0.012) break;
      t += d;
      if (t > end || step > 40) return MISS;
    }
    const x = ox + dx * t, y = oy + dy * t, z = oz + dz * t;
    const ring = Math.sqrt(x * x + z * z);
    const nx = x - x * R / ring, ny = y, nz = z - z * R / ring;
    const facing = nx * lx + ny * ly + nz * lz;
    if (facing <= 0) return 0.05 + 0.10 * (1 + facing);

    let lit = 1;
    for (let s = 0.12, step = 0; s < 4 && step < 14; step++) {
      const d = distance(x + lx * s, y + ly * s, z + lz * s);
      if (d < 0.02) { lit = 0; break; }
      lit = Math.min(lit, 6 * d / s);
      s += d;
    }
    return 0.15 + 0.85 * facing * (0.12 + 0.88 * lit);
  });
}

/** The Earth leans. */
const TILT = 23.4 * Math.PI / 180;
/** What faces you when it starts: Africa and Europe. */
const FIRST_LON = 18;

/**
 * The Earth, with the sun on it.
 *
 * `b` spins it, west to east like the real one. `a` rocks it a little so both
 * poles get a turn. It does not add up: a planet that slowly rolls onto its
 * head is not a planet.
 *
 * The first two versions were a wireframe and then fourteen ellipses, and both
 * had east on the left.
 */
export function globeFrame(cols: number, rows: number, a: number, b: number,
  aspect: Aspect = CELL_ASPECT): Frame {
  const nod = 0.3 * Math.sin(a);
  const cosN = Math.cos(nod), sinN = Math.sin(nod);
  const cosT = Math.cos(TILT), sinT = Math.sin(TILT);
  const DEG = 180 / Math.PI;
  const [lx, ly, lz] = LIGHT;

  return render(cols, rows, aspect, 1, 0.72, (dx, dy, dz) => {
    const mid = EYE * dz;
    const room = 1 - EYE * EYE + mid * mid;
    if (room < 0) return MISS;
    const t = mid - Math.sqrt(room);
    const x = dx * t, y = dy * t, z = dz * t - EYE;

    // Back to a globe standing upright: undo the nod, then the lean.
    const y1 = y * cosN + z * sinN, z1 = z * cosN - y * sinN;
    const x2 = x * cosT - y1 * sinT, y2 = x * sinT + y1 * cosT;
    const lat = Math.asin(Math.max(-1, Math.min(1, y2))) * DEG;
    const lon = Math.atan2(x2, -z1) * DEG + FIRST_LON - b * DEG;

    const sun = x * lx + y * ly + z * lz;
    const day = Math.max(0, Math.min(1, sun * 1.15 + 0.12));
    if (isLand(lat, lon)) return 0.30 + 0.69 * day;
    // Air catches the light along the edge, so the sea does not just stop.
    const edge = 1 + z;
    return 0.02 + 0.13 * day + 0.28 * day * edge * edge * edge;
  });
}

/**
 * A cube made of twelve beams.
 *
 * It was twelve lines a character thick. A line has no sides, so nothing told
 * near from far and it kept turning inside out. A beam has sides, they catch
 * the light differently, and the near ones cover the far ones.
 */
export function cubeFrame(cols: number, rows: number, a: number, b: number,
  aspect: Aspect = CELL_ASPECT): Frame {
  const BEAM = 0.17;
  const cosA = Math.cos(a), sinA = Math.sin(a);
  const cosB = Math.cos(b), sinB = Math.sin(b);
  const turn = (x: number, y: number, z: number): Vec => {
    const y1 = y * cosA + z * sinA, z1 = z * cosA - y * sinA;
    return [x * cosB + z1 * sinB, y1, z1 * cosB - x * sinB];
  };
  const eye = turn(0, 0, -EYE);
  const light = turn(...LIGHT);

  // For each axis, where the ray enters and leaves the whole cube, the beam on
  // the low side, and the beam on the high side.
  const near = new Float64Array(9), far = new Float64Array(9);
  const FULL = 0, LOW = 3, HIGH = 6;

  return render(cols, rows, aspect, Math.sqrt(3), 0.8, (vx, vy, vz) => {
    const dir = turn(vx, vy, vz);
    for (let k = 0; k < 3; k++) {
      const inv = 1 / (Math.abs(dir[k]) < 1e-9 ? 1e-9 : dir[k]);
      const p0 = (-1 - eye[k]) * inv, p1 = (-1 + BEAM - eye[k]) * inv;
      const p2 = (1 - BEAM - eye[k]) * inv, p3 = (1 - eye[k]) * inv;
      const up = inv > 0;
      near[FULL + k] = up ? p0 : p3; far[FULL + k] = up ? p3 : p0;
      near[LOW + k] = up ? p0 : p1;  far[LOW + k] = up ? p1 : p0;
      near[HIGH + k] = up ? p2 : p3; far[HIGH + k] = up ? p3 : p2;
    }
    if (Math.max(near[0], near[1], near[2]) > Math.min(far[0], far[1], far[2])) return MISS;

    let best = Infinity, side = 0;
    for (let k = 0; k < 3; k++) {
      const m = (k + 1) % 3, n = (k + 2) % 3;
      for (let i = LOW; i <= HIGH; i += 3) {
        for (let j = LOW; j <= HIGH; j += 3) {
          const inK = near[k], inM = near[i + m], inN = near[j + n];
          const enter = Math.max(inK, inM, inN);
          if (enter >= best || enter > Math.min(far[k], far[i + m], far[j + n])) continue;
          best = enter;
          side = enter === inK ? k : enter === inM ? m : n;
        }
      }
    }
    if (best === Infinity) return MISS;
    const facing = dir[side] > 0 ? -light[side] : light[side];
    const depth = Math.max(0, Math.min(1, (best - (EYE - 1.7)) / 3.4));
    // Wrapped right round, so the two sides in shadow still differ.
    const wrap = 0.5 + 0.5 * facing;
    return (0.06 + 1.25 * wrap * wrap) * (1 - 0.45 * depth);
  });
}

/** One heartbeat, in the same units as `a`. */
const BEAT = 2.4;
const bump = (t: number, at: number, width: number, height: number) => {
  const d = (t - at) / width;
  return height * Math.exp(-d * d);
};
/** How far the needle is up at time `t`: small P, the QRS spike, round T. */
function pulse(t: number): number {
  const s = ((t % BEAT) + BEAT) % BEAT;
  return bump(s, 0.30, 0.055, 0.16) + bump(s, 0.62, 0.016, -0.20) + bump(s, 0.68, 0.020, 1.00)
    + bump(s, 0.755, 0.022, -0.34) + bump(s, 1.10, 0.10, 0.30);
}

/**
 * A heartbeat, the way a monitor draws it: now is at the right edge, and the
 * past slides off to the left and fades.
 *
 * `a` is how much time has passed, not an angle, and `b` does nothing. The
 * first version had time running the wrong way, so the spike came after the
 * wave that is supposed to follow it.
 */
function heartbeatFrame(cols: number, rows: number, a: number, _b: number,
  aspect: Aspect = CELL_ASPECT): Frame {
  const THICK = 0.62;
  const PARTS = 6;
  // The same beat on a wide window: more of them, not fatter ones.
  const shown = 2.4 * (cols * aspect) / rows;
  // The middle of a row, so the flat stretches are one clean line.
  const rest = Math.floor(rows * 0.55) + 0.5;
  const at = (x: number) => rest - pulse(a - (cols - x) / cols * shown) * rows * 0.36;

  const grid: string[][] = Array.from({ length: rows }, () => new Array<string>(cols).fill(' '));
  for (let col = 0; col < cols; col++) {
    let top = Infinity, bottom = -Infinity;
    for (let part = 0; part <= PARTS; part++) {
      const y = at(col + part / PARTS);
      top = Math.min(top, y);
      bottom = Math.max(bottom, y);
    }
    top -= THICK;
    bottom += THICK;
    const fresh = 0.38 + 0.62 * ((col + 1) / cols);
    for (let row = Math.max(0, Math.floor(top)); row < Math.min(rows, bottom); row++) {
      const covered = Math.min(bottom, row + 1) - Math.max(top, row);
      if (covered > 0.22) grid[row][col] = glyph(Math.min(0.999, covered * fresh));
    }
  }
  return { cols, rows, text: grid.map(line => line.join('')).join('\n') };
}

export type ShapeId = 'torus' | 'globe' | 'cube' | 'heartbeat';

export const SHAPES: Record<
  ShapeId,
  (cols: number, rows: number, a: number, b: number, aspect?: Aspect) => Frame
> = {
  torus: torusFrame,
  globe: globeFrame,
  cube: cubeFrame,
  heartbeat: heartbeatFrame,
};

/**
 * How fast each one moves, per second on each axis.
 *
 * About ten seconds a turn is where the eye takes it as turning and can still
 * ignore it while reading. A third of that looked like a still picture with a
 * twitch.
 */
export const SPIN: Record<ShapeId, { a: number; b: number }> = {
  torus: { a: 0.95, b: 0.62 },
  // `a` only rocks it, once in about two minutes.
  globe: { a: 0.05, b: 0.42 },
  cube:  { a: 0.34, b: 0.66 },
  // Time, not a turn.
  heartbeat: { a: 1.0, b: 0 },
};
