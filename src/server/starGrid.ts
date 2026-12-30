/** Stars grouped by place, for the planner's look-ups round a point (predictedNeutrons.ts, secondNeutrons.ts). */
type Pt = { x: number; y: number; z: number };

/** Grid cells an axis (offset so negative coordinates fit): ±50,000 ly in 80 ly cells is ±625. */
const GRID_AXIS = 4096;
/** Fine cells a side of a coarse one: a look-up first skips the empty coarse cells (most of space off a corridor). */
const GRID_COARSE = 8;

/** One fine cell of {@link predictedGrid}: its low corner and its stars. */
interface GridBox<S> {
  x0: number;
  y0: number;
  z0: number;
  stars: S[];
}

/**
 * Stars in `side` ly cells, the cells grouped `GRID_COARSE` a side, both keyed by number (1.4.7, plan-1.4.6 §103):
 * the predicted stars sit in a corridor along the route, and a supercharge's look-up round a point (up to 1,500 ly
 * where neutron stars are few) read every 80 ly cell of its cube by a text key (59,000 at 1,500 ly, 1,000 at a ×4
 * supercharge's 360), nearly all empty, on every step of the search: 8 of a plan's 14 s on the owner's 22,500 ly
 * route (1.4.6, research-13122026/neutron-route). Coordinates up to ±160,000 ly. `eachToward` goes as the neutron
 * index's ({@link NeutronIndex.eachToward}): cells by the most distance to `to` they could gain, skipping those
 * that cannot beat `floor(near)` (the visits it skips are ones the planner would turn down).
 */
export function predictedGrid<S extends Pt>(stars: readonly S[], side: number) {
  const ix = (v: number, size: number) => Math.floor(v / size) + GRID_AXIS / 2;
  const keyOf = (x: number, y: number, z: number) => (x * GRID_AXIS + y) * GRID_AXIS + z;
  const fine = new Map<number, GridBox<S>>();
  for (const s of stars) {
    const fx = ix(s.x, side);
    const fy = ix(s.y, side);
    const fz = ix(s.z, side);
    const k = keyOf(fx, fy, fz);
    const box = fine.get(k);
    if (box) box.stars.push(s);
    else {
      const half = GRID_AXIS / 2;
      fine.set(k, { x0: (fx - half) * side, y0: (fy - half) * side, z0: (fz - half) * side, stars: [s] });
    }
  }
  const coarseSide = side * GRID_COARSE;
  const coarse = new Map<number, GridBox<S>[]>();
  for (const box of fine.values()) {
    const k = keyOf(ix(box.x0, coarseSide), ix(box.y0, coarseSide), ix(box.z0, coarseSide));
    const list = coarse.get(k);
    if (list) list.push(box);
    else coarse.set(k, [box]);
  }
  // Distance from a coordinate to a cell's span on that axis.
  const gap = (v: number, lo: number) => Math.max(lo - v, 0, v - (lo + side));
  /** The fine cells with a part within `r` of `p`, with how near that part is. */
  const boxesNear = (p: Pt, r: number, each: (box: GridBox<S>, near: number) => void) => {
    for (let cx = ix(p.x - r, coarseSide); cx <= ix(p.x + r, coarseSide); cx++)
      for (let cy = ix(p.y - r, coarseSide); cy <= ix(p.y + r, coarseSide); cy++)
        for (let cz = ix(p.z - r, coarseSide); cz <= ix(p.z + r, coarseSide); cz++) {
          const list = coarse.get(keyOf(cx, cy, cz));
          if (!list) continue;
          for (const box of list) {
            const near = Math.hypot(gap(p.x, box.x0), gap(p.y, box.y0), gap(p.z, box.z0));
            if (near <= r) each(box, near);
          }
        }
  };
  return {
    /** Every star within `r` ly of `p`, with its distance. */
    within(p: Pt, r: number, each: (s: S, d: number) => void): void {
      const r2 = r * r;
      boxesNear(p, r, (box) => {
        for (const s of box.stars) {
          const d2 = (s.x - p.x) ** 2 + (s.y - p.y) ** 2 + (s.z - p.z) ** 2;
          if (d2 <= r2) each(s, Math.sqrt(d2));
        }
      });
    },
    /** The stars within `r` of `p` that bring `to` nearer by more than `floor(their distance)`, likeliest cells first. */
    eachToward(p: Pt, r: number, to: Pt, visit: (s: S, gain: number, d: number) => void, floor: (near: number) => number): void {
      const left = Math.hypot(to.x - p.x, to.y - p.y, to.z - p.z);
      const least = Math.max(0, floor(0));
      const boxes: { box: GridBox<S>; most: number; near: number }[] = [];
      boxesNear(p, r, (box, near) => {
        const most = left - Math.hypot(gap(to.x, box.x0), gap(to.y, box.y0), gap(to.z, box.z0));
        if (most > least) boxes.push({ box, most, near });
      });
      boxes.sort((a, b) => b.most - a.most);
      const r2 = r * r;
      for (const { box, most, near } of boxes) {
        if (most <= floor(0)) return;
        if (most <= floor(near)) continue;
        for (const s of box.stars) {
          const d2 = (s.x - p.x) ** 2 + (s.y - p.y) ** 2 + (s.z - p.z) ** 2;
          if (d2 > r2) continue;
          const d = Math.sqrt(d2);
          const gain = left - Math.hypot(to.x - s.x, to.y - s.y, to.z - s.z);
          if (gain > 0 && gain > floor(d)) visit(s, gain, d);
        }
      }
    },
  };
}
