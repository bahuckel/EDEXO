/*
  The galaxy map's "Colour by: Star": each system's main star, asked for the first time the map colours by it
  (server/galaxyStarClasses.ts, a byte per system) and written onto the overview and every loaded tile. Where there is no
  star data (an index without it), the map colours by evidence and its legend says so.
*/
import * as THREE from "three";
import { STAR_LOOKS } from "@shared/starLook";
import { cellKey, TILE_ORIGIN, TILE_SIZE_LY } from "../../shared/galaxyGrid";
import { readStarClasses } from "./galaxyBinary";
import { drawApart } from "./engineFilter";
import { overviewOrdinal } from "./engineReach";
import type { Colour } from "./mapConstants";
import type { GalaxyEngine } from "./GalaxyEngine";

/** A failed request (server busy) is made again after this long; "no star data" (404) is not. */
const STARS_RETRY_MS = 5_000;

/** The looks as the shader takes them, by the byte's low bits. */
export const starUniforms = () => ({
  uStarColour: { value: STAR_LOOKS.map((s) => new THREE.Vector3(...s.colour)) },
  uStarSize: { value: STAR_LOOKS.map((s) => new THREE.Vector2(s.size, s.light)) },
  uMaxStar: { value: 48 },
  uFocus: { value: 1 },
  uStarPx: { value: 1.5 },
  uDepth: { value: 0 },
});

/**
 * How big a star like the Sun is drawn at the camera's target, and how fast those behind it fade: about half the room
 * between two neighbours there, so the crowded Bubble stays points of light and a lonely arm's stars are seen. From far
 * outside the disc every system counts the same, as in the other colourings.
 */
export function starView(eng: GalaxyEngine, distance: number): void {
  const u = eng.pointUniforms;
  const stars = u.uMode.value === 3;
  const far = THREE.MathUtils.smoothstep(distance, 8_000, 40_000);
  eng.composite.material.uniforms.uLong!.value = stars ? 0.35 + 0.65 * far : 0;
  eng.markerStars.value = stars ? 1 - 0.95 * THREE.MathUtils.smoothstep(Math.log(distance), Math.log(200), Math.log(2_500)) : 0;
  if (!stars) return;
  // From the middle distance each star is a dot of a pixel or two: more light, or the crowd is a brown haze. Further out
  // so many share a pixel that they need no more of it: with it the crowded places burned to white.
  const dots =
    THREE.MathUtils.smoothstep(distance, 400, 1_500) *
    (1 - THREE.MathUtils.smoothstep(Math.log(distance), Math.log(4_000), Math.log(16_000)));
  u.uIntensity.value *= 1.25 + dots;
  const apart = u.uViewH.value / Math.sqrt(crowdAhead(eng) * distance ** 3);
  const ratio = eng.renderer.getPixelRatio();
  u.uFocus.value = distance;
  u.uStarPx.value = Math.min(MAX_FOCUS_PX * ratio, Math.max(u.uMinSize.value, apart * 0.55));
  u.uDepth.value = 2 * (1 - far);
}
const MAX_FOCUS_PX = 34;
/** Systems per cubic light year that are reckoned with where there are fewer. */
const LEAST_CROWD = 3e-6;

/**
 * How crowded it is at the camera's target, or behind it, where that counts for more: the target can stand over the
 * Bubble or beside the galaxy, with nothing round it and millions of systems in the picture. By the target alone each
 * of them was a disc of 34 px, and together they were one white patch.
 */
function crowdAhead(eng: GalaxyEngine): number {
  const t = eng.controls.target;
  const p = eng.camera.position;
  let most = LEAST_CROWD;
  for (const s of [1, 1.5, 2, 3, 4.5]) {
    const at = (c: "x" | "y" | "z") => p[c] + (t[c] - p[c]) * s;
    most = Math.max(most, crowd(eng, at("x"), at("y"), -at("z")) / s ** 3);
  }
  return most;
}

/** Systems per cubic light year round a place (game coordinates), from the cells' counts, without a step between two cells. */
function crowd(eng: GalaxyEngine, x: number, y: number, z: number): number {
  if (!eng.cells) return 0;
  const at = (eng.cellSystems ??= new Map(eng.cells.cells.map((c) => [cellKey(c), c.systems])));
  const g = [x - TILE_ORIGIN.x, y - TILE_ORIGIN.y, z - TILE_ORIGIN.z].map((v) => v / TILE_SIZE_LY - 0.5);
  let sum = 0;
  for (let i = 0; i < 8; i++) {
    const c = g.map((v, k) => Math.floor(v) + ((i >> k) & 1));
    const share = g.reduce((w, v, k) => w * (1 - Math.abs(v - c[k]!)), 1);
    sum += share * (at.get(cellKey({ cx: c[0]!, cy: c[1]!, cz: c[2]! })) ?? 0);
  }
  return sum / TILE_SIZE_LY ** 3;
}

/** GalaxyEngine.setColourMode. */
export function setColourMode(eng: GalaxyEngine, mode: Colour): void {
  eng.colourMode = mode;
  if (mode === 3 && eng.stats.stars === "off") void loadStars(eng);
  applyMode(eng);
}

function applyMode(eng: GalaxyEngine): void {
  const mode = eng.colourMode;
  eng.pointUniforms.uMode.value = mode === 3 && eng.stats.stars === "missing" ? 0 : mode;
  eng.settleAt = performance.now(); // colouring by value ranks the rings by value
  eng.invalidate();
}

async function loadStars(eng: GalaxyEngine): Promise<void> {
  eng.stats.stars = "loading";
  let again = false;
  try {
    const r = await fetch(`${eng.api}/api/galaxy/star-classes`, { signal: eng.requests.signal });
    if (r.status === 404) eng.stats.stars = "missing";
    else if (!r.ok) again = true;
    else {
      const classes = readStarClasses(await r.arrayBuffer());
      if (eng.disposed) return;
      eng.starClasses = classes;
      eng.stats.stars = "ready";
      markStars(eng);
    }
  } catch {
    again = true;
  }
  if (eng.disposed) return;
  if (again) {
    setTimeout(() => {
      if (!eng.disposed) void loadStars(eng);
    }, STARS_RETRY_MS);
    return;
  }
  applyMode(eng);
  eng.publish();
}

/** Every drawn system's star; a tile that arrives later brings its own (addTile). */
function markStars(eng: GalaxyEngine): void {
  const o = eng.overview;
  if (o) {
    setStars(eng, o.geometry, o.geometry.getAttribute("position").count, overviewOrdinal(eng));
    drawApart(eng);
  }
  for (const t of eng.tiles.values()) setStars(eng, t.points.geometry, t.count, (i) => t.ordinals[i]!);
}

/**
 * The stars of `count` points (`ordinalOf` gives point i's bio-index ordinal). Nothing before the classes are here: a
 * geometry without the attribute reads 0, "not recorded".
 */
export function setStars(
  eng: GalaxyEngine,
  geo: THREE.BufferGeometry,
  count: number,
  ordinalOf: (i: number) => number,
): void {
  const classes = eng.starClasses;
  if (!classes) return;
  const own = new Uint8Array(count);
  for (let i = 0; i < count; i++) own[i] = classes[ordinalOf(i)] ?? 0;
  geo.setAttribute("aStar", new THREE.BufferAttribute(own, 1));
}
