/**
 * The owner's two research trackers (owner 2026-12-05, docs/plan-1.4.5.md §4l; his exe only, server/ownerTools.ts):
 *
 * - Body counts, predicted against reality: every procedural system in his journals with a discovery scan, its count
 *   as each predictor step expects it (the dice; planets or none by the main star; the boxel's metallicity; the boxel's
 *   other systems he scanned whole, never itself, as the Boxels table shows), against the honk.
 * - Materials by metallicity: every planet he scanned in a procedural system, by its boxel's metallicity level and its
 *   class: composition (ice / rock / metal), gas giant helium and the landables' surface materials.
 *
 * Both are worked out from the journals on request, so they always cover all of them; the CSVs (every row) go to
 * `owner-reports/` beside his settings, for the research scripts.
 */
import { mkdirSync } from "node:fs";
import path from "node:path";
import type { GameStateStore } from "./gameState.js";
import { parseBoxel } from "../shared/boxel.js";
import { boxelFrame } from "../shared/stellarPlacement.js";
import { systemMetalOf, withMetal, withMetalMix, type BoxelMetal } from "../shared/metallicity.js";
import { expectedBodies, planetMixOf, planetOddsOf, sharpenByBoxel, type KnownBodies, type PlanetOdds } from "../shared/planetOdds.js";
import { gasSharePercent } from "../shared/atmosphereGasShare.js";
import type { ExplorationScanRecord, PlanetScan } from "../shared/types.js";
import {
  BODY_PREDICTORS,
  bodyTrackGroup,
  missBands,
  r2,
  toCsv,
  type BodyTrackReport,
  type BodyTrackRow,
  type MaterialsCell,
  type MaterialsReport,
} from "../shared/ownerTrackers.js";
import { fileMetalOf, gasGiantMetalOf, HELIUM_METAL_CODES, loadMetalTable, scansMetalFactor } from "./boxelMetal.js";
import { systemHeliumOf } from "./boxelHelium.js";
import { boxelArrivalScans } from "./boxelStars.js";
import { arrivalStarScan } from "./snapshotSystemInfo.js";
import { bodiesSeen, realScan } from "./procgenChecks.js";
import { isDeveloperPopulatedSystem } from "./developerPopulatedSystems.js";
import { resolveUserSettingsJsonPath } from "./paths.js";
import { writeFileAtomic } from "./atomicWrite.js";

/** His procedural systems, by boxel prefix: [address, name] in the boxel the address places them in. */
interface BoxelGroup {
  prefix: string;
  code: string;
  base: bigint;
  mates: [number, string][];
}

function boxelGroups(store: GameStateStore): BoxelGroup[] {
  const out = new Map<string, BoxelGroup>();
  for (const [addr, name] of store.visitedSystems.entries()) {
    const b = parseBoxel(name);
    if (!b || b.index == null || !Number.isSafeInteger(addr) || isDeveloperPopulatedSystem(addr)) continue;
    const frame = boxelFrame(addr);
    if (!frame || frame.code !== b.massCode) continue;
    let g = out.get(b.prefix);
    if (!g) out.set(b.prefix, (g = { prefix: b.prefix, code: frame.code, base: frame.base, mates: [] }));
    g.mates.push([addr, name]);
  }
  return [...out.values()];
}

/** Time spent reading boxels' metallicity in the last report (ms), for the panel's footer. */
let metalMs = 0;

/** The boxel's metallicity as the System card reads it: his own scans there first, else the file's. */
function groupMetal(store: GameStateStore, root: string, g: BoxelGroup): BoxelMetal | null {
  const t0 = performance.now();
  try {
    return groupMetalNow(store, root, g);
  } finally {
    metalMs += performance.now() - t0;
  }
}

/**
 * His own reading of a boxel, kept while he has visited the same number of its systems: reading it predicts the
 * boxel's positions (the witness rule needs them), about 1.5 ms a boxel, so the first report takes seconds and the next
 * ones do not.
 */
const ownMemo = new Map<string, { visits: number; metal: BoxelMetal | null }>();

function ownReading(store: GameStateStore, g: BoxelGroup): BoxelMetal | null {
  const had = ownMemo.get(g.prefix);
  if (had && had.visits === g.mates.length) return had.metal;
  let metal: BoxelMetal | null = null;
  if (HELIUM_METAL_CODES.includes(g.code)) {
    const he: number[] = [];
    for (const [a] of g.mates) {
      const h = systemHeliumOf([...store.liveScansInSystem(a), ...store.soldScansInSystem(a)]);
      if (h != null) he.push(h);
    }
    metal = gasGiantMetalOf(he);
  } else {
    const scans = boxelArrivalScans(g.prefix, g.mates, (a) => arrivalStarScan(store, a));
    if (scans.size) {
      const top = Math.max(0, ...g.mates.map(([, n]) => parseBoxel(n)?.index ?? 0), ...scans.keys());
      const f = scansMetalFactor(g.prefix, top, null, scans);
      if (f?.factor != null && f.witnesses > 0) metal = { factor: f.factor, witnesses: f.witnesses, from: "scan" };
    }
  }
  ownMemo.set(g.prefix, { visits: g.mates.length, metal });
  return metal;
}

function groupMetalNow(store: GameStateStore, root: string, g: BoxelGroup): BoxelMetal | null {
  const own = ownReading(store, g);
  if (own) return own;
  const mc = "abcdefgh".indexOf(g.code);
  return fileMetalOf(loadMetalTable(root, HELIUM_METAL_CODES.includes(g.code) ? "boxel-metal-he.bin" : "boxel-metal.bin"), mc, Number(g.base));
}

/**
 * Read every boxel of his not read yet, a slice at a time (15 ms, then the event loop is free), so the first report does
 * not hold the app for seconds; the reports after it find every reading in the memo.
 */
export async function warmOwnerReadings(store: GameStateStore, sliceMs = 15): Promise<void> {
  let started = performance.now();
  for (const g of boxelGroups(store)) {
    const had = ownMemo.get(g.prefix);
    if (had && had.visits === g.mates.length) continue;
    ownReading(store, g);
    if (performance.now() - started > sliceMs) {
      await new Promise<void>((r) => setImmediate(r));
      started = performance.now();
    }
  }
}

/** Tests: forget his boxels' readings. */
export function resetOwnerTrackers(): void {
  ownMemo.clear();
}

const levelOf = (code: string, m: BoxelMetal | null): string => (m ? (systemMetalOf(code, m)?.metal.level ?? "unbanded") : "no data");

function recordsOf(store: GameStateStore, addr: number): ExplorationScanRecord[] {
  const live = store.liveScansInSystem(addr);
  const ids = new Set(live.map((r) => r.bodyId));
  return [...live, ...store.soldScansInSystem(addr).filter((r) => !ids.has(r.bodyId))].filter(
    (r) => !r.isSynthetic && !r.isBarycentreJournal && !r.edsmHydrated,
  );
}

const r1 = (x: number) => Math.round(x * 10) / 10;

/**
 * Every row of the body count tracker (all his systems with a discovery scan). `honks`: the journals' own (ownerHonks.ts),
 * for systems whose data he sold (the store forgets their honk then).
 */
export function bodyTrackRows(store: GameStateStore, root: string, honks?: ReadonlyMap<number, number>): BodyTrackRow[] {
  const rows: BodyTrackRow[] = [];
  for (const g of boxelGroups(store)) {
    const metal = groupMetal(store, root, g);
    const level = levelOf(g.code, metal);
    const seen = g.mates.map(([addr, name]) => {
      const s = bodiesSeen(store, addr);
      return { addr, name, s: { ...s, honk: s.honk ?? honks?.get(addr) ?? null }, odds: planetOddsOf(g.code, BigInt(addr)) };
    });
    // The boxel's systems he scanned whole: what sharpens the others (never a system itself).
    const known: (KnownBodies & { addr: number })[] = [];
    for (const x of seen) {
      if (!x.odds || x.s.honk == null || x.s.honk <= 0 || x.s.scanned < x.s.honk) continue;
      known.push({ addr: x.addr, odds: x.odds, bodies: x.s.honk, hasGasGiant: Object.keys(x.s.planets).some((c) => /gas giant/i.test(c)) });
    }
    for (const x of seen) {
      const honk = x.s.honk;
      if (honk == null || honk <= 0 || !x.odds) continue;
      const star = realScan(store, x.addr)?.starType ?? store.systemStarClass.get(x.addr) ?? null;
      const mix = planetMixOf(g.code, star);
      const moved: PlanetOdds = metal ? withMetal(x.odds, g.code, metal) : x.odds;
      const mixM = mix && metal ? withMetalMix(mix, g.code, metal) : mix;
      const metalOdds: PlanetOdds = { ...moved, ...(mixM ? { mix: mixM } : {}) };
      const shown = sharpenByBoxel(metalOdds, known.filter((k) => k.addr !== x.addr));
      const whole = x.s.scanned >= honk;
      const planets = whole ? Object.values(x.s.planets).reduce((a, n) => a + n, 0) : null;
      const md = metal ? systemMetalOf(g.code, metal) : null;
      rows.push({
        system: x.name,
        id64: String(x.addr),
        boxel: g.prefix.replace(/-$/, ""),
        code: g.code,
        visitedAt: store.systemVisitedAt.get(x.addr) ?? null,
        real: honk,
        scanned: x.s.scanned,
        whole,
        planets,
        gasGiant: whole ? Object.keys(x.s.planets).some((c) => /gas giant/i.test(c)) : null,
        star,
        metal: metal ? { factor: Math.round(metal.factor * 10000) / 10000, from: metal.from, level: md?.metal.level ?? level } : null,
        pred: {
          dice: r1(x.odds.bodies),
          star: r1(expectedBodies({ bodies: x.odds.bodies, mix: mix ?? undefined })),
          metal: r1(expectedBodies(metalOdds)),
          shown: r1(expectedBodies(shown)),
        },
        planetShare: mixM ? mixM.planetShare : null,
      });
    }
  }
  return rows;
}

const groupBy = <T>(xs: readonly T[], key: (x: T) => string): Map<string, T[]> => {
  const m = new Map<string, T[]>();
  for (const x of xs) {
    const k = key(x);
    const l = m.get(k);
    if (l) l.push(x);
    else m.set(k, [x]);
  }
  return m;
};

const LEVEL_ORDER = ["poor", "low", "average", "high", "rich", "unbanded", "no data"];
const levelRank = (k: string) => (LEVEL_ORDER.includes(k) ? LEVEL_ORDER.indexOf(k) : 99);

export function bodyTrackReport(
  store: GameStateStore,
  root: string,
  honks?: ReadonlyMap<number, number>,
  clock: () => number = () => performance.now(),
): BodyTrackReport {
  const t0 = clock();
  metalMs = 0;
  const rows = bodyTrackRows(store, root, honks);
  const byCode = [...groupBy(rows, (r) => r.code)].sort(([a], [b]) => a.localeCompare(b)).map(([k, v]) => bodyTrackGroup(k, v));
  const byLevel = [...groupBy(rows, (r) => r.metal?.level ?? "no data")]
    .sort(([a], [b]) => levelRank(a) - levelRank(b))
    .map(([k, v]) => bodyTrackGroup(k, v));
  const recent = [...rows].sort((a, b) => (b.visitedAt ?? "").localeCompare(a.visitedAt ?? "")).slice(0, 200);
  return { ok: true, systems: rows.length, all: bodyTrackGroup("all", rows), byCode, byLevel, missBands: missBands(rows), recent, ms: Math.round(clock() - t0), metalMs: Math.round(metalMs) };
}

export function bodyTrackCsv(rows: readonly BodyTrackRow[]): string {
  return toCsv(
    ["system", "id64", "boxel", "code", "visitedAt", "real", "scanned", "whole", "planets", "gasGiant", "star", "metalFactor", "metalFrom", "metalLevel", ...BODY_PREDICTORS.map((p) => `pred_${p}`), "planetShare"],
    rows.map((r) => [
      r.system,
      r.id64,
      r.boxel,
      r.code,
      r.visitedAt,
      r.real,
      r.scanned,
      r.whole,
      r.planets,
      r.gasGiant,
      r.star,
      r.metal?.factor,
      r.metal?.from,
      r.metal?.level,
      ...BODY_PREDICTORS.map((p) => r.pred[p]),
      r.planetShare,
    ]),
  );
}

/** One planet he scanned, for the materials tracker. */
export interface MaterialsBody {
  system: string;
  id64: string;
  boxel: string;
  code: string;
  metalFactor: number | null;
  metalFrom: string | null;
  level: string;
  body: string;
  cls: string;
  massEM: number | null;
  radiusKm: number | null;
  tempK: number | null;
  distLs: number | null;
  landable: boolean;
  atmosphere: string | null;
  volcanism: string | null;
  ice: number | null;
  rock: number | null;
  metal: number | null;
  helium: number | null;
  materials: Record<string, number>;
}

function materialsOf(raw: unknown): Record<string, number> {
  const out: Record<string, number> = {};
  if (!Array.isArray(raw)) return out;
  for (const m of raw as { Name?: unknown; name?: unknown; Percent?: unknown; percent?: unknown }[]) {
    const name = String(m?.Name ?? m?.name ?? "").trim().toLowerCase();
    const pct = m?.Percent ?? m?.percent;
    if (name && typeof pct === "number" && Number.isFinite(pct)) out[name] = r2(pct);
  }
  return out;
}

const frac = (c: ExplorationScanRecord["composition"], k: string): number | null => {
  const v = c?.[k];
  return typeof v === "number" && Number.isFinite(v) ? Math.round(v * 10000) / 10000 : null;
};

export function materialsBodies(store: GameStateStore, root: string): MaterialsBody[] {
  const out: MaterialsBody[] = [];
  for (const g of boxelGroups(store)) {
    const metal = groupMetal(store, root, g);
    const level = levelOf(g.code, metal);
    for (const [addr, name] of g.mates) {
      for (const r of recordsOf(store, addr)) {
        const cls = r.planetClass?.trim();
        if (!cls) continue;
        const gg = /gas giant/i.test(cls);
        out.push({
          system: name,
          id64: String(addr),
          boxel: g.prefix.replace(/-$/, ""),
          code: g.code,
          metalFactor: metal ? Math.round(metal.factor * 10000) / 10000 : null,
          metalFrom: metal?.from ?? null,
          level,
          body: r.bodyName,
          cls,
          massEM: r.massEM ?? null,
          radiusKm: r.radius != null ? Math.round(r.radius / 100) / 10 : null,
          tempK: r.surfaceTemperature != null ? Math.round(r.surfaceTemperature) : null,
          distLs: r.distanceFromArrivalLs != null ? Math.round(r.distanceFromArrivalLs) : null,
          landable: !!r.landable,
          atmosphere: r.atmosphere?.trim() || null,
          volcanism: r.volcanism?.trim() || null,
          ice: frac(r.composition, "Ice"),
          rock: frac(r.composition, "Rock"),
          metal: frac(r.composition, "Metal"),
          helium: gg ? gasSharePercent(r as unknown as PlanetScan, "Helium") : null,
          materials: materialsOf(r.materials),
        });
      }
    }
  }
  return out;
}

const mean = (xs: readonly (number | null)[]): number | null => {
  const v = xs.filter((x): x is number => x != null);
  return v.length ? Math.round((v.reduce((a, b) => a + b, 0) / v.length) * 1000) / 1000 : null;
};

export function materialsReport(store: GameStateStore, root: string, clock: () => number = () => performance.now()): MaterialsReport {
  const t0 = clock();
  metalMs = 0;
  const bodies = materialsBodies(store, root);
  const levels = [...groupBy(bodies, (b) => b.level)]
    .sort(([a], [b]) => levelRank(a) - levelRank(b))
    .map(([level, bs]) => {
      const cells: MaterialsCell[] = [...groupBy(bs, (b) => b.cls)]
        .map(([cls, cb]) => {
          const mats = new Map<string, { sum: number; n: number }>();
          for (const b of cb)
            for (const [k, v] of Object.entries(b.materials)) {
              const m = mats.get(k) ?? { sum: 0, n: 0 };
              m.sum += v;
              m.n++;
              mats.set(k, m);
            }
          return {
            cls,
            n: cb.length,
            share: r2(cb.length / bs.length),
            ice: mean(cb.map((b) => b.ice)),
            rock: mean(cb.map((b) => b.rock)),
            metal: mean(cb.map((b) => b.metal)),
            helium: mean(cb.map((b) => b.helium)),
            materials: [...mats]
              .map(([name, m]) => ({ name, pct: r2(m.sum / m.n), n: m.n }))
              .sort((a, b) => b.n - a.n || b.pct - a.pct)
              .slice(0, 12),
          };
        })
        .sort((a, b) => b.n - a.n);
      return { level, systems: new Set(bs.map((b) => b.id64)).size, bodies: bs.length, cells };
    });
  return { ok: true, systems: new Set(bodies.map((b) => b.id64)).size, bodies: bodies.length, levels, ms: Math.round(clock() - t0), metalMs: Math.round(metalMs) };
}

export function materialsCsv(bodies: readonly MaterialsBody[]): string {
  const cols: (keyof MaterialsBody)[] = ["system", "id64", "boxel", "code", "metalFactor", "metalFrom", "level", "body", "cls", "massEM", "radiusKm", "tempK", "distLs", "landable", "atmosphere", "volcanism", "ice", "rock", "metal", "helium"];
  return toCsv(
    [...cols, "materials"],
    bodies.map((b) => [
      ...cols.map((c) => b[c] as unknown),
      Object.entries(b.materials)
        .map(([k, v]) => `${k}:${v}`)
        .join(" "),
    ]),
  );
}

/** Both CSVs into `owner-reports/` beside his settings; the paths written. */
export function writeOwnerCsvs(store: GameStateStore, root: string, honks?: ReadonlyMap<number, number>, now = new Date()): { bodies: string; materials: string } {
  const dir = path.join(path.dirname(resolveUserSettingsJsonPath()), "owner-reports");
  mkdirSync(dir, { recursive: true });
  const stamp = now.toISOString().slice(0, 16).replace(/[-:T]/g, "");
  const bodies = path.join(dir, `body-counts-${stamp}.csv`);
  const materials = path.join(dir, `materials-${stamp}.csv`);
  writeFileAtomic(bodies, bodyTrackCsv(bodyTrackRows(store, root, honks)), "utf8");
  writeFileAtomic(materials, materialsCsv(materialsBodies(store, root)), "utf8");
  return { bodies, materials };
}
