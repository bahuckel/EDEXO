/**
 * Where neutron stars stand close together and where they are few: counted in 320 ly cubes over the galaxy, and from
 * that, for one leg, the jumps still to go from any point near it. What a long leg's search looks ahead by
 * (neutronLegBeam.ts): by the straight distance alone it runs into a gap between the arms, or up out of the plane, and
 * sees it only when it is there; a route thousands of light years to the side may be the shorter one.
 */
import { SECTOR_SIZE_LY } from "../shared/sectorName.js";
import { dist, type Pt } from "./neutronRouteModel.js";
import { handBack, handBackDue } from "./neutronSearchParts.js";

/** A cube's side: a quarter of a sector's, so a file sorted by sector is counted sector by sector. */
export const CUBE_LY = SECTOR_SIZE_LY / 4;
/** The map goes this far to each side of the straight way. */
const MARGIN_LY = 4000;
/** How a leg's map reads the star counts. */
export interface MapReading {
  /** How much a miss ({@link jumpsPerLy}) counts. */
  miss: number;
  /** By the 26 cubes round a cube too, or by its own stars alone. */
  around: boolean;
}
/** The reading that gives the shortest routes by itself. Measured on 62 routes: a miss of 0.35 to 0.7 does alike, 1 and more worse. */
export const WIDE_READING: MapReading = { miss: 0.5, around: true };
/** A closer look that shuns thin places more: worse by itself, and now and then it finds the way the wide one passed by. */
export const CLOSE_READING: MapReading = { miss: 1, around: false };
/** The search aims at the point the best way over the map passes this far on, found in steps of this many ly. */
const AHEAD_LY = 1500;
const AHEAD_STEP_LY = 500;
/** One aim for each cube of this side: the way ahead hardly differs within it. */
const AIM_LY = 160;

/** Stars per cube, `n[(x * ny + y) * nz + z]`, from the low corner; a cube with 65,535 or more says so. */
export interface StarCounts {
  x0: number;
  y0: number;
  z0: number;
  nx: number;
  ny: number;
  nz: number;
  n: Uint16Array;
}

/** An empty count over the box round these points. */
export function emptyCounts(points: readonly Pt[]): StarCounts {
  const span = (of: (p: Pt) => number): [number, number] => {
    let [low, high] = [Infinity, -Infinity];
    for (const p of points) {
      low = Math.min(low, of(p));
      high = Math.max(high, of(p));
    }
    return low <= high ? [low, Math.floor((high - low) / CUBE_LY) + 1] : [0, 1];
  };
  const [x0, nx] = span((p) => p.x);
  const [y0, ny] = span((p) => p.y);
  const [z0, nz] = span((p) => p.z);
  return { x0, y0, z0, nx, ny, nz, n: new Uint16Array(nx * ny * nz) };
}

/** Counts one star; one outside the box is left out. */
export function countStar(c: StarCounts, p: Pt): void {
  const x = Math.floor((p.x - c.x0) / CUBE_LY);
  const y = Math.floor((p.y - c.y0) / CUBE_LY);
  const z = Math.floor((p.z - c.z0) / CUBE_LY);
  if (x < 0 || y < 0 || z < 0 || x >= c.nx || y >= c.ny || z >= c.nz) return;
  const i = (x * c.ny + y) * c.nz + z;
  if (c.n[i]! < 0xffff) c.n[i]!++;
}

/** These stars counted, onto a copy of `base` where there is one. */
export function countsWith(base: StarCounts | null, stars: readonly Pt[]): StarCounts {
  const c = base ? { ...base, n: base.n.slice() } : emptyCounts(stars);
  for (const p of stars) countStar(c, p);
  return c;
}

/**
 * The jumps a light year costs where `rho` neutron stars stand in a cubic light year, for a supercharge's `reach` and a
 * normal jump's `range`. The next star is never quite at the reach's end: the thinner they stand, the further short of it
 * (some 1/√(π·rho·D) ly over a hop of D ly); and where they are very few, a longer hop with normal jumps after the
 * supercharge is the cheaper one. Never more than normal jumps alone.
 */
export function jumpsPerLy(rho: number, reach: number, range: number, miss = WIDE_READING.miss): number {
  let best = 1 / range;
  if (!(rho > 0)) return best;
  for (let d = reach; d < reach + 40 * range; d += range / 2) {
    const on = d - miss / Math.sqrt(Math.PI * rho * d);
    if (on > 0) best = Math.min(best, (1 + (d - reach) / range) / on);
  }
  return best;
}

/** One leg's look ahead. */
export interface LookAhead {
  /** The jumps still to go from a point: an estimate, now and then more than it takes. */
  jumpsLeft: (p: Pt) => number;
  /** The point to make for from here: a stretch further on along the best way over the map. The end itself near it. */
  aim: (p: Pt) => Pt;
}

/** The 26 cubes round one, with how far their middles are. */
const AROUND: readonly { x: number; y: number; z: number; ly: number }[] = [-1, 0, 1].flatMap((x) =>
  [-1, 0, 1].flatMap((y) =>
    [-1, 0, 1].flatMap((z) => (x || y || z ? [{ x, y, z, ly: Math.hypot(x, y, z) * CUBE_LY }] : [])),
  ),
);

/** The look ahead for the leg between two points, for a ship with this supercharge's reach and range (ly). */
export async function lookAhead(
  c: StarCounts,
  from: Pt,
  to: Pt,
  reach: number,
  range: number,
  signal?: AbortSignal,
  { miss, around } = WIDE_READING,
): Promise<LookAhead> {
  // The box round the leg, in the count's cubes; a cube outside the count has no stars.
  const low = (a: number, b: number, o: number) => Math.floor((Math.min(a, b) - MARGIN_LY - o) / CUBE_LY);
  const high = (a: number, b: number, o: number) => Math.floor((Math.max(a, b) + MARGIN_LY - o) / CUBE_LY);
  const bx = low(from.x, to.x, c.x0);
  const by = low(from.y, to.y, c.y0);
  const bz = low(from.z, to.z, c.z0);
  const nx = high(from.x, to.x, c.x0) - bx + 1;
  const ny = high(from.y, to.y, c.y0) - by + 1;
  const nz = high(from.z, to.z, c.z0) - bz + 1;
  const at = (x: number, y: number, z: number) => (x * ny + y) * nz + z;
  const stars = (x: number, y: number, z: number) =>
    x < 0 || y < 0 || z < 0 || x >= c.nx || y >= c.ny || z >= c.nz ? 0 : c.n[(x * c.ny + y) * c.nz + z]!;
  const middle = (x: number, y: number, z: number): Pt => ({
    x: c.x0 + (x + bx + 0.5) * CUBE_LY,
    y: c.y0 + (y + by + 0.5) * CUBE_LY,
    z: c.z0 + (z + bz + 0.5) * CUBE_LY,
  });
  const way = { x: to.x - from.x, y: to.y - from.y, z: to.z - from.z };
  const wayLy2 = Math.max(1, way.x ** 2 + way.y ** 2 + way.z ** 2);
  const offWay = (p: Pt) => {
    const t = Math.max(0, Math.min(1, ((p.x - from.x) * way.x + (p.y - from.y) * way.y + (p.z - from.z) * way.z) / wayLy2));
    return Math.hypot(p.x - from.x - t * way.x, p.y - from.y - t * way.y, p.z - from.z - t * way.z);
  };

  // What a light year costs in each cube near the way, by the stars in it (and in the 26 round it); 0 off the way.
  const cost = new Float32Array(nx * ny * nz);
  const byStars = new Map<number, number>();
  for (let x = 0; x < nx; x++)
    for (let y = 0; y < ny; y++) {
      if (handBackDue()) await handBack(signal);
      for (let z = 0; z < nz; z++) {
        if (offWay(middle(x, y, z)) > MARGIN_LY) continue;
        let sum = stars(x + bx, y + by, z + bz);
        if (around) for (const a of AROUND) sum += stars(x + bx + a.x, y + by + a.y, z + bz + a.z);
        let v = byStars.get(sum);
        if (v == null) byStars.set(sum, (v = jumpsPerLy(sum / (around ? 27 : 1) / CUBE_LY ** 3, reach, range, miss)));
        cost[at(x, y, z)] = v;
      }
    }

  /*
    The jumps from each cube's middle to the end, nearest first (Dijkstra). The open cubes lie in shelves of a sixteenth
    of a jump: within a shelf the order does not matter to an estimate, and a shelf needs no heap.
  */
  const left = new Float32Array(cost.length).fill(Infinity);
  const done = new Uint8Array(cost.length);
  const shelves: number[][] = [];
  const open = (i: number, jumps: number) => {
    left[i] = jumps;
    (shelves[Math.floor(jumps * 16)] ??= []).push(i);
  };
  const cubeOf = (v: number, o: number, b: number) => Math.floor((v - o) / CUBE_LY) - b;
  const goal = at(cubeOf(to.x, c.x0, bx), cubeOf(to.y, c.y0, by), cubeOf(to.z, c.z0, bz));
  open(goal, 0);
  for (let s = 0; s < shelves.length; s++) {
    const shelf = shelves[s];
    // Grows while it is walked: a cube beside one of its own may belong on it too.
    for (let k = 0; shelf && k < shelf.length; k++) {
      const i = shelf[k]!;
      if (done[i]) continue;
      done[i] = 1;
      if ((k & 255) === 0 && handBackDue()) await handBack(signal);
      const z = i % nz;
      const y = ((i - z) / nz) % ny;
      const x = Math.floor(i / (ny * nz));
      for (const a of AROUND) {
        const [ax, ay, az] = [x + a.x, y + a.y, z + a.z];
        if (ax < 0 || ay < 0 || az < 0 || ax >= nx || ay >= ny || az >= nz) continue;
        const j = at(ax, ay, az);
        if (done[j] || !cost[j]) continue;
        const jumps = left[i]! + (a.ly * (cost[i]! + cost[j]!)) / 2;
        if (jumps < left[j]!) open(j, jumps);
      }
    }
  }
  // From cube to cube there are 26 directions: a way between two of them is counted longer than it is, by this much.
  for (let x = 0; x < nx; x++) {
    if (handBackDue()) await handBack(signal);
    for (let y = 0; y < ny; y++)
      for (let z = 0; z < nz; z++) {
        const i = at(x, y, z);
        if (left[i] === Infinity) continue;
        const p = middle(x, y, z);
        const [a, b, d] = [Math.abs(p.x - to.x), Math.abs(p.y - to.y), Math.abs(p.z - to.z)].sort((m, n) => n - m) as [number, number, number];
        const stepped = a - b + Math.SQRT2 * (b - d) + Math.sqrt(3) * d;
        if (stepped > CUBE_LY) left[i] = (left[i]! * dist(p, to)) / stepped;
      }
  }

  const plain = 1 / range;
  const atEnd = cost[goal] || plain;
  /** Between the middles of the 8 cubes round a point; normal jumps where the map does not go. */
  const jumpsLeft = (p: Pt): number => {
    const ly = dist(p, to);
    if (ly < 3 * CUBE_LY) return ly * atEnd;
    const fx = (p.x - c.x0) / CUBE_LY - bx - 0.5;
    const fy = (p.y - c.y0) / CUBE_LY - by - 0.5;
    const fz = (p.z - c.z0) / CUBE_LY - bz - 0.5;
    const [x, y, z] = [Math.floor(fx), Math.floor(fy), Math.floor(fz)];
    if (x < 0 || y < 0 || z < 0 || x >= nx - 1 || y >= ny - 1 || z >= nz - 1) return ly * plain;
    let sum = 0;
    let share = 0;
    for (let k = 0; k < 8; k++) {
      const jumps = left[at(x + (k >> 2), y + ((k >> 1) & 1), z + (k & 1))]!;
      if (jumps === Infinity) continue;
      const w = (k >> 2 ? fx - x : 1 - fx + x) * ((k >> 1) & 1 ? fy - y : 1 - fy + y) * (k & 1 ? fz - z : 1 - fz + z);
      sum += w * jumps;
      share += w;
    }
    return share > 0.2 ? sum / share : ly * plain;
  };

  /** Which way the jumps left fall off from a point, measured a cube to each side. */
  const slope = (p: Pt): Pt => ({
    x: jumpsLeft({ ...p, x: p.x - CUBE_LY }) - jumpsLeft({ ...p, x: p.x + CUBE_LY }),
    y: jumpsLeft({ ...p, y: p.y - CUBE_LY }) - jumpsLeft({ ...p, y: p.y + CUBE_LY }),
    z: jumpsLeft({ ...p, z: p.z - CUBE_LY }) - jumpsLeft({ ...p, z: p.z + CUBE_LY }),
  });
  const aims = new Map<string, Pt>();
  const aim = (p: Pt): Pt => {
    if (dist(p, to) < AHEAD_LY * 1.5) return to;
    const [x, y, z] = [Math.floor(p.x / AIM_LY), Math.floor(p.y / AIM_LY), Math.floor(p.z / AIM_LY)];
    const key = `${x},${y},${z}`;
    let t = aims.get(key);
    if (t) return t;
    t = { x: (x + 0.5) * AIM_LY, y: (y + 0.5) * AIM_LY, z: (z + 0.5) * AIM_LY };
    for (let ly = 0; ly < AHEAD_LY; ly += AHEAD_STEP_LY) {
      const down = slope(t);
      const steep = Math.hypot(down.x, down.y, down.z);
      if (!(steep > 1e-9)) break;
      const go = AHEAD_STEP_LY / steep;
      t = { x: t.x + down.x * go, y: t.y + down.y * go, z: t.z + down.z * go };
    }
    aims.set(key, t);
    return t;
  };
  return { jumpsLeft, aim };
}
