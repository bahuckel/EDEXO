/*
  The galaxy map's value floor and Filter drawer marks, on the overview and every loaded tile (1.4.4 class refactor:
  moved out of GalaxyEngine.ts, which keeps the state and setMinValue / setFilter as one-line methods).
*/
import type * as THREE from "three";
import type { GalaxyEngine } from "./GalaxyEngine";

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
    const stride = eng.stats.stride;
    fillMatch(eng, eng.overviewMatch, (k) => k * stride);
    ov.needsUpdate = true;
  }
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
