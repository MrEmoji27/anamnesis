/**
 * v0.8.9 — the night sky wallpaper: real constellations that light up, hold,
 * and fade while another one takes over.
 *
 * ## Why this one is not a gradient
 *
 * Every other wallpaper in the app is a CSS image on a single layer, moved by
 * a transform. That works because a transform moves the whole layer at once —
 * and it is exactly why this could not be done that way. Stars lighting one
 * group at a time means each group needs its own opacity, and CSS cannot
 * animate the opacity of an individual `background-image` layer. So this is
 * real elements: an SVG, one `<g>` per constellation, each with its own
 * animation and its own delay.
 *
 * Nothing translates. The wallpaper is fixed and only the light changes.
 *
 * There is no sky behind the figures. An earlier pass gave this preset its own
 * deep ground so it would read as space on the light themes, and the result
 * was a dark slab sitting under a light app -- worse than the problem it
 * solved. The diary's own paper is the background now, and the constellations
 * appear on it in the theme's colours.
 *
 * ## The shapes are real
 *
 * Made-up dot clusters read as dot clusters. These are the actual figures, in
 * their real proportions, so anyone who has looked up recognises the Plough or
 * Orion's belt — and that recognition is the whole effect. Coordinates are in
 * a 0..1 box per constellation, y increasing downward to match SVG, and are
 * eyeballed from the sky rather than from a catalogue: close enough that the
 * shape is unmistakable, which is the only accuracy that matters at wallpaper
 * scale and opacity.
 *
 * `lines` indexes into `stars`, as pairs. They are no longer DRAWN -- strokes
 * between points read as wireframe polygons rather than as sky -- but they are
 * still the record of which stars belong to the figure, and the tests use them
 * to catch a star that has been left out of its own constellation.
 */

export type Constellation = {
  name: string;
  /** Star positions in a 0..1 box, y down. */
  stars: Array<[number, number]>;
  /** Index pairs to join. */
  lines: Array<[number, number]>;
  /** Which stars are the bright ones. Everything else is drawn smaller. */
  bright?: number[];
};

export const CONSTELLATIONS: Constellation[] = [
  {
    name: 'Ursa Major',
    // The Plough. Four in the bowl, three in the handle, and the handle bends.
    stars: [
      [0.00, 0.42], [0.14, 0.30], [0.30, 0.34], [0.36, 0.52],
      [0.56, 0.60], [0.78, 0.52], [1.00, 0.62],
    ],
    lines: [[0, 1], [1, 2], [2, 3], [3, 0], [3, 4], [4, 5], [5, 6]],
    bright: [1, 5],
  },
  {
    name: 'Orion',
    // Shoulders, belt of three, and the feet. The belt is the recognisable
    // part, so it sits dead centre and evenly spaced.
    stars: [
      [0.10, 0.00], [0.78, 0.10],
      [0.36, 0.46], [0.50, 0.50], [0.64, 0.54],
      [0.16, 0.96], [0.86, 0.88],
    ],
    lines: [[0, 2], [1, 4], [2, 3], [3, 4], [2, 5], [4, 6], [0, 1]],
    bright: [0, 6, 3],
  },
  {
    name: 'Cassiopeia',
    // A W, slightly uneven, which is what makes it read as Cassiopeia rather
    // than as a zigzag.
    stars: [[0.00, 0.20], [0.24, 0.72], [0.50, 0.28], [0.74, 0.78], [1.00, 0.16]],
    lines: [[0, 1], [1, 2], [2, 3], [3, 4]],
    bright: [2],
  },
  {
    name: 'Cygnus',
    // The Northern Cross: a long spine with a crossbar two thirds up.
    stars: [
      [0.50, 0.00], [0.50, 0.36], [0.50, 0.68], [0.50, 1.00],
      [0.14, 0.44], [0.86, 0.40],
    ],
    lines: [[0, 1], [1, 2], [2, 3], [4, 1], [1, 5]],
    bright: [0, 3],
  },
  {
    name: 'Lyra',
    // Vega and its little parallelogram hanging below.
    stars: [[0.20, 0.00], [0.00, 0.40], [0.44, 0.48], [0.20, 0.86], [0.62, 0.94]],
    lines: [[0, 1], [1, 2], [2, 0], [1, 3], [3, 4], [4, 2]],
    bright: [0],
  },
  {
    name: 'Scorpius',
    // The claws, the red heart, and a tail that hooks back on itself.
    stars: [
      [0.00, 0.06], [0.18, 0.18], [0.34, 0.30], [0.46, 0.50],
      [0.54, 0.72], [0.72, 0.86], [0.90, 0.76], [0.96, 0.54],
    ],
    lines: [[0, 1], [1, 2], [2, 3], [3, 4], [4, 5], [5, 6], [6, 7]],
    bright: [2],
  },
];

/** One constellation, placed on screen and given its build order. */
export type PlacedConstellation = {
  name: string;
  /** Star centres in viewBox units, each with its own moment. */
  stars: Array<{ x: number; y: number; r: number; delay: number }>;
  /** Line endpoints, each drawn once both its stars are lit. */
  lines: Array<{ x1: number; y1: number; x2: number; y2: number; delay: number }>;
  /** Seconds into the shared cycle at which this figure starts building. */
  delay: number;
};

/** Seconds between one star lighting and the next. */
export const STAR_STAGGER = 0.42;

/** How long after its second star a join starts drawing itself. */
export const LINE_LAG = 0.16;

/** The SVG coordinate space the layer draws in. 16:10, sliced to fit. */
export const VIEW_W = 1600;
export const VIEW_H = 1000;

/**
 * Where each constellation sits, in fractions of the viewBox.
 *
 * Hand-placed rather than random for two reasons: a random spread clumps at
 * these counts (the nebulae in `starFieldImage` learned that the hard way),
 * and the middle of the screen is where the entry text is. Everything here
 * hugs the edges and corners, and nothing is centred.
 */
const SPOTS: Array<{ x: number; y: number; w: number }> = [
  { x: 0.08, y: 0.10, w: 0.26 },
  { x: 0.66, y: 0.08, w: 0.24 },
  { x: 0.74, y: 0.62, w: 0.22 },
  { x: 0.10, y: 0.60, w: 0.20 },
  { x: 0.42, y: 0.72, w: 0.16 },
  { x: 0.40, y: 0.06, w: 0.20 },
];

/**
 * Lay every constellation out and stagger their turns.
 *
 * The delays divide the cycle evenly, so the sky always has one coming up as
 * another goes down and is never entirely dark — an empty sky for two seconds
 * reads as the wallpaper having broken.
 */
export function placeConstellations(cycleSeconds: number): PlacedConstellation[] {
  const step = cycleSeconds / CONSTELLATIONS.length;
  return CONSTELLATIONS.map((c, i) => {
    const spot = SPOTS[i % SPOTS.length];
    const w = spot.w * VIEW_W;
    // Square scaling from the width, so a figure keeps its proportions. Using
    // the box height separately would stretch Orion into something else.
    const h = w;
    const ox = spot.x * VIEW_W;
    const oy = spot.y * VIEW_H;
    const bright = new Set(c.bright ?? []);
    const base = round(-i * step);

    /*
     * Every element carries its own delay, and that is what makes the figure
     * BUILD rather than appear.
     *
     * They all run the same cycle-long animation; the delay decides where in
     * it each one sits. `base` is negative -- it is the figure's phase offset,
     * so figure i is already part-way through when the page loads -- and a
     * star's own stagger is ADDED to it, making the delay less negative and so
     * placing that star later in the round.
     */
    const stars = c.stars.map(([sx, sy], idx) => ({
      x: round(ox + sx * w),
      y: round(oy + sy * h),
      // Sized for a drawing. Big enough to see as a node on the line, small
      // enough that a star is a point rather than a blob.
      r: bright.has(idx) ? 5.4 : 3.3,
      delay: round(base + idx * STAR_STAGGER),
    }));

    // A join waits for the later of the two stars it connects. Drawing a line
    // to a star that has not arrived yet is the one thing that would stop this
    // reading as construction.
    const lines = c.lines.map(([a, b]) => ({
      x1: stars[a].x, y1: stars[a].y,
      x2: stars[b].x, y2: stars[b].y,
      delay: round(Math.max(stars[a].delay, stars[b].delay) + LINE_LAG),
    }));

    return { name: c.name, stars, lines, delay: base };
  });
}

const round = (n: number) => Math.round(n * 10) / 10;

/**
 * The whole layer as SVG markup.
 *
 * Returned as a string and set with `innerHTML` once, rather than built node
 * by node: it is static after mount, nothing in it is ever updated, and none
 * of it comes from user input — every number here is computed from the two
 * constant tables above.
 */
export function constellationSvg(cycleSeconds: number): string {
  const placed = placeConstellations(cycleSeconds);
  /*
   * No lines. The first version joined the stars with strokes and the result
   * read as wireframe polygons rather than as sky -- Lyra's parallelogram and
   * Cygnus's cross especially, which are literally a quadrilateral and a
   * plus sign once you draw the edges.
   *
   * The shape is made by LIGHT instead: each star in a figure gets a soft halo
   * and a bright core, and a cluster of luminous points in a familiar
   * arrangement reads as a constellation without anybody drawing the joins.
   * That is also nearer what was asked for -- the stars light up and form the
   * figure, rather than a diagram being traced over them.
   *
   * Two circles per star rather than a CSS `filter: drop-shadow`, because a
   * gradient fill is a plain paint the compositor already knows how to do and
   * a filter on a full-screen layer is not.
   */
  const groups = placed.map(p => {
    /*
     * Hairlines, not strokes, and ink rather than accent.
     *
     * This has been both extremes. Accent-coloured lines at half opacity
     * turned the figures into wireframe polygons laid over the app. Removing
     * them entirely left five scattered dots that read as smudges -- without
     * the joins there is no figure, only points. A hairline in the text colour
     * is a drawing; the weight was what made it geometry.
     *
     * `pathLength="1"` normalises every join to a unit length, so one
     * `stroke-dashoffset: 1 -> 0` keyframe draws all of them at the same rate
     * whatever their actual length -- no per-line measurement, and a long line
     * does not take longer to appear than a short one.
     *
     * The delay is emitted as a custom property rather than as
     * `animation-delay` directly, because the stylesheet has to divide it by
     * the motion-speed setting exactly as it divides the duration. A literal
     * delay against a scaled duration is a stagger that only holds at 1x: turn
     * the speed down and every figure bunches into the same moment.
     */
    const lines = p.lines
      .map(l =>
        `<line x1="${l.x1}" y1="${l.y1}" x2="${l.x2}" y2="${l.y2}" ` +
        `pathLength="1" style="--d:${l.delay}s" />`)
      .join('');
    const stars = p.stars
      .map(s => `<circle cx="${s.x}" cy="${s.y}" r="${s.r}" style="--d:${s.delay}s" />`)
      .join('');
    return (
      `<g class="cst">` +
      `<g class="cst__lines">${lines}</g>` +
      `<g class="cst__stars">${stars}</g>` +
      `</g>`
    );
  }).join('');

  return (
    `<svg class="app-bg-stars__svg" viewBox="0 0 ${VIEW_W} ${VIEW_H}" ` +
    `preserveAspectRatio="xMidYMid slice" aria-hidden="true" focusable="false">` +

    groups +
    `</svg>`
  );
}
