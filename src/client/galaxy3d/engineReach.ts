/*
  View > Performance: how much of the galaxy the map draws, and lets be clicked. The camera looks out through a cone:
  from Low, a circle round the pointer, over Medium, a wider one, to High, the whole picture; each as far as its reach.
  Ultra has neither end. Of a cell so far away that its systems share pixels only a sample is drawn, each of it with
  the light of those it stands for: from outside the galaxy thousands stood on every pixel, each of them paid for.
*/
import * as THREE from "three";
import { TILE_SIZE_LY } from "../../shared/galaxyGrid";
import { stepFor, stepSize } from "./starOrder";
import type { GalaxyEngine } from "./GalaxyEngine";

export interface MapLevel {
  name: string;
  /** The circle round the pointer, its radius in picture heights; 0 is the whole picture. */
  circle: number;
  /** How far is drawn, times the camera's distance from what it looks at. */
  reach: number;
  /** Most systems drawn for one pixel, and in one frame, of the overview. */
  perPixel: number;
  stars: number;
  /** The clouds' pixels to one of the picture's, across: they are soft, and half of every frame's cost. */
  clouds: number;
  /** Most close-up systems and cells shown, and cells kept. */
  closeUp: number;
  cells: number;
  kept: number;
}

export const MAP_LEVELS: readonly MapLevel[] = [
  { name: "Low", circle: 0.22, reach: 1.5, perPixel: 1, stars: 300_000, clouds: 1 / 3, closeUp: 400_000, cells: 30, kept: 80 },
  { name: "Medium", circle: 0.5, reach: 2, perPixel: 2, stars: 600_000, clouds: 1 / 2, closeUp: 1_500_000, cells: 60, kept: 160 },
  { name: "High", circle: 0, reach: 3, perPixel: 3, stars: 1_200_000, clouds: 1 / 2, closeUp: 3_000_000, cells: 120, kept: 400 },
  { name: "Ultra", circle: 0, reach: Infinity, perPixel: 24, stars: Infinity, clouds: 1, closeUp: 6_000_000, cells: 160, kept: 400 },
];
export const DEFAULT_LEVEL = 2;

/** Everything; still a number the shaders can divide by. */
const ENDLESS = 1e9;
/** From a cell's middle to its corner. */
const CELL_R = (TILE_SIZE_LY * Math.sqrt(3)) / 2;
/** A cell's undrawn rest smaller than this is drawn too: one run more costs more than they do. */
const SMALL_REST = 64;
/** In few calls: a cell with this many systems for each pixel it covers gets no run of its own for more. */
const FINE_ENOUGH = 0.5;
/** More runs than this in a frame, each a call to the graphics card, and every cell's first few come in one (`evenly`). */
export const MANY_RUNS = 64;

export const reachUniforms = () => ({
  /** How far from the camera systems are drawn, ly. */
  uReach: { value: ENDLESS },
  /** The circle they are drawn in: its middle (-1 to 1) and its half width and height (of 2); 0: everywhere. */
  uCircle: { value: new THREE.Vector4() },
});

/** Which system (its bio-index ordinal) a drawn point of the overview is. */
export function overviewOrdinal(eng: GalaxyEngine): (k: number) => number {
  const from = eng.order!.from;
  const stride = eng.stats.stride;
  return (k) => from[k]! * stride;
}

/** GalaxyEngine.setPerformance. */
export function setPerformance(eng: GalaxyEngine, level: number): void {
  eng.level = MAP_LEVELS[level] ?? MAP_LEVELS[DEFAULT_LEVEL]!;
  eng.lodDirty = true;
  eng.groupsKey = "";
  eng.settleAt = performance.now();
  eng.invalidate();
}

/** The pointer moved: the circle goes with it. True when there is one. */
export function pointAt(eng: GalaxyEngine, x: number, y: number): boolean {
  eng.pointer = { x: (x / eng.host.clientWidth) * 2 - 1, y: 1 - (y / eng.host.clientHeight) * 2 };
  if (!eng.level.circle) return false;
  eng.lodDirty = true;
  eng.settleAt = performance.now();
  eng.invalidate();
  return true;
}

/**
 * How far is drawn and where, for the camera as it stands. Both open up towards the distance from which single systems
 * cannot be told apart nor clicked: from there on it is the galaxy that is looked at, and the sample keeps it cheap.
 */
export function look(eng: GalaxyEngine): void {
  const d = eng.camera.position.distanceTo(eng.controls.target);
  const open = THREE.MathUtils.smoothstep(d, eng.fineDistance * 0.5, eng.fineDistance * 1.5);
  const l = eng.level;
  eng.reach.uReach.value = open < 1 && l.reach < Infinity ? Math.min(ENDLESS, (d * l.reach + 1_500) / (1 - open)) : ENDLESS;
  const c = eng.reach.uCircle.value;
  if (!l.circle || open >= 1) c.set(0, 0, 0, 0);
  else {
    const r = (l.circle * 2) / (1 - open);
    c.set(eng.pointer.x, eng.pointer.y, r / eng.camera.aspect, r);
  }
  /*
    The cone's sides. Of the picture's own only what the circle's square leaves of them: a narrower view of the same
    camera, by the same rule as the picking's.
  */
  const cam = eng.camera;
  cam.updateMatrixWorld();
  eng.tmpMat.copy(cam.projectionMatrix);
  if (c.z > 0) {
    const from = (at: number, half: number) => Math.max(-1, at - half);
    const to = (at: number, half: number) => Math.min(1, at + half);
    const [x0, x1, y0, y1] = [from(c.x, c.z), to(c.x, c.z), from(c.y, c.w), to(c.y, c.w)];
    // Outside the picture altogether (a narrow window made narrower): the thinnest view there is, not one inside out.
    const w = Math.max(1e-3, x1 - x0);
    const h = Math.max(1e-3, y1 - y0);
    NARROW.set(2 / w, 0, 0, -(x0 + x1) / w, 0, 2 / h, 0, -(y0 + y1) / h, 0, 0, 1, 0, 0, 0, 0, 1);
    eng.tmpMat.premultiply(NARROW);
  }
  eng.sight.setFromProjectionMatrix(eng.tmpMat.multiply(cam.matrixWorldInverse));
}
const NARROW = new THREE.Matrix4();
const BALL = new THREE.Sphere();

/** Whether any of a ball (three's space) is drawn, by look()'s last answer. */
export function seen(eng: GalaxyEngine, x: number, y: number, z: number, r = CELL_R): boolean {
  BALL.center.set(x, y, z);
  BALL.radius = r;
  return BALL.center.distanceTo(eng.camera.position) - r < eng.reach.uReach.value && eng.sight.intersectsSphere(BALL);
}

/** Whether a place on the screen (CSS px), `away` ly from the camera, is drawn. */
export function inReach(eng: GalaxyEngine, x: number, y: number, away: number): boolean {
  if (away > eng.reach.uReach.value) return false;
  const c = eng.reach.uCircle.value;
  if (!c.z) return true;
  const dx = ((x / eng.host.clientWidth) * 2 - 1 - c.x) / c.z;
  const dy = (1 - (y / eng.host.clientHeight) * 2 - c.y) / c.w;
  return dx * dx + dy * dy < 1;
}

/** A light a drawn system has for the ones it stands for, in the mask's byte: 16 steps to twice as much. */
export const shareCode = (of: number, drawn: number): number =>
  Math.min(254, Math.max(0, Math.round(16 * Math.log2(of / Math.max(1, drawn)))));
/** The mask's byte of a cell drawn close up. */
export const CLOSE_UP = 255;

/**
 * This frame's part of the overview: the runs of the cells in sight, shortened where their systems would share pixels,
 * and the close-up cells in sight.
 */
export function chooseDrawn(eng: GalaxyEngine): void {
  look(eng);
  for (const t of eng.tiles.values()) {
    const on = t.points.visible && seen(eng, ...t.middle);
    t.points.layers.mask = on ? 1 : 0;
  }
  const o = eng.order;
  const mask = eng.mask?.image.data as Uint8Array | undefined;
  if (!o || !mask || !eng.overview) return;
  const cells = o.texel.length;
  const want = (eng.want ??= new Float32Array(cells));
  const enough = (eng.enough ??= new Float32Array(cells));
  const runs = (eng.runs ??= { first: new Int32Array(cells), count: new Int32Array(cells), n: 0, evenly: 0 });
  const p = eng.camera.position;
  // A cell's systems per ly² of its distance, at the most for one pixel.
  const px = (TILE_SIZE_LY * eng.pointUniforms.uViewH.value) / (2 * Math.tan((eng.camera.fov * Math.PI) / 360));
  const most = px * px * eng.level.perPixel;
  let sum = 0;
  for (let i = 0, j = 0; i < cells; i++, j += 3) {
    want[i] = 0;
    if (mask[o.texel[i]!] === CLOSE_UP) continue;
    const x = o.middle[j]!;
    const y = o.middle[j + 1]!;
    const z = o.middle[j + 2]!;
    if (!seen(eng, x, y, z)) continue;
    const near = Math.max(TILE_SIZE_LY / 2, Math.hypot(x - p.x, y - p.y, z - p.z) - TILE_SIZE_LY / 2);
    sum += want[i] = Math.min(o.count[i]!, most / (near * near));
    enough[i] = (px * px * FINE_ENOUGH) / (near * near);
  }
  // While the camera moves, no more than this card keeps up with (engineFrame.ts pace).
  const fit = Math.min(1, eng.level.stars / Math.max(1, sum)) * (eng.settleAt ? eng.ease : 1);
  let n = 0;
  let drawn = 0;
  let end = -1;
  for (let i = 0; i < cells; i++) {
    if (!want[i]) continue;
    const all = o.count[i]!;
    let k = Math.ceil(want[i]! * fit);
    if (all - k < SMALL_REST || k > all * 0.9) k = all;
    want[i] = k;
    mask[o.texel[i]!] = shareCode(all, k);
    drawn += k;
    const first = o.first[i]!;
    if (first === end) runs.count[n - 1]! += k;
    else {
      runs.first[n] = first;
      runs.count[n++] = k;
    }
    end = first + k;
  }
  runs.n = n;
  runs.evenly = 0;
  if (n > MANY_RUNS) drawn = inFewCalls(eng, drawn);
  eng.stats.drawn = drawn;
  eng.stats.calls = runs.n + (runs.evenly ? 1 : 0);
  eng.mask!.needsUpdate = true;
}

/**
 * The same part of the overview in a few calls: the first of every cell in one, in sight or not, and runs only for the
 * cells in which those would show as single grains. Returns how many points that is.
 */
function inFewCalls(eng: GalaxyEngine, before: number): number {
  const o = eng.order!;
  const want = eng.want!;
  const enough = eng.enough!;
  const runs = eng.runs!;
  const mask = eng.mask!.image.data as Uint8Array;
  const cells = want.length;
  const steps = o.upTo.length;
  // The lowest step that leaves few enough cells wanting more, as long as it is no more than was to be drawn.
  const above = new Uint32Array(steps + 1);
  for (let i = 0; i < cells; i++) if (want[i]) above[Math.min(steps - 1, stepFor(Math.min(want[i]!, enough[i]!)))]!++;
  let l = steps - 1;
  for (let more = above[l]!; l > 0 && more <= MANY_RUNS; more += above[l]!) l--;
  while (l > 0 && o.upTo[l]! > before) l--;
  const size = stepSize(l);
  runs.evenly = o.upTo[l]!;
  let drawn = runs.evenly;
  let n = 0;
  for (let i = 0; i < cells; i++) {
    const t = o.texel[i]!;
    if (mask[t] === CLOSE_UP) continue;
    const all = o.count[i]!;
    let k = Math.min(all, size);
    const more = Math.ceil(Math.min(want[i]!, enough[i]!)) - k;
    // A quarter more is not worth a run: the ones drawn take that light over.
    if (more > k / 4) {
      runs.first[n] = o.first[i]! + k;
      runs.count[n++] = more;
      drawn += more;
      k += more;
    }
    mask[t] = shareCode(all, k);
  }
  runs.n = n;
  return drawn;
}

/** Draws what chooseDrawn chose; three has just bound all it takes, for no points at all (engineData.ts). */
export function drawRuns(eng: GalaxyEngine): void {
  const r = eng.runs;
  if (!r) return;
  const gl = eng.renderer.getContext() as WebGL2RenderingContext;
  if (r.evenly) gl.drawElements(gl.POINTS, r.evenly, gl.UNSIGNED_INT, 0);
  if (!r.n) return;
  const many = gl.getExtension("WEBGL_multi_draw");
  if (many) many.multiDrawArraysWEBGL(gl.POINTS, r.first, 0, r.count, 0, r.n);
  else for (let i = 0; i < r.n; i++) gl.drawArrays(gl.POINTS, r.first[i]!, r.count[i]!);
}
