/*
  The galaxy map's value floor and Filter drawer marks, on the overview and every loaded tile (1.4.4 class refactor:
  moved out of GalaxyEngine.ts, which keeps the state and setMinValue / setFilter as one-line methods).
*/
import * as THREE from "three";
import { overviewOrdinal } from "./engineReach";
import { overviewVertex, pointFragment } from "./shaders";
import type { GalaxyEngine } from "./GalaxyEngine";

/** Up to this many that pass are drawn apart from the overview's sample; more are a crowd, and the sample shows it. */
const APART_MOST = 400_000;

/**
 * What passes the filter or the value floor, drawn one by one. Of a cell far away the overview draws a sample
 * (engineReach.ts), and of a handful of systems someone looks for the sample would leave most out.
 */
export function drawApart(eng: GalaxyEngine): void {
  const o = eng.overview;
  const v = eng.overviewValues;
  const m = eng.overviewMatch;
  const u = eng.overviewMaterial?.uniforms;
  if (!o || !v || !m || !u) return;
  if (eng.apart) {
    eng.points.remove(eng.apart);
    // The attributes are the overview's own: only the list goes.
    for (const name of Object.keys(eng.apart.geometry.attributes)) eng.apart.geometry.deleteAttribute(name);
    eng.apart.geometry.dispose();
    (eng.apart.material as THREE.Material).dispose();
    eng.apart = null;
  }
  const floor = eng.pointUniforms.uMinValue.value;
  const filter = eng.pointUniforms.uFilter.value;
  const passes = (i: number) => v[i]! >= floor && (!filter || m[i] === 1);
  let n = 0;
  if (floor || filter) for (let i = 0; i < v.length; i++) if (passes(i)) n++;
  const apart = (floor > 0 || filter > 0) && n <= APART_MOST;
  u.uApart!.value = apart ? 1 : 0;
  // Nothing of the rest is drawn with a floor alone, nor with a filter that hides it.
  o.visible = !apart || filter === 1;
  if (!apart || !n) return;
  const list = new Uint32Array(n);
  for (let i = 0, k = 0; k < n; i++) if (passes(i)) list[k++] = i;
  const geo = new THREE.BufferGeometry();
  for (const [name, a] of Object.entries(o.geometry.attributes)) geo.setAttribute(name, a);
  geo.setIndex(new THREE.BufferAttribute(list, 1));
  const mat = new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3,
    vertexShader: overviewVertex,
    fragmentShader: pointFragment,
    uniforms: { ...u, uSample: { value: 0 } },
    blending: THREE.AdditiveBlending,
    depthTest: false,
    depthWrite: false,
    transparent: true,
  });
  eng.apart = new THREE.Points(geo, mat);
  eng.apart.frustumCulled = false;
  eng.points.add(eng.apart);
}

/** GalaxyEngine.setMinValue: the value floor on the GPU, and how many systems clear it. */
export function setMinValue(eng: GalaxyEngine, units: number): number {
  const u = Math.max(0, Math.floor(units));
  eng.pointUniforms.uMinValue.value = u;
  eng.groupsKey = "";
  eng.settleAt = performance.now();
  eng.invalidate();
  const v = eng.overviewValues;
  if (!v) return 0;
  let n = 0;
  for (let i = 0; i < v.length; i++) if (v[i]! >= u) n++;
  eng.floorBoost = u > 0 ? Math.min(25, Math.sqrt(v.length / Math.max(1, n))) : 1;
  eng.pointUniforms.uMinSize.value = u > 0 ? 3.5 : 1.5;
  drawApart(eng);
  eng.invalidate();
  return n * eng.stats.stride;
}

/** Mark each point from the filter's bits (`ordinalOf` gives point i's bio-index ordinal). */
export function fillMatch(eng: GalaxyEngine, out: Uint8Array, ordinalOf: (i: number) => number): void {
  const bits = eng.filterBits;
  if (!bits) {
    out.fill(0);
    return;
  }
  for (let i = 0; i < out.length; i++) {
    const o = ordinalOf(i);
    out[i] = (bits[o >> 3]! >> (o & 7)) & 1;
  }
}

/** GalaxyEngine.setFilter: the Filter drawer's bits on the overview and every loaded tile. */
export function setFilter(eng: GalaxyEngine, bits: Uint8Array | null, hide: boolean, matched: number): void {
  eng.filterBits = bits;
  eng.filterMatched = matched;
  eng.pointUniforms.uFilter.value = bits ? (hide ? 2 : 1) : 0;
  const total = Math.max(1, (eng.overviewMatch?.length ?? 1) * eng.stats.stride);
  eng.pointUniforms.uMatchBoost.value = bits
    ? Math.min(12, Math.max(1.5, Math.sqrt(total / Math.max(1, matched))))
    : 1;
  const ov = eng.overview?.geometry.getAttribute("aMatch") as THREE.BufferAttribute | undefined;
  if (eng.overviewMatch && ov) {
    fillMatch(eng, eng.overviewMatch, overviewOrdinal(eng));
    ov.needsUpdate = true;
  }
  drawApart(eng);
  for (const t of eng.tiles.values()) {
    fillMatch(eng, t.match, (i) => t.ordinals[i]!);
    (t.points.geometry.getAttribute("aMatch") as THREE.BufferAttribute).needsUpdate = true;
  }
  eng.groupsKey = "";
  eng.settleAt = performance.now();
  eng.invalidate();
}

/** The filter once more, when the overview arrives after its answer: the brightness counts the overview's points. */
export function refreshFilter(eng: GalaxyEngine): void {
  if (eng.filterBits) setFilter(eng, eng.filterBits, eng.pointUniforms.uFilter.value === 2, eng.filterMatched);
}
