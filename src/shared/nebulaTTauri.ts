/**
 * A mass code b or c arrival star's chance of being a T Tauri star by its place next to the nebulae (plan-1.4.5 §5a
 * test 1; owner 2026-12-05: "Nebula T Tauri table - do it"): shared/nebulaTTauriTable.ts by its age path, its distance
 * from Sol and its distance to the nearest nebula (real, or procgen when that one is nearer). Null where the table has
 * no row; the caller keeps the Sol-only table then (stellarClass.ts YOUNG_T_TAURI).
 */
import type { AgePathName } from "./bioByAgePath.js";
import type { MassCode } from "./boxelAdvice.js";
import type { SpatialPoint } from "./spatialGates.js";
import { NEBULA_TTS, NEBULA_TTS_NEB, NEBULA_TTS_SOL } from "./nebulaTTauriTable.js";

const bandOf = (v: number, edges: readonly number[]) => edges.findIndex((e) => v < e);

/** The nearest real and procgen nebula, light years (Infinity where there is none of a kind). */
export interface NebulaDistances {
  real: number;
  proc: number;
}

/** The distances from `at` to the nearest real and procgen nebula of the catalogue (`t: "procgen"` for these). */
export function nebulaDistances(nebulae: readonly SpatialPoint[], at: readonly [number, number, number]): NebulaDistances {
  let real = Infinity;
  let proc = Infinity;
  for (const p of nebulae) {
    const d = (p.x - at[0]) ** 2 + (p.y - at[1]) ** 2 + (p.z - at[2]) ** 2;
    if ((p as { t?: string }).t === "procgen") {
      if (d < proc) proc = d;
    } else if (d < real) real = d;
  }
  return { real: Math.sqrt(real), proc: Math.sqrt(proc) };
}

/** The T Tauri share for a b or c system on age path `path`, `fromSolLy` from Sol, `near` the nebulae; else null. */
export function nebulaTTauriShare(code: MassCode, path: AgePathName, fromSolLy: number, near: NebulaDistances): number | null {
  if (code !== "b" && code !== "c") return null;
  const t = NEBULA_TTS[code];
  const sol = bandOf(fromSolLy, NEBULA_TTS_SOL);
  const procNearer = near.proc < near.real ? 1 : 0;
  const nb = bandOf(Math.min(near.real, near.proc), NEBULA_TTS_NEB);
  return t.full[`${path}|${sol}|${nb}|${procNearer}`] ?? t.bySol[`${path}|${sol}`] ?? null;
}
