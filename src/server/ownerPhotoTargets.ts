/**
 * Gas giants worth a System map photo, for the owner's Research panel (owner 2026-12-05: "build the photo list, only my
 * exe"; shared/ownerPhotoTargets.ts has the open windows). Every gas giant he scanned in the boxel he is in, those whose
 * class and temperature fall in an open window, here first. The journal's Screenshot event names the system, not the
 * body shot (its Body is where the ship is), so each row says how many shots he took in that system; the journals are
 * read once a file (cached by name, size and time) for those.
 */
import { readdir, readFile, stat } from "node:fs/promises";
import path from "node:path";
import type { GameStateStore } from "./gameState.js";
import { boxelIndexOf, parseBoxel } from "../shared/boxel.js";
import { gasSharePercent } from "../shared/atmosphereGasShare.js";
import type { PlanetScan } from "../shared/types.js";
import { LOW_HELIUM_PCT, photoWindowOf, repeatShotOf, type PhotoTargetRow, type PhotoTargetsReport } from "../shared/ownerPhotoTargets.js";
import { systemHeliumOf } from "./boxelHelium.js";

const perFile = new Map<string, { size: number; mtimeMs: number; systems: string[] }>();
/** The main screen asks every 20 s: the whole count is kept 30 s (each file is cached anyway). */
let lastCount: { dir: string; at: number; map: Map<string, number> } | null = null;

/** The systems named by a journal's Screenshot lines, one entry a shot. */
export function screenshotSystems(text: string): string[] {
  const out: string[] = [];
  let at = text.indexOf('"event":"Screenshot"');
  while (at >= 0) {
    const start = text.lastIndexOf("\n", at) + 1;
    let end = text.indexOf("\n", at);
    if (end < 0) end = text.length;
    try {
      const e = JSON.parse(text.slice(start, end)) as { System?: unknown };
      if (typeof e.System === "string" && e.System.trim()) out.push(e.System.trim());
    } catch {
      /* a cut line */
    }
    at = text.indexOf('"event":"Screenshot"', end);
  }
  return out;
}

/** System name (lower case) → screenshots he took there, from every journal. */
export async function journalScreenshots(dir: string, now = Date.now()): Promise<Map<string, number>> {
  if (lastCount && lastCount.dir === dir && now - lastCount.at < 30_000) return lastCount.map;
  const out = new Map<string, number>();
  let names: string[];
  try {
    names = (await readdir(dir)).filter((n) => /^Journal\..*\.log$/i.test(n));
  } catch {
    return out;
  }
  for (const name of names) {
    const file = path.join(dir, name);
    try {
      const st = await stat(file);
      let got = perFile.get(file);
      if (!got || got.size !== st.size || got.mtimeMs !== st.mtimeMs) {
        got = { size: st.size, mtimeMs: st.mtimeMs, systems: screenshotSystems(await readFile(file, "utf8")) };
        perFile.set(file, got);
      }
      for (const s of got.systems) out.set(s.toLowerCase(), (out.get(s.toLowerCase()) ?? 0) + 1);
    } catch {
      /* the next report reads it */
    }
  }
  lastCount = { dir, at: now, map: out };
  return out;
}

const isGiant = (cls: string) => /giant/i.test(cls);

/** The list for the system he is in now (its boxel's systems he visited; a named system alone). */
/**
 * The system's brightest star as `${StarType}${Subclass}` (radius² x T⁴), the star the map tint and the class III switch
 * follow (plan-1.4.6 §24, §76); null when no star is scanned.
 */
export function brightestStarClass(recs: Iterable<{ starType?: string | null; subclass?: number | null; radius?: number | null; surfaceTemperature?: number | null }>): string | null {
  let best: { lum: number; cls: string } | null = null;
  for (const r of recs) {
    if (!r.starType?.trim() || !r.radius || !r.surfaceTemperature) continue;
    const lum = r.radius ** 2 * r.surfaceTemperature ** 4;
    if (!best || lum > best.lum) best = { lum, cls: `${r.starType.trim()}${r.subclass ?? ""}` };
  }
  return best?.cls ?? null;
}

export function photoTargets(store: GameStateStore, shots: ReadonlyMap<string, number>, nudgeTest = false): PhotoTargetsReport {
  const hereAddr = store.currentSystemAddress;
  const hereName = (hereAddr != null ? store.visitedSystems.get(hereAddr) : null) ?? store.currentSystem ?? null;
  const empty: PhotoTargetsReport = {
    ok: true,
    boxel: null,
    system: hereName,
    boxelHelium: null,
    lowHelium: false,
    gasGiants: 0,
    nudgeTest,
    classII: 0,
    rows: [],
  };
  if (!hereName) return empty;
  const b = parseBoxel(hereName);
  const prefix = b && b.index != null ? b.prefix : null;
  const mates: [number, string][] = [];
  if (prefix) {
    for (const [a, n] of store.visitedSystems) if (boxelIndexOf(n, prefix) != null) mates.push([a, n]);
  } else if (hereAddr != null) mates.push([hereAddr, hereName]);
  const rows: PhotoTargetRow[] = [];
  const helium: number[] = [];
  let gasGiants = 0;
  let classII = 0;
  for (const [addr, name] of mates) {
    const live = store.liveScansInSystem(addr);
    const ids = new Set(live.map((r) => r.bodyId));
    const all = [...live, ...store.soldScansInSystem(addr).filter((r) => !ids.has(r.bodyId))];
    const star = brightestStarClass(all);
    const recs = all.filter(
      (r) => !r.isSynthetic && !r.isBarycentreJournal && !r.edsmHydrated && !!r.planetClass && isGiant(r.planetClass),
    );
    const he = systemHeliumOf(recs);
    if (he != null) helium.push(he);
    for (const r of recs) {
      gasGiants++;
      if (/^sudarsky class ii gas giant$/i.test(r.planetClass!.trim())) classII++;
      // Ringed discs are not measured (no 64 samples, no grid): not on the list (owner 2026-12-08, plan-1.4.6 §75).
      if ((r.rings?.length ?? 0) > 0) continue;
      const t = r.surfaceTemperature != null ? Math.round(r.surfaceTemperature) : null;
      const w = repeatShotOf(r.bodyName) ?? photoWindowOf(r.planetClass, r.surfaceTemperature, nudgeTest, star);
      if (!w) continue;
      const hp = gasSharePercent(r as unknown as PlanetScan, "Helium");
      rows.push({
        system: name,
        body: r.bodyName,
        cls: r.planetClass!.trim(),
        tempK: t,
        heliumPct: hp != null ? Math.round(hp * 100) / 100 : null,
        distLs: r.distanceFromArrivalLs != null ? Math.round(r.distanceFromArrivalLs) : null,
        priority: w.priority,
        why: w.why,
        here: addr === hereAddr,
        shots: shots.get(name.toLowerCase()) ?? 0,
      });
    }
  }
  rows.sort((x, y) => Number(y.here) - Number(x.here) || x.priority - y.priority || (x.distLs ?? 1e12) - (y.distLs ?? 1e12));
  const boxelHelium = helium.length ? Math.round((helium.reduce((a, c) => a + c, 0) / helium.length) * 100) / 100 : null;
  return {
    ok: true,
    boxel: prefix ? prefix.replace(/-$/, "") : null,
    system: hereName,
    boxelHelium,
    lowHelium: boxelHelium != null && boxelHelium < LOW_HELIUM_PCT,
    gasGiants,
    nudgeTest,
    classII,
    rows,
  };
}
