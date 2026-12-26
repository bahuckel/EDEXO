/**
 * The shortest order to fly a boxel's systems (owner, 2026-11-04: "go from g20 > g121 > g96 > g67 and so on from the
 * same boxel, as the routes are shortest that way, instead of going numerically up"). Positions come from routes he
 * plotted in the galaxy map (NavRoute.json gives every system's StarPos, the destination too) and from Spansh's
 * look-up of the boxel; a target alone gives none (FSDTarget and Status.json carry a name and an address only).
 *
 * Nearest neighbour from where he is, then 2-opt on the open path (the start stays fixed): on his Eembaids EG-Y boxel,
 * g0 to g21 by number is 7,575 ly, this order 3,904. Systems with no position follow by number, after the placed ones.
 */
export type Vec3 = readonly [number, number, number];

export interface BoxelOrder {
  /** Every system still to fly: the placed ones in the shortest order, then the rest by number. */
  order: number[];
  /** Light years from the one before (from where he is, for the first); null for a system with no position. */
  legs: (number | null)[];
  /** How many of `order` have a position. */
  placed: number;
  /** The placed ones flown in this order, light years (from where he is when known). */
  orderLy: number;
  /** The same systems flown by number, light years, for comparison. */
  numericLy: number;
}

/** Not Math.hypot: it takes several times as long, and this is asked millions of times for a large boxel. */
function dist(a: Vec3, b: Vec3): number {
  const x = a[0] - b[0];
  const y = a[1] - b[1];
  const z = a[2] - b[2];
  return Math.sqrt(x * x + y * y + z * z);
}

/** Light years along `path` (numbers into `pos`), from `start` when given. */
function pathLy(path: readonly number[], pos: ReadonlyMap<number, Vec3>, start: Vec3 | null): number {
  let ly = 0;
  let at = start;
  for (const n of path) {
    const p = pos.get(n)!;
    if (at) ly += dist(at, p);
    at = p;
  }
  return ly;
}

/** 2-opt passes at most. */
const MAX_PASSES = 40;
/**
 * Each system's nearest few are the only new neighbours a 2-opt move tries (a long new edge never shortens the path):
 * a pass is O(n·K) instead of O(n²), so a g boxel's 2,000 systems take tens of milliseconds, not two seconds.
 */
const K = 12;

/**
 * The points in cubes, for the two nearest searches (owner 2026-11-30: a g boxel's 2,758 systems took 410 ms an order,
 * 380 of them in two scans of every pair). A search looks at the cubes round a point ring by ring and stops once no
 * point further out can be nearer than what it has (`bound`); `remove` takes a point out (the nearest-neighbour walk).
 */
export function cubeIndex(pts: readonly Vec3[]) {
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (const p of pts)
    for (let a = 0; a < 3; a++) {
      if (p[a]! < min[a]!) min[a] = p[a]!;
      if (p[a]! > max[a]!) max[a] = p[a]!;
    }
  const extent = Math.max(1e-6, max[0]! - min[0]!, max[1]! - min[1]!, max[2]! - min[2]!);
  // About two points a cube.
  const size = Math.max(1e-6, extent / Math.max(1, Math.cbrt(pts.length / 2)));
  const dims = Math.floor(extent / size) + 1;
  const cellAt = (p: Vec3, a: number) => Math.floor((p[a]! - min[a]!) / size);
  const keyOf = (x: number, y: number, z: number) => (x * dims + y) * dims + z;
  const cells = new Map<number, number[]>();
  const keyOfPoint = pts.map((p) => keyOf(cellAt(p, 0), cellAt(p, 1), cellAt(p, 2)));
  for (let i = 0; i < pts.length; i++) {
    const k = keyOfPoint[i]!;
    const list = cells.get(k);
    if (list) list.push(i);
    else cells.set(k, [i]);
  }
  return {
    /** Calls `visit` for every point, cube ring by cube ring from `q`, until `bound()` is under the ring's reach. */
    search(q: Vec3, visit: (i: number) => void, bound: () => number): void {
      // No point at all: there is no edge to count the rings from.
      if (!cells.size) return;
      const qx = cellAt(q, 0);
      const qy = cellAt(q, 1);
      const qz = cellAt(q, 2);
      const outside = (c: number) => (c < 0 ? -c : c >= dims ? c - dims + 1 : 0);
      const far = (c: number) => Math.max(Math.abs(c), Math.abs(c - dims + 1));
      const from = Math.max(outside(qx), outside(qy), outside(qz));
      const to = Math.max(far(qx), far(qy), far(qz));
      const lo = (c: number, r: number) => Math.max(0, c - r);
      const hi = (c: number, r: number) => Math.min(dims - 1, c + r);
      for (let r = from; r <= to; r++) {
        // A point in ring r + 1 or beyond is at least r cubes away along one axis (q sits anywhere in its own cube).
        if (r > from && bound() < (r - 1) * size) return;
        for (let x = lo(qx, r); x <= hi(qx, r); x++)
          for (let y = lo(qy, r); y <= hi(qy, r); y++) {
            const edge = Math.abs(x - qx) === r || Math.abs(y - qy) === r;
            for (let z = lo(qz, r); z <= hi(qz, r); z++) {
              if (!edge && Math.abs(z - qz) !== r) {
                // Inside the ring's shell: jump to its far face.
                if (z < qz + r) z = Math.max(z, qz + r - 1);
                continue;
              }
              const list = cells.get(keyOf(x, y, z));
              if (list) for (const i of list) visit(i);
            }
          }
      }
    },
    remove(i: number): void {
      const list = cells.get(keyOfPoint[i]!);
      if (!list) return;
      const at = list.indexOf(i);
      if (at < 0) return;
      list[at] = list[list.length - 1]!;
      list.pop();
      if (!list.length) cells.delete(keyOfPoint[i]!);
    },
  };
}

/**
 * The K nearest of each placed system, by index into `pts`: nearest first, an equal distance to the lower index first
 * (as the scan of every pair it replaced kept them). `start`, where he is, takes the index after the last: it has its
 * own nearest and is a neighbour like the others, but stays out of the cubes, which are sized by the boxel. Thousands
 * of light years away it would stretch them until every system sat in one.
 */
function nearestOf(pts: readonly Vec3[], start: Vec3 | null): number[][] {
  const index = cubeIndex(pts);
  const S = pts.length;
  const nearestTo = (a: Vec3, self: number): number[] => {
    const js: number[] = [];
    const ds: number[] = [];
    const visit = (j: number) => {
      if (j === self) return;
      const d = dist(a, j === S ? start! : pts[j]!);
      let k = js.length;
      if (k === K) {
        if (d > ds[K - 1]! || (d === ds[K - 1]! && j > js[K - 1]!)) return;
        k = K - 1;
      }
      // Up past every one further than it.
      while (k > 0 && (d < ds[k - 1]! || (d === ds[k - 1]! && j < js[k - 1]!))) {
        js[k] = js[k - 1]!;
        ds[k] = ds[k - 1]!;
        k--;
      }
      js[k] = j;
      ds[k] = d;
    };
    if (start) visit(S);
    index.search(a, visit, () => (js.length < K ? Infinity : ds[K - 1]!));
    return js;
  };
  const near = pts.map((a, i) => nearestTo(a, i));
  if (start) near.push(nearestTo(start, S));
  return near;
}

/**
 * 2-opt on the open path, in place: reverse path[i..j] when the new edge (before i → path[j]) and the one after it
 * shorten the path. Before position 0 is `start` (none: the first system stays first). The new edge's far end is one of
 * the near end's nearest few.
 */
function twoOpt(path: number[], pos: ReadonlyMap<number, Vec3>, start: Vec3 | null): void {
  const pts = path.map((n) => pos.get(n)!);
  const near = nearestOf(pts, start);
  const S = pts.length; // `start`'s index in `near`
  const at = path.map((_n, k) => k); // position k holds point at[k]
  const where = at.slice(); // point → its position
  const pt = (k: number): Vec3 => (k < 0 ? start! : pts[at[k]!]!);
  for (let pass = 0, better = true; better && pass < MAX_PASSES; pass++) {
    better = false;
    const flip = (i: number, j: number) => {
      for (let lo = i, hi = j; lo < hi; lo++, hi--) [at[lo], at[hi]] = [at[hi]!, at[lo]!];
      for (let k = i; k <= j; k++) where[at[k]!] = k;
      better = true;
    };
    const first = start ? 0 : 1;
    for (let i = first; i < at.length; i++) {
      const a = pt(i - 1);
      const b = pt(i);
      const ab = dist(a, b);
      let moved = false;
      // A new edge from a (the one before i) to a near c further on: reverse i..c.
      for (const c of near[i === 0 ? S : at[i - 1]!]!) {
        if (c === S) continue;
        const j = where[c]!;
        if (j <= i) continue;
        const ac = dist(a, pts[c]!);
        if (ac >= ab) break; // the rest are further still
        const d = j + 1 < at.length ? pt(j + 1) : null;
        if (ab + (d ? dist(pts[c]!, d) : 0) - ac - (d ? dist(b, d) : 0) > 1e-9) {
          flip(i, j);
          moved = true;
          break;
        }
      }
      if (moved) continue;
      // A new edge from b to a near e further back: reverse e..i-1 (e stays after the point before it).
      for (const e of near[at[i]!]!) {
        if (e === S) continue;
        const j = where[e]!;
        if (j >= i - 1 || j < first) continue;
        const be = dist(b, pts[e]!);
        if (be >= ab) break;
        const c = pt(j - 1);
        if (ab + dist(c, pts[e]!) - be - dist(c, a) > 1e-9) {
          flip(j, i - 1);
          break;
        }
      }
    }
  }
  const out = at.map((k) => path[k]!);
  path.splice(0, path.length, ...out);
}

/**
 * The last few answers: the Boxels screen and the run ask for the same order after every refresh, and a position only
 * ever joins (a plotted route, a look-up), so the systems left, how many are placed and where he is say it all.
 */
const memo = new Map<string, BoxelOrder>();

export function shortestBoxelOrder(todo: readonly number[], pos: ReadonlyMap<number, Vec3>, start: Vec3 | null): BoxelOrder {
  // Each placed system's position is in the key: two boxels with the same numbers left are not one order (review
  // 2026-11-05: the second got the first's).
  const where = todo.map((n) => {
    const p = pos.get(n);
    return p ? `${n}@${p[0].toFixed(1)},${p[1].toFixed(1)},${p[2].toFixed(1)}` : String(n);
  });
  const key = `${where.join(";")}|${start ? start.map((v) => v.toFixed(2)).join(",") : "-"}`;
  const hit = memo.get(key);
  if (hit) return hit;
  const o = computeOrder(todo, pos, start);
  memo.set(key, o);
  if (memo.size > 8) memo.delete(memo.keys().next().value!);
  return o;
}

function computeOrder(todo: readonly number[], pos: ReadonlyMap<number, Vec3>, start: Vec3 | null): BoxelOrder {
  const byNumber = [...todo].sort((a, b) => a - b);
  const placed = byNumber.filter((n) => pos.has(n));
  const unplaced = byNumber.filter((n) => !pos.has(n));
  // Nearest neighbour: from where he is, else from the lowest placed system. An equal distance: the lower number.
  const path: number[] = [];
  const pts = placed.map((n) => pos.get(n)!);
  const cubes = cubeIndex(pts);
  let left = placed.length;
  let at = start;
  if (!at && placed.length) {
    path.push(placed[0]!);
    cubes.remove(0);
    left--;
    at = pts[0]!;
  }
  while (left > 0) {
    let best = -1;
    let bestD = Infinity;
    const from = at!;
    cubes.search(
      from,
      (k) => {
        const d = dist(from, pts[k]!);
        if (d < bestD || (d === bestD && placed[k]! < placed[best]!)) [best, bestD] = [k, d];
      },
      () => bestD,
    );
    path.push(placed[best]!);
    cubes.remove(best);
    left--;
    at = pts[best]!;
  }
  twoOpt(path, pos, start);
  // A heuristic: on a few small layouts by number is shorter (review 2026-11-05, 8 of 3,000): then it is that.
  if (pathLy(path, pos, start) > pathLy(placed, pos, start)) path.splice(0, path.length, ...placed);
  const legs: (number | null)[] = [];
  let prev = start;
  for (const n of path) {
    const q = pos.get(n)!;
    legs.push(prev ? Math.round(dist(prev, q)) : null);
    prev = q;
  }
  return {
    order: [...path, ...unplaced],
    legs: [...legs, ...unplaced.map(() => null)],
    placed: path.length,
    orderLy: Math.round(pathLy(path, pos, start)),
    numericLy: Math.round(pathLy(placed, pos, start)),
  };
}
