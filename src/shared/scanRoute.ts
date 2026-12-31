/**
 * The scan route (plan 1.3.3 R-4): the shortest way from where the ship is (the arrival star) through the bodies
 * worth flying to — an open path, straight-line light-seconds between the bodies' places (orbitPositions.ts).
 * Exact for up to {@link EXACT_MAX} stops (every order, by subsets). Above that, two tries and the shorter kept:
 * - nearest neighbour, then 2-opt;
 * - by planetary system (owner 2026-12-19): a planet and its moons sit light-seconds apart and splitting them is always
 *   a loss, so each family is flown in one go (its own best path for every way in and out) and the families are
 *   ordered exactly, by subsets, for up to {@link EXACT_MAX} of them. A 40-body system is 16 decisions, not 40.
 *
 * Every distance is worked out once into a table (stop i to stop j; index n is the start): the searches below ask for
 * millions of them on a big system, on the server's request path.
 */
import { distLs, type Vec3 } from "./orbitPositions.js";

export const EXACT_MAX = 12;

export interface RouteStop<T> {
  item: T;
  pos: Vec3;
  /** The planetary system it belongs to (scanRouteTime.ts planetarySystemOf); stops without one stand alone. */
  group?: string;
}

/** The least a body's scan has to be worth for a stop, until the commander sets it. */
export const DEFAULT_MIN_DSS_CR = 500_000;
/** The most stops one system's skip list holds. */
export const SKIP_MAX = 200;

/** The skipped stops as the view is asked for them: "<address>:<body id>,<body id>". */
export function skipParam(addr: string, ids: readonly number[]): string {
  return ids.length ? `${addr}:${ids.slice(0, SKIP_MAX).join(",")}` : "";
}

/**
 * The body ids of a skip list, for the system `addr` only: after a jump the screen can still send the last system's
 * list for a moment, and body 3 there is not body 3 here.
 */
export function skipsFor(addr: number, param: unknown): Set<number> {
  const [of, ids] = typeof param === "string" ? param.split(":") : [];
  if (of !== String(addr) || !ids) return new Set();
  return new Set(
    ids
      .split(",")
      .slice(0, SKIP_MAX)
      .filter((x) => /^-?\d+$/.test(x))
      .map(Number),
  );
}

/** Distance between two stops by index; index n (the stop count) is the start. */
type Dist = (i: number, j: number) => number;

/** The stops in the order to fly them, and the whole way (ls). */
export function shortestScanRoute<T>(start: Vec3, stops: readonly RouteStop<T>[]): { order: RouteStop<T>[]; totalLs: number } {
  const n = stops.length;
  if (n === 0) return { order: [], totalLs: 0 };
  const N = n + 1;
  const table = new Float64Array(N * N);
  const posOf = (i: number) => (i === n ? start : stops[i]!.pos);
  for (let i = 0; i < N; i++)
    for (let j = 0; j < i; j++) {
      const v = distLs(posOf(i), posOf(j));
      table[i * N + j] = v;
      table[j * N + i] = v;
    }
  const d: Dist = (i, j) => table[i * N + j]!;
  let idx: number[];
  if (n <= EXACT_MAX) idx = exact(n, d);
  else {
    idx = improved(n, d);
    const byFamily = clustered(stops, d);
    if (byFamily && pathLength(n, byFamily, d) < pathLength(n, idx, d) - 1e-9) idx = byFamily;
  }
  const order = idx.map((i) => stops[i]!);
  return { order, totalLs: pathLength(n, idx, d) };
}

function pathLength(n: number, idx: readonly number[], d: Dist): number {
  let total = 0;
  let at = n;
  for (const i of idx) {
    total += d(at, i);
    at = i;
  }
  return total;
}

/** A family bigger than this is not solved inside (2^n paths per way in). */
const FAMILY_MAX = 10;
/** The families' search is skipped past about this much work (masks x stops x ways through the families). */
const CLUSTER_WORK_MAX = 30_000_000;

/**
 * The route by planetary system: each family flown in one go, families ordered exactly. Null when there is only one
 * family per stop, too many families, a family too big, or the search would take too long (the caller keeps 2-opt).
 */
function clustered<T>(stops: readonly RouteStop<T>[], d: Dist): number[] | null {
  const n = stops.length;
  const groups = new Map<string, number[]>();
  stops.forEach((s, i) => {
    const key = s.group ?? `#${i}`;
    const g = groups.get(key);
    if (g) g.push(i);
    else groups.set(key, [i]);
  });
  const fams = [...groups.values()];
  const m = fams.length;
  if (m === n || m > EXACT_MAX || fams.some((f) => f.length > FAMILY_MAX)) return null;
  const ways = fams.reduce((a, f) => a + f.length * f.length, 0);
  if ((1 << m) * n * ways > CLUSTER_WORK_MAX) return null;
  const famOf = new Int16Array(n);
  fams.forEach((f, k) => f.forEach((i) => (famOf[i] = k)));
  // Inside each family: the shortest path through all of it from every way in (a) to every way out (b).
  const inner = fams.map((f) => familyPaths(f, d));
  const size = (1 << m) * n;
  const cost = new Float64Array(size).fill(Infinity);
  const prevExit = new Int16Array(size).fill(-1);
  const entry = new Int16Array(size).fill(-1);
  for (let k = 0; k < m; k++)
    for (const [a, row] of inner[k]!)
      for (const [b, p] of row) {
        const at = (1 << k) * n + b;
        const v = d(n, a) + p.len;
        if (v < cost[at]!) {
          cost[at] = v;
          entry[at] = a;
        }
      }
  const full = (1 << m) - 1;
  for (let mask = 1; mask <= full; mask++) {
    for (let e = 0; e < n; e++) {
      if (!(mask & (1 << famOf[e]!))) continue;
      const c = cost[mask * n + e]!;
      if (c === Infinity) continue;
      for (let k = 0; k < m; k++) {
        if (mask & (1 << k)) continue;
        const next = mask | (1 << k);
        for (const [a, row] of inner[k]!) {
          const toA = c + d(e, a);
          for (const [b, p] of row) {
            const v = toA + p.len;
            const at = next * n + b;
            if (v < cost[at]!) {
              cost[at] = v;
              prevExit[at] = e;
              entry[at] = a;
            }
          }
        }
      }
    }
  }
  let last = -1;
  for (let e = 0; e < n; e++) if (cost[full * n + e]! < (last < 0 ? Infinity : cost[full * n + last]!)) last = e;
  if (last < 0) return null;
  // Back from the last family: its way in and out give its inner path; the way out of the one before, and so on.
  const parts: number[][] = [];
  for (let mask = full, e = last; e >= 0 && mask; ) {
    const at = mask * n + e;
    const k = famOf[e]!;
    const a = entry[at]!;
    parts.push(inner[k]!.get(a)!.get(e)!.path);
    const pe = prevExit[at]!;
    mask &= ~(1 << k);
    e = pe;
  }
  return parts.reverse().flat();
}

/** Every way through one family: from each stop a to each stop b, the shortest path visiting all of it. */
function familyPaths(f: readonly number[], d: Dist): Map<number, Map<number, { len: number; path: number[] }>> {
  const out = new Map<number, Map<number, { len: number; path: number[] }>>();
  const s = f.length;
  if (s === 1) {
    out.set(f[0]!, new Map([[f[0]!, { len: 0, path: [f[0]!] }]]));
    return out;
  }
  const full = (1 << s) - 1;
  const dist = (i: number, j: number) => d(f[i]!, f[j]!);
  for (let a = 0; a < s; a++) {
    const cost = new Float64Array((1 << s) * s).fill(Infinity);
    const prev = new Int8Array((1 << s) * s).fill(-1);
    cost[(1 << a) * s + a] = 0;
    for (let mask = 1; mask <= full; mask++) {
      if (!(mask & (1 << a))) continue;
      for (let j = 0; j < s; j++) {
        if (!(mask & (1 << j))) continue;
        const c = cost[mask * s + j]!;
        if (c === Infinity) continue;
        for (let k = 0; k < s; k++) {
          if (mask & (1 << k)) continue;
          const next = mask | (1 << k);
          const v = c + dist(j, k);
          if (v < cost[next * s + k]!) {
            cost[next * s + k] = v;
            prev[next * s + k] = j;
          }
        }
      }
    }
    const row = new Map<number, { len: number; path: number[] }>();
    for (let b = 0; b < s; b++) {
      if (b === a) continue;
      const len = cost[full * s + b]!;
      if (len === Infinity) continue;
      const path: number[] = [];
      for (let mask = full, j = b; j >= 0; ) {
        path.push(f[j]!);
        const p = prev[mask * s + j]!;
        mask &= ~(1 << j);
        j = p;
      }
      row.set(f[b]!, { len, path: path.reverse() });
    }
    out.set(f[a]!, row);
  }
  return out;
}

/** Held-Karp over subsets: the cheapest open path from the start (index n) through every stop. */
function exact(n: number, d: Dist): number[] {
  const full = (1 << n) - 1;
  const cost = new Float64Array((1 << n) * n).fill(Infinity);
  const prev = new Int8Array((1 << n) * n).fill(-1);
  for (let j = 0; j < n; j++) cost[(1 << j) * n + j] = d(n, j);
  for (let mask = 1; mask <= full; mask++) {
    for (let j = 0; j < n; j++) {
      if (!(mask & (1 << j))) continue;
      const c = cost[mask * n + j]!;
      if (c === Infinity) continue;
      for (let k = 0; k < n; k++) {
        if (mask & (1 << k)) continue;
        const next = mask | (1 << k);
        const v = c + d(j, k);
        if (v < cost[next * n + k]!) {
          cost[next * n + k] = v;
          prev[next * n + k] = j;
        }
      }
    }
  }
  let last = 0;
  for (let j = 1; j < n; j++) if (cost[full * n + j]! < cost[full * n + last]!) last = j;
  const out: number[] = [];
  for (let mask = full, j = last; j >= 0; ) {
    out.push(j);
    const p = prev[mask * n + j]!;
    mask &= ~(1 << j);
    j = p;
  }
  return out.reverse();
}

/** Nearest neighbour from the start (index n), then 2-opt (reversing a stretch) while it shortens the path. */
function improved(n: number, d: Dist): number[] {
  const left = new Set(Array.from({ length: n }, (_, i) => i));
  const path: number[] = [];
  let at = n;
  while (left.size) {
    let best = -1;
    for (const i of left) if (best < 0 || d(at, i) < d(at, best)) best = i;
    path.push(best);
    left.delete(best);
    at = best;
  }
  const p = (k: number) => (k < 0 ? n : path[k]!);
  for (let improvedOnce = true, rounds = 0; improvedOnce && rounds < 50; rounds++) {
    improvedOnce = false;
    for (let i = 0; i < path.length - 1; i++) {
      for (let k = i + 1; k < path.length; k++) {
        // Reverse path[i..k]: the edge into i and the edge out of k change.
        const before = d(p(i - 1), p(i)) + (k + 1 < path.length ? d(p(k), p(k + 1)) : 0);
        const after = d(p(i - 1), p(k)) + (k + 1 < path.length ? d(p(i), p(k + 1)) : 0);
        if (after < before - 1e-9) {
          path.splice(i, k - i + 1, ...path.slice(i, k + 1).reverse());
          improvedOnce = true;
        }
      }
    }
  }
  return path;
}
