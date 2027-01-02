/*
  The overview's systems put in order of their place, so a part of the galaxy is one run of points on the graphics card:
  what the camera does not see costs nothing, and the first part of a cell's run is a fair sample of all of it, which is
  what is drawn of a cell so far away that its systems share pixels (engineReach.ts). The index has them by their
  address, which scatters neighbours over the whole file.
*/
import { TILE_ORIGIN, TILE_SIZE_LY, type CellBounds } from "../../shared/galaxyGrid";
import type { OverviewPoints } from "./galaxyBinary";

export interface StarOrder {
  /** Each drawn point's place in the overview as it came. */
  from: Uint32Array;
  /** Per cell with a system in it: its texel in the cell mask (engineGl.ts), its first point and how many. */
  texel: Uint32Array;
  first: Uint32Array;
  count: Uint32Array;
  /** And its middle in three's space, x y z. */
  middle: Float32Array;
  /**
   * The points once more, as a list for the card: the first of every cell, then the next few of each, and so on. Its
   * first `upTo[l]` are the first `stepSize(l)` of every cell, so a thin sample of the whole galaxy is one call; cell
   * by cell it took thousands, which is what a graphics card is slowest at.
   */
  evenly: Uint32Array;
  upTo: Uint32Array;
}

/** How many of each cell the steps of `evenly` come to: four steps to twice as many. */
export const stepSize = (l: number): number => (l < 4 ? l + 1 : Math.round(4 * 2 ** ((l - 3) / 4)));
/** The first step that has `n` of each. */
export function stepFor(n: number): number {
  let l = n <= 4 ? Math.max(0, Math.ceil(n) - 1) : Math.max(3, Math.floor(3 + 4 * Math.log2(n / 4)) - 1);
  while (stepSize(l) < n) l++;
  return l;
}

const gcd = (a: number, b: number): number => (b ? gcd(b, a % b) : a);

/** A step that visits all `n` places once, spread evenly from the first one on (the golden ratio's). */
export function evenStep(n: number): number {
  let m = Math.max(1, Math.round(n * 0.6180339887));
  while (gcd(m, n) !== 1) m--;
  return m;
}

/** The order, a part at a time: each `yield` lets the page breathe (5.4 million systems take about 0.2 s in all). */
function* orderSteps(o: OverviewPoints, b: CellBounds): Generator<void, StarOrder> {
  const { x: dx, y: dy, z: dz } = b.dims;
  const axis = (k: 0 | 1 | 2, origin: number, lowest: number, size: number) =>
    Uint16Array.from({ length: 65536 }, (_, q) => {
      const c = Math.floor((o.min[k] + q * o.step[k] - origin) / TILE_SIZE_LY) - lowest;
      // Rounded to the overview's 1.5 ly a system at the rim may fall just outside.
      return Math.min(size - 1, Math.max(0, c));
    });
  const ax = axis(0, TILE_ORIGIN.x, b.min.cx, dx);
  const ay = axis(1, TILE_ORIGIN.y, b.min.cy, dy);
  const az = axis(2, TILE_ORIGIN.z, b.min.cz, dz);
  const p = o.positions;
  const cells = dx * dy * dz;
  const next = new Uint32Array(cells + 1);
  const cell = new Uint32Array(o.count);
  for (let i = 0, j = 0; i < o.count; i++, j += 3) {
    const id = (ay[p[j + 1]! + 32768]! * dz + az[p[j + 2]! + 32768]!) * dx + ax[p[j]! + 32768]!;
    cell[i] = id;
    next[id + 1]!++;
  }
  yield;
  let used = 0;
  for (let i = 0; i < cells; i++) {
    if (next[i + 1]) used++;
    next[i + 1]! += next[i]!;
  }
  const first = next.slice();
  const sorted = new Uint32Array(o.count);
  for (let i = 0; i < o.count; i++) sorted[next[cell[i]!]!++] = i;
  yield;
  const out: StarOrder = {
    from: new Uint32Array(o.count),
    texel: new Uint32Array(used),
    first: new Uint32Array(used),
    count: new Uint32Array(used),
    middle: new Float32Array(used * 3),
    evenly: new Uint32Array(o.count),
    upTo: new Uint32Array(0),
  };
  for (let id = 0, c = 0; id < cells; id++) {
    const at = first[id]!;
    const n = first[id + 1]! - at;
    if (!n) continue;
    out.texel[c] = id;
    out.first[c] = at;
    out.count[c] = n;
    const row = Math.floor(id / dx);
    out.middle[c * 3] = TILE_ORIGIN.x + (b.min.cx + (id % dx) + 0.5) * TILE_SIZE_LY;
    out.middle[c * 3 + 1] = TILE_ORIGIN.y + (b.min.cy + Math.floor(row / dz) + 0.5) * TILE_SIZE_LY;
    out.middle[c * 3 + 2] = -(TILE_ORIGIN.z + (b.min.cz + (row % dz) + 0.5) * TILE_SIZE_LY);
    c++;
    const step = evenStep(n);
    for (let k = 0, j = 0; k < n; k++, j = (j + step) % n) out.from[at + k] = sorted[at + j]!;
  }
  yield;
  const upTo: number[] = [];
  for (let l = 0, had = 0, at = 0; at < o.count; l++) {
    const size = stepSize(l);
    for (let c = 0; c < used; c++) {
      const end = out.first[c]! + Math.min(out.count[c]!, size);
      for (let k = out.first[c]! + had; k < end; k++) out.evenly[at++] = k;
    }
    had = size;
    upTo.push(at);
    if (l % 8 === 7) yield;
  }
  out.upTo = Uint32Array.from(upTo);
  return out;
}

/** The overview's arrays in that order, in place of the ones it came with. */
function* arrangeSteps(o: OverviewPoints, from: Uint32Array): Generator<void, void> {
  const n = o.count;
  const pos = new Int16Array(n * 3);
  for (let i = 0, j = 0; i < n; i++, j += 3) {
    const k = from[i]! * 3;
    pos[j] = o.positions[k]!;
    pos[j + 1] = o.positions[k + 1]!;
    pos[j + 2] = o.positions[k + 2]!;
  }
  o.positions = pos;
  yield;
  const tiers = new Uint8Array(n);
  const species = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    tiers[i] = o.tiers[from[i]!]!;
    species[i] = o.species[from[i]!]!;
  }
  o.tiers = tiers;
  o.species = species;
  yield;
  const values = new Uint16Array(n);
  for (let i = 0; i < n; i++) values[i] = o.values[from[i]!]!;
  o.values = values;
}

/** Lets the page draw and answer in between; a timer would wait a second a time in a window behind others. */
const breathe = () =>
  new Promise<void>((done) => {
    const c = new MessageChannel();
    c.port1.onmessage = () => {
      c.port1.close();
      done();
    };
    c.port2.postMessage(0);
  });

/** Puts the overview in order of place, and says where each cell's run is. */
export async function arrange(o: OverviewPoints, bounds: CellBounds): Promise<StarOrder> {
  const sorting = orderSteps(o, bounds);
  let s = sorting.next();
  for (; !s.done; s = sorting.next()) await breathe();
  for (const moving = arrangeSteps(o, s.value.from); !moving.next().done; ) await breathe();
  return s.value;
}
