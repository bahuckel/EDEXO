/**
 * A route's corridor (GitHub issue #2, 2026-12-02: "a list of service waypoints along a route, say within a
 * user-defined corridor of light years"): how far a point lies from the route's line, how far along the route that
 * is, and how much longer the route gets by going through it. The route is its systems joined by straight lines, which
 * is what the game's plotted route and the neutron plan are between their stops.
 */

export interface RoutePoint {
  name: string;
  x: number;
  y: number;
  z: number;
}

export interface Corridor {
  points: readonly RoutePoint[];
  /** Light years from the first point to each point, along the route. */
  cum: number[];
  lengthLy: number;
  widthLy: number;
  /** Each leg's box grown by the width, then the whole route's, for a quick "too far" before the sums. */
  legBox: Float64Array;
  box: { lo: [number, number, number]; hi: [number, number, number] };
}

/** Where a point lies against the route. */
export interface NearRoute {
  /** Light years from the route's line. */
  offLy: number;
  /** Light years along the route from its first point to the place nearest the point. */
  alongLy: number;
  /** Light years the route grows by going through the point on that leg (to it, then on to the leg's end). */
  detourLy: number;
  /** The route's system nearest the point: where to leave the route for it. */
  near: string;
}

const dist = (a: { x: number; y: number; z: number }, b: { x: number; y: number; z: number }) =>
  Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);

/** The corridor of `widthLy` round a route of two or more points; null for fewer. */
export function corridorOf(points: readonly RoutePoint[], widthLy: number): Corridor | null {
  if (points.length < 2) return null;
  const cum = [0];
  const legBox = new Float64Array((points.length - 1) * 6);
  const lo: [number, number, number] = [Infinity, Infinity, Infinity];
  const hi: [number, number, number] = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < points.length - 1; i++) {
    const a = points[i]!;
    const b = points[i + 1]!;
    cum.push(cum[i]! + dist(a, b));
    const o = i * 6;
    legBox[o] = Math.min(a.x, b.x) - widthLy;
    legBox[o + 1] = Math.min(a.y, b.y) - widthLy;
    legBox[o + 2] = Math.min(a.z, b.z) - widthLy;
    legBox[o + 3] = Math.max(a.x, b.x) + widthLy;
    legBox[o + 4] = Math.max(a.y, b.y) + widthLy;
    legBox[o + 5] = Math.max(a.z, b.z) + widthLy;
    for (let k = 0; k < 3; k++) {
      lo[k] = Math.min(lo[k]!, legBox[o + k]!);
      hi[k] = Math.max(hi[k]!, legBox[o + 3 + k]!);
    }
  }
  return { points, cum, lengthLy: cum[cum.length - 1]!, widthLy, legBox, box: { lo, hi } };
}

/** Where `p` lies against the route, when it is within the corridor; null when it is not. */
export function nearRoute(c: Corridor, p: { x: number; y: number; z: number }): NearRoute | null {
  const { lo, hi } = c.box;
  if (p.x < lo[0] || p.y < lo[1] || p.z < lo[2] || p.x > hi[0] || p.y > hi[1] || p.z > hi[2]) return null;
  let best: { off: number; leg: number; t: number } | null = null;
  for (let i = 0; i < c.points.length - 1; i++) {
    const o = i * 6;
    const lb = c.legBox;
    if (p.x < lb[o]! || p.y < lb[o + 1]! || p.z < lb[o + 2]! || p.x > lb[o + 3]! || p.y > lb[o + 4]! || p.z > lb[o + 5]!)
      continue;
    const a = c.points[i]!;
    const b = c.points[i + 1]!;
    const abx = b.x - a.x;
    const aby = b.y - a.y;
    const abz = b.z - a.z;
    const len2 = abx * abx + aby * aby + abz * abz;
    const t = len2 > 0 ? Math.min(1, Math.max(0, ((p.x - a.x) * abx + (p.y - a.y) * aby + (p.z - a.z) * abz) / len2)) : 0;
    const off = Math.hypot(a.x + t * abx - p.x, a.y + t * aby - p.y, a.z + t * abz - p.z);
    if (off <= c.widthLy && (!best || off < best.off)) best = { off, leg: i, t };
  }
  if (!best) return null;
  const a = c.points[best.leg]!;
  const b = c.points[best.leg + 1]!;
  const legLy = c.cum[best.leg + 1]! - c.cum[best.leg]!;
  const da = dist(a, p);
  const db = dist(b, p);
  return {
    offLy: best.off,
    alongLy: c.cum[best.leg]! + best.t * legLy,
    detourLy: Math.max(0, da + db - legLy),
    near: (da <= db ? a : b).name,
  };
}

/**
 * The route from where the ship is on: from the ship's own system when the route passes through it (the game's
 * plotted route keeps the systems already flown until it is plotted again), else the whole route.
 */
export function routeAhead<T extends { name: string }>(points: readonly T[], here: string | null): T[] {
  const name = here?.trim().toLowerCase();
  if (!name) return [...points];
  let at = -1;
  for (let i = points.length - 1; i >= 0; i--)
    if (points[i]!.name.toLowerCase() === name) {
      at = i;
      break;
    }
  return at > 0 ? points.slice(at) : [...points];
}
