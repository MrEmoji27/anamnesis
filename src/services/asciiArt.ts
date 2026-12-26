/**
 * v0.8.9 — the Animated wallpapers: 3D shapes drawn in text, a frame at a time.
 *
 * ## Why this is a different kind of wallpaper
 *
 * Everything else in `backgroundService` is a CSS image that the compositor
 * moves. It costs nothing while it runs and it can only do what a transform
 * can do — slide, turn, scale. These are the opposite bargain: a real render
 * loop producing a new picture every frame, which can show a rotating solid
 * and cannot be free.
 *
 * That is a deliberate second category rather than more of the first, and the
 * picker keeps them apart so the choice is visible: "Moving" is a pattern that
 * shifts, "Animated" is a thing being drawn.
 *
 * ## Everything here is pure
 *
 * A shape function takes a size and two angles and returns a string. No DOM, no
 * clock, no state — which is what lets the loop live entirely in
 * `backgroundLayers` and lets the maths be tested for the things that actually
 * go wrong: a frame of the wrong length, a shape that does not change when it
 * turns, or a z-buffer that lets the far side draw over the near one.
 *
 * ## The luminance ramp
 *
 * Characters ordered by how much ink they put on the page, darkest last. This
 * is the ramp from Andy Sloane's donut.c, which is where the torus below comes
 * from too, and it is chosen so a lit surface reads as a gradient rather than
 * as noise.
 */

/** Dark to light, as ink coverage. Index by luminance. */
export const RAMP = '.,-~:;=!*#$@';

export type Frame = { cols: number; rows: number; text: string };

/**
 * A character grid with a depth buffer, which is the whole trick.
 *
 * Without the depth test the back of a solid draws over its front, because the
 * loop visits surface points in parameter order and not in distance order. A
 * torus rendered that way still turns and still looks like something, which is
 * exactly why it is worth a test: it is wrong in a way that reads as "slightly
 * odd" rather than as broken.
 */
class Canvas {
  readonly chars: string[];
  readonly depth: Float32Array;

  constructor(readonly cols: number, readonly rows: number) {
    this.chars = new Array(cols * rows).fill(' ');
    this.depth = new Float32Array(cols * rows);
  }

  /** Plot if nothing nearer already occupies the cell. `inverseZ` grows as
   *  things get closer, so "nearer" is simply "larger". */
  plot(x: number, y: number, inverseZ: number, luminance: number): void {
    const col = Math.round(x);
    const row = Math.round(y);
    if (col < 0 || col >= this.cols || row < 0 || row >= this.rows) return;
    const at = row * this.cols + col;
    if (inverseZ <= this.depth[at]) return;
    this.depth[at] = inverseZ;
    const step = Math.max(0, Math.min(RAMP.length - 1, Math.floor(luminance * RAMP.length)));
    this.chars[at] = RAMP[step];
  }

  toFrame(): Frame {
    const lines: string[] = [];
    for (let r = 0; r < this.rows; r++) {
      lines.push(this.chars.slice(r * this.cols, (r + 1) * this.cols).join(''));
    }
    return { cols: this.cols, rows: this.rows, text: lines.join('\n') };
  }
}

/**
 * A character cell is about twice as tall as it is wide.
 *
 * Every shape here is round, and a circle plotted on a grid of tall cells comes
 * out as an upright ellipse. Halving the vertical scale is what makes a sphere
 * look like a sphere instead of an egg.
 */
const CELL_ASPECT = 0.5;

/**
 * How wide a character cell is relative to its height, MEASURED.
 *
 * `CELL_ASPECT` above is only a fallback. The real ratio depends on the font
 * the platform resolved and on the line height the stylesheet asked for, and
 * at 13px with `line-height: 1` it comes out around 0.54 rather than 0.5 --
 * so every shape was drawn about eight per cent too tall. The donut was the
 * oval the comment above swore it would not be.
 *
 * `backgroundLayers` already measures both numbers to work out the grid, so it
 * passes the ratio in rather than anyone assuming it.
 */
export type Aspect = number;

/**
 * The projection scale that makes a shape fit the grid it is given.
 *
 * The first version derived this from `cols` alone, which is fine on a
 * terminal-shaped grid and wrong in a window: at 185 columns by 69 rows the
 * donut came out scaled to the width and ran off the top and bottom, filling
 * the screen with a wall of characters.
 *
 * Fitting means taking the tighter of the two axes. `extent` is how far the
 * shape reaches from its own centre in world units, and the vertical case
 * carries the cell aspect because a row is worth two columns of height.
 */
function fitScale(cols: number, rows: number, extent: number, k2: number, fill: number,
                  aspect: Aspect): number {
  const byWidth = (fill * cols / 2) * k2 / extent;
  const byHeight = (fill * rows / 2) * k2 / (extent * aspect);
  return Math.min(byWidth, byHeight);
}

/**
 * The donut.
 *
 * Andy Sloane's torus, which is the reason anybody knows you can do this at
 * all: a circle of radius `r1` swept around an axis `r2` away, rotated about
 * two axes, lit by a fixed light and projected with a depth buffer.
 *
 * The two step sizes are not arbitrary. Theta walks the tube and phi sweeps it
 * around; phi needs the finer step because its circle is the larger one, and a
 * coarse phi leaves gaps you can see through the side of the solid.
 */
export function torusFrame(cols: number, rows: number, a: number, b: number,
  aspect: Aspect = CELL_ASPECT): Frame {
  const canvas = new Canvas(cols, rows);
  const r1 = 1;
  const r2 = 2;
  // Projection distance and scale, tuned so the shape fills the grid without
  // touching its edges at any rotation.
  const k2 = 5;
  // 0.72 rather than 1: a shape that touches the edges reads as cropped, and
  // the corners of a rotating solid swing further out than its resting pose.
  const k1 = fitScale(cols, rows, r1 + r2, k2, 0.62, aspect);

  const cosA = Math.cos(a), sinA = Math.sin(a);
  const cosB = Math.cos(b), sinB = Math.sin(b);

  /*
   * Both steps follow the grid, for the same reason the globe's does: fixed
   * steps meant the same ~28,000 samples whatever size the window was, and at
   * a typical one that is several samples landing in every character cell.
   *
   * 4.5 samples per row, which lands on the original 0.07 at a typical window.
   * Three was tried first and it is too few for THIS shape: a torus is a thin
   * tube seen edge-on over much of its sweep, so it runs out of samples long
   * before a sphere does, and the lower limb went visibly gappy while the
   * globe at the same density had no holes at all.
   *
   * Phi keeps its historic 3.5x finer spacing -- it sweeps the larger circle,
   * and a coarse phi leaves gaps you can see straight through the solid.
   */
  const thetaStep = Math.max(0.05, Math.min(0.22, (Math.PI * 2) / (0.62 * rows * 4.5)));
  const phiStep = thetaStep / 3.5;      // the original 0.07 : 0.02 ratio

  for (let theta = 0; theta < Math.PI * 2; theta += thetaStep) {
    const cosT = Math.cos(theta), sinT = Math.sin(theta);
    // The tube's circle, before it is swept.
    const circleX = r2 + r1 * cosT;
    const circleY = r1 * sinT;

    for (let phi = 0; phi < Math.PI * 2; phi += phiStep) {
      const cosP = Math.cos(phi), sinP = Math.sin(phi);

      const x = circleX * (cosB * cosP + sinA * sinB * sinP) - circleY * cosA * sinB;
      const y = circleX * (sinB * cosP - sinA * cosB * sinP) + circleY * cosA * cosB;
      const z = k2 + cosA * circleX * sinP + circleY * sinA;
      const inverseZ = 1 / z;

      // Surface normal dotted with a light over the viewer's shoulder. Negative
      // means the face is turned away, so there is nothing to draw.
      const lum =
        cosP * cosT * sinB - cosA * cosT * sinP - sinA * sinT +
        cosB * (cosA * sinT - cosT * sinA * sinP);
      if (lum <= 0) continue;

      canvas.plot(
        cols / 2 + k1 * inverseZ * x,
        rows / 2 - k1 * inverseZ * y * aspect,
        inverseZ,
        lum / Math.SQRT2,
      );
    }
  }
  return canvas.toFrame();
}

/**
 * A globe: a lit sphere with its parallels and meridians picked out.
 *
 * A plain lit sphere gives away nothing when it turns -- it is symmetric about
 * every axis, so the shading never changes and the thing appears to sit still.
 * The grid lines are what make the rotation visible, which is the same reason
 * a real globe has them.
 */
/**
 * Where the land is, as a handful of ellipses in latitude and longitude.
 *
 * Not a bitmap. A coarse equirectangular mask would be a couple of thousand
 * characters of data to ship and would still be blocky at this resolution;
 * blobs are compact, adjustable by hand, and at forty characters across an
 * ASCII continent is a silhouette either way.
 *
 * `lat` and `lon` are the centre in degrees, `dLat` and `dLon` the half-axes.
 * Several land masses take two overlapping blobs because their real outline is
 * nothing like an ellipse -- the Americas both taper, and Africa is far wider
 * across the Sahara than it is at the Cape.
 */
const LAND: Array<{ lat: number; lon: number; dLat: number; dLon: number }> = [
  { lat: 60, lon: -105, dLat: 17, dLon: 38 },   // northern North America
  { lat: 38, lon: -98,  dLat: 13, dLon: 22 },   // the contiguous States
  { lat: 15, lon: -88,  dLat: 9,  dLon: 7 },    // Central America
  { lat: 73, lon: -42,  dLat: 9,  dLon: 16 },   // Greenland
  { lat: -8, lon: -60,  dLat: 22, dLon: 14 },   // Amazon basin
  { lat: -32, lon: -66, dLat: 18, dLon: 8 },    // the southern cone
  { lat: 52, lon: 22,   dLat: 12, dLon: 26 },   // Europe
  { lat: 20, lon: 16,   dLat: 15, dLon: 22 },   // the Sahara
  { lat: -8, lon: 24,   dLat: 26, dLon: 14 },   // central and southern Africa
  { lat: 58, lon: 95,   dLat: 17, dLon: 60 },   // Siberia
  { lat: 32, lon: 88,   dLat: 16, dLon: 30 },   // central Asia
  { lat: 20, lon: 78,   dLat: 12, dLon: 9 },    // India
  { lat: 2,  lon: 112,  dLat: 11, dLon: 16 },   // the Malay archipelago
  { lat: -25, lon: 134, dLat: 13, dLon: 19 },   // Australia
];

export function isLand(latDeg: number, lonDeg: number): boolean {
  // Antarctica is a cap rather than a blob, and a blob at the pole would wrap
  // round the back of the globe.
  if (latDeg < -66) return true;
  for (const c of LAND) {
    // Longitude wraps, so the shorter way round the sphere is the real
    // distance -- without this, anything crossing the date line is torn in two.
    let dLon = Math.abs(lonDeg - c.lon) % 360;
    if (dLon > 180) dLon = 360 - dLon;
    const dLat = latDeg - c.lat;
    if ((dLat / c.dLat) ** 2 + (dLon / c.dLon) ** 2 <= 1) return true;
  }
  return false;
}

/**
 * The Earth: a lit sphere with its continents on it.
 *
 * The first version of this was a wireframe -- parallels and meridians, no
 * land -- and it read as a gridded ball rather than as a planet. A plain lit
 * sphere is worse still: it is symmetric about every axis, so the shading
 * never changes and the thing appears to sit still however fast it spins. The
 * land is what makes the rotation legible AND what makes it the Earth.
 *
 * Sea is drawn too, at a much lower tone, so the globe reads as a solid rather
 * than as continents floating unsupported.
 */
export function globeFrame(cols: number, rows: number, a: number, b: number,
  aspect: Aspect = CELL_ASPECT): Frame {
  const canvas = new Canvas(cols, rows);
  const k2 = 5;
  const k1 = fitScale(cols, rows, 1, k2, 0.62, aspect);

  const cosA = Math.cos(a), sinA = Math.sin(a);
  const cosB = Math.cos(b), sinB = Math.sin(b);

  const RAD = Math.PI / 180;

  /*
   * Sample density follows the grid rather than being fixed.
   *
   * A flat 1.1 degrees meant roughly thirty-four thousand points a frame at
   * every window size, each one testing `isLand` against fourteen landmasses.
   * At a typical window that is about seven and a half samples per character
   * row -- six of which cannot land anywhere new, because the cell is already
   * taken. It made the globe far and away the most expensive shape here for
   * nothing visible in return.
   *
   * The sphere covers `fill * rows` rows of the grid, so three samples per row
   * is the point past which extra ones only re-draw cells that are already
   * covered. The clamp keeps a tiny window from going coarse enough to show
   * gaps, and a huge one from creeping back up.
   */
  const step = Math.max(0.9, Math.min(4, 180 / (0.62 * rows * 3)));

  for (let lat = -90; lat <= 90; lat += step) {
    const cosLat = Math.cos(lat * RAD), sinLat = Math.sin(lat * RAD);
    // Constant spacing on the surface rather than in degrees: at constant
    // degrees the samples pile up at the poles and thin out at the equator,
    // which leaves a bald band round the middle.
    const lonStep = step / Math.max(0.08, cosLat);

    for (let lon = -180; lon < 180; lon += lonStep) {
      const px = cosLat * Math.cos(lon * RAD);
      const py = sinLat;
      const pz = cosLat * Math.sin(lon * RAD);

      const rx = px * cosB - pz * sinB;
      const rz = px * sinB + pz * cosB;
      const ry = py * cosA - rz * sinA;
      const rz2 = py * sinA + rz * cosA;
      if (rz2 < 0) continue;                    // the far hemisphere

      const z = k2 + rz2;
      const inverseZ = 1 / z;
      // Lambert against a light over the viewer's shoulder, so the sphere has
      // a terminator and reads as round.
      const shade = 0.25 + 0.75 * rz2;
      const tone = isLand(lat, lon) ? shade : shade * 0.30;

      canvas.plot(
        cols / 2 + k1 * inverseZ * rx,
        rows / 2 - k1 * inverseZ * ry * aspect,
        inverseZ,
        Math.min(0.999, tone),
      );
    }
  }
  return canvas.toFrame();
}

/**
 * A cube, drawn as its twelve edges.
 *
 * The flat one of the three, and deliberately: after a torus and a sphere the
 * eye wants a straight line. Edges rather than faces because a solid cube in
 * ASCII is a grey blob -- there is not enough shading range in twelve
 * characters to tell three flat faces apart.
 */
export function cubeFrame(cols: number, rows: number, a: number, b: number,
  aspect: Aspect = CELL_ASPECT): Frame {
  const canvas = new Canvas(cols, rows);
  const k2 = 5;
  // A cube's corner is sqrt(3) from its centre, and that is what has to fit --
  // using the face distance of 1 lets the corners swing off the grid as it
  // turns, which the clip hides by quietly cutting them off.
  const k1 = fitScale(cols, rows, Math.SQRT2 * 1.225, k2, 0.62, aspect);

  const cosA = Math.cos(a), sinA = Math.sin(a);
  const cosB = Math.cos(b), sinB = Math.sin(b);

  const corners: Array<[number, number, number]> = [];
  for (const x of [-1, 1]) for (const y of [-1, 1]) for (const z of [-1, 1]) corners.push([x, y, z]);

  // Two corners share an edge when they differ in exactly one coordinate.
  const edges: Array<[number, number]> = [];
  for (let i = 0; i < corners.length; i++) {
    for (let j = i + 1; j < corners.length; j++) {
      const diff = corners[i].reduce((n, v, k) => n + (v === corners[j][k] ? 0 : 1), 0);
      if (diff === 1) edges.push([i, j]);
    }
  }

  const project = ([x, y, z]: [number, number, number]) => {
    const rx = x * cosB - z * sinB;
    const rz = x * sinB + z * cosB;
    const ry = y * cosA - rz * sinA;
    const rz2 = y * sinA + rz * cosA;
    return { x: rx, y: ry, z: k2 + rz2, depth: rz2 };
  };

  for (const [i, j] of edges) {
    const p = project(corners[i]);
    const q = project(corners[j]);
    // Walked in small steps rather than with a line algorithm: the two ends sit
    // at different depths, so every sample needs its own z for the buffer.
    const STEPS = 90;
    for (let s = 0; s <= STEPS; s++) {
      const t = s / STEPS;
      const x = p.x + (q.x - p.x) * t;
      const y = p.y + (q.y - p.y) * t;
      const z = p.z + (q.z - p.z) * t;
      const depth = p.depth + (q.depth - p.depth) * t;
      const inverseZ = 1 / z;
      canvas.plot(
        cols / 2 + k1 * inverseZ * x,
        rows / 2 - k1 * inverseZ * y * aspect,
        inverseZ,
        // Nearer edges are drawn heavier, which is the only depth cue a
        // wireframe has once the buffer has hidden the ones behind.
        0.35 + 0.6 * (depth * 0.5 + 0.5),
      );
    }
  }
  return canvas.toFrame();
}

/**
 * A heartbeat: an ECG trace scrolling right to left.
 *
 * The one shape here that is not a solid, and it uses the angles differently --
 * `a` is how far the trace has travelled rather than a rotation. That is worth
 * naming because everything else in this file reads those two as Euler angles.
 *
 * The waveform is the real one: a small P bump, the sharp QRS spike, and a
 * rounded T afterwards, with a flat baseline between beats. A single sine would
 * be far easier and would read as a wave rather than as a pulse.
 */
function heartbeatFrame(cols: number, rows: number, a: number, _b: number,
  _aspect: Aspect = CELL_ASPECT): Frame {
  const canvas = new Canvas(cols, rows);
  const BEAT = 2.4;               // one cycle, in the same units as `a`
  const bump = (t: number, at: number, width: number, height: number) =>
    height * Math.exp(-(((t - at) / width) ** 2));

  for (let col = 0; col < cols; col++) {
    // Right to left: the newest sample is at the right edge.
    const t = (a + (cols - col) / cols * 3.2) % BEAT;

    const y =
      bump(t, 0.30, 0.055, 0.16) +      // P
      bump(t, 0.62, 0.012, -0.22) +     // Q
      bump(t, 0.68, 0.016, 1.00) +      // R, the spike
      bump(t, 0.76, 0.018, -0.34) +     // S
      bump(t, 1.10, 0.10, 0.30);        // T

    const row = Math.round(rows / 2 - y * rows * 0.34);
    // Brighter at the leading edge, fading to the left, so the trace reads as
    // something being drawn rather than as a static graph.
    const age = col / cols;
    const lum = 0.25 + 0.72 * age;
    canvas.plot(col, row, 1, Math.min(0.999, lum));

    // Join to the previous sample, or a fast edge becomes a dotted column.
    if (col > 0) {
      const prevT = (a + (cols - col + 1) / cols * 3.2) % BEAT;
      const prevY =
        bump(prevT, 0.30, 0.055, 0.16) +
        bump(prevT, 0.62, 0.012, -0.22) +
        bump(prevT, 0.68, 0.016, 1.00) +
        bump(prevT, 0.76, 0.018, -0.34) +
        bump(prevT, 1.10, 0.10, 0.30);
      const prevRow = Math.round(rows / 2 - prevY * rows * 0.34);
      const step = prevRow < row ? 1 : -1;
      for (let r = prevRow; r !== row; r += step) canvas.plot(col, r, 1, lum * 0.8);
    }
  }
  return canvas.toFrame();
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
 * How fast each shape turns, in radians per second on each axis.
 *
 * Different per shape because they read at different speeds: a torus shows its
 * whole surface in a quarter turn and looks frantic at the rate that suits a
 * cube, which has to come almost all the way round before anything new appears.
 */
export const SPIN: Record<ShapeId, { a: number; b: number }> = {
  /*
   * These were a third of their current speed, and the effect was not
   * "restful" but "broken": a yaw of 0.28 rad/s is one revolution every 22
   * seconds, which at 30fps is two thirds of a degree between frames. Nothing
   * about that reads as a turning solid -- it reads as a still picture that
   * occasionally twitches. Around ten seconds a revolution is the point where
   * the eye accepts it as rotation and still ignores it while reading.
   */
  torus: { a: 0.95, b: 0.62 },
  globe: { a: 0.05, b: 0.55 },
  cube:  { a: 0.34, b: 0.66 },
  // Not a rotation. `a` is how far the trace has scrolled, and `b` is unused --
  // a heartbeat that also tumbled would be a novelty rather than a wallpaper.
  heartbeat: { a: 1.0, b: 0 },
};
