/**
 * The expedition planner's service (plan 2.4, 2026-10-11): the shipped tables (`expedition.ts`) wired to the
 * galaxy index, the price list, the region map, the position catalogue and the ship, for `/api/expedition/*`.
 *
 * The server runs in Electron's main process, so the one long pass — the galaxy index's 1.7 M systems, to
 * count the recorded ones inside the field's boxels — runs in slices (`sliced.ts`), as the map's passes do.
 * Which of them have a known system, and how many, EDEXO-API is asked first (`knownBoxels.ts`).
 * A field is cached per position rounded to 10 ly, radius, species and codes, for ten minutes; the plan and
 * a boxel's candidates are cheap and not cached.
 */
import { starHeightFactor } from "../shared/starHeightMix.js";
import { starTargetKeys } from "../shared/starGroups.js";
import { predictedShareOf, predictedStarLabel } from "../shared/predictedStarWords.js";
import { boxelTouchesBubble } from "../shared/bubble.js";
import { jumpsToReach } from "../shared/jumpRange.js";
import type { PredictedStarDTO } from "../shared/boxel.js";
import { runSliced } from "./sliced.js";
import { regionForCoords } from "../shared/regionMap.js";
import { gateForSpeciesId, type SpatialCatalogue, type SpatialGate, type SpatialPoint } from "../shared/spatialGates.js";
import { nebulaNumbersIn } from "./nebulaNumbers.js";
import { unnamedNumbersIn } from "./boxelPositions.js";
import { hFileKnown, hPredictedCount, serialBoxelSize } from "./huntStarPredictor.js";
import { boxelCubeLy, MASS_CODE_LETTERS, type MassCode } from "../shared/boxelAdvice.js";
import { twoOptOrder } from "./tourOrder.js";
import {
  boxelsAlong,
  expectedMatches,
  featureCellFor,
  galaxyCodesFor,
  loadFeatureTable,
  targetKeyOf,
  type ExpeditionTarget,
} from "./expeditionTargets.js";
import { knownSystemsOf } from "./expeditionKnown.js";
import { heliumField } from "./expeditionHelium.js";
import { boxelProofs } from "./boxelProof.js";
import { knownBoxels, knownNeed, WHOLE_GALAXY, type KnownNeed, type KnownState } from "./knownBoxels.js";
import { boxelsNamed, codesNamed, sectorCellOf, type SearchArea } from "./expeditionNames.js";
import {
  clearGenusValues,
  DEFAULT_JUMP_RANGE_LY,
  dtoOf,
  GALAXY_REACH_LY,
  genusValueTable,
  leftOutBy,
  provenFilter,
  provenWords,
  recordedInBoxels,
  recordedNear,
  shareInGenus,
  type ExpeditionDeps,
} from "./expeditionRows.js";
import type { BoxelNameFilter } from "../shared/boxelNameFilter.js";
import { SECTOR_ORIGIN, SECTOR_SIZE_LY } from "../shared/sectorName.js";
import type {
  CandidateStarDTO,
  ExpeditionBoxelDTO,
  ExpeditionCandidatesDTO,
  ExpeditionFieldDTO,
  ExpeditionPlanDTO,
  ExpeditionRuleDTO,
} from "../shared/dto/expedition.js";
import {
  boxelEV,
  boxelEVForSpecies,
  boxelFromKey,
  boxelKey,
  boxelsInGalaxy,
  boxelsWithin,
  candidateParts,
  EXPEDITION_CODES,
  GALAXY_CODES,
  loadEvTable,
  loadSectorNames,
  gridIdOf,
  RecordedCounter,
  systemPrefixOf,
  type ExpeditionBoxel,
} from "./expedition.js";
import { barrenIn, barrenNumbersIn, loadBarrenTable } from "./boxelBarren.js";
import { boxelFinished, huntLookupFor, huntLookupRevision, knownTargetsIn, lookupSystems, systemStateOf } from "./galaxyHuntLookups.js";

export { DEFAULT_JUMP_RANGE_LY, type ExpeditionDeps } from "./expeditionRows.js";

type Xyz = { x: number; y: number; z: number };

export const MAX_RADIUS_LY = 3000;
export const DEFAULT_RADIUS_LY = 1000;
export const MAX_FIELD_BOXELS = 500;
/** A route's corridor: boxels within this of the line from A to B. */
export const DEFAULT_ROUTE_WIDTH_LY = 250;
export const MAX_ROUTE_WIDTH_LY = 1000;
const CACHE_MS = 10 * 60_000;
/** Boxels scored between two yields of a sliced pass (a whole-galaxy hunt scores 105k). */
const BOXELS_PER_STEP = 2048;

/**
 * The catalogue cut down to the points that can decide a gate inside the field: within the radius plus the
 * rule's reach plus the largest boxel's half-diagonal of the centre, and always the nearest one, so a gate
 * never meets an empty list (which reads as "nothing to check"). Same verdicts, a fraction of the distances:
 * radialem has 15,284 cluster records.
 */
export function catalogueNear(cat: SpatialCatalogue | null, center: Xyz, reachLy: number): SpatialCatalogue | null {
  if (!cat) return null;
  const near = (pts: SpatialPoint[] | undefined) => {
    if (!pts?.length) return pts;
    let best: SpatialPoint | null = null;
    let bestD = Infinity;
    const out: SpatialPoint[] = [];
    for (const p of pts) {
      const d = Math.hypot(p.x - center.x, p.y - center.y, p.z - center.z);
      if (d <= reachLy) out.push(p);
      if (d < bestD) {
        bestD = d;
        best = p;
      }
    }
    return out.length ? out : [best!];
  };
  const records = cat.records ? Object.fromEntries(Object.entries(cat.records).map(([k, v]) => [k, near(v)!])) : undefined;
  return {
    ...cat,
    nebulae: near(cat.nebulae)!,
    guardian: near(cat.guardian)!,
    ...(cat.guardianSites ? { guardianSites: near(cat.guardianSites)! } : {}),
    ...(cat.planetary ? { planetary: near(cat.planetary)! } : {}),
    ...(records ? { records } : {}),
  };
}

const ly = (v: number) => (v >= 1000 ? `${(v / 1000).toLocaleString("en-US")} kly` : `${v} ly`);

/** A position rule in the reader's words: "within 150 ly of a nebula, 110 ly of a planetary nebula or 50 ly of a radialem cluster". */
export function ruleText(gate: SpatialGate): string {
  if (gate.kind === "core") return gate.beyond ? `at least ${ly(gate.thresholdLy)} from Sgr A*` : `within ${ly(gate.thresholdLy)} of Sgr A*`;
  const what = gate.kind === "nebula" ? "a nebula" : "a Guardian site";
  let t = `within ${ly(gate.thresholdLy)} of ${what}`;
  if (gate.planetary) t += `${gate.records ? "," : " or"} ${ly(gate.planetary.withinLy)} of a planetary nebula`;
  if (gate.records) t += ` or ${ly(gate.records.withinLy)} of a ${gate.records.label.replace(/^Electricae /, "")}`;
  if (gate.softBandLy) t += `, at ${Math.round((gate.softFactor ?? 0.5) * 100)} % of the chance out to ${ly(gate.softBandLy)}`;
  return t;
}

/** At most this many rule points go to the map (the nearest first): radialem has 15,284 cluster records. */
export const MAX_RULE_POINTS = 400;

/** The points a rule is measured from near the field, each with the radius it allows, nearest first. */
function rulePoints(
  gate: SpatialGate,
  cat: SpatialCatalogue | null,
  from: Xyz,
  radiusLy: number,
): { points: ExpeditionRuleDTO["points"]; truncated: boolean } {
  if (!cat) return { points: [], truncated: false };
  const out: (ExpeditionRuleDTO["points"][number] & { d: number })[] = [];
  const add = (pts: readonly SpatialPoint[] | undefined, r: number) => {
    for (const p of pts ?? []) {
      const d = Math.hypot(p.x - from.x, p.y - from.y, p.z - from.z);
      if (d <= radiusLy + r) out.push({ name: p.n, x: p.x, y: p.y, z: p.z, radiusLy: r, d });
    }
  };
  if (gate.kind === "core") add([cat.core], gate.thresholdLy);
  else add(gate.kind === "nebula" ? cat.nebulae : (cat.guardianSites ?? cat.guardian), gate.softBandLy ?? gate.thresholdLy);
  if (gate.planetary) add(cat.planetary, gate.planetary.withinLy);
  if (gate.records) add(cat.records?.[gate.records.key], gate.records.withinLy);
  out.sort((a, b) => a.d - b.d);
  return { points: out.slice(0, MAX_RULE_POINTS).map(({ d: _d, ...p }) => p), truncated: out.length > MAX_RULE_POINTS };
}

const fieldCache = new Map<string, { at: number; value: ExpeditionFieldDTO }>();
/** What each search wants to know of its boxels (knownBoxels.ts): asked again it goes on asking, without listing them anew. */
const needs = new Map<string, { at: number; need: KnownNeed }>();
/**
 * A whole-galaxy hunt's scores without the ship's place (HUD review 2026-12-10, plan-1.4.6 §88a item 10): every g / h
 * boxel scores the same from anywhere, so they are scored once and each jump only measures distance and jumps again
 * and picks (a stars hunt took ~420 ms of the app's main thread per jump, a bodies hunt ~50 ms; docs/perf/1.4.6/
 * hunt_cost.ts). `own`: a row's jumps less the jumps to reach it.
 */
type GalaxyBase = {
  at: number;
  rows: { d: ExpeditionBoxelDTO; own: number }[];
  passing: number;
  bubbleOut: number;
  finishedOut: number;
  /** Left out as nobody knows a system there, or for its size. */
  out: { unknown: number; size: number };
  skipped: MassCode[];
  checked: number;
  /** The Spansh look-ups the scores used, by boxel key (its prefix, lookSig): one that lands or changes scores again. */
  looked: Map<string, { prefix: string; sig: string }>;
};
/** What of a look-up the scores read (a record fetched again, or finished, scores differently). */
function lookSig(r: { fetchedAt?: string; complete?: boolean; source?: string; systems?: object } | null): string {
  return r ? `${r.fetchedAt ?? ""}|${r.complete ? 1 : 0}|${r.source ?? ""}|${r.systems ? Object.keys(r.systems).length : 0}` : "";
}
/**
 * Whether a look-up landed or changed since the base was scored, for the boxels it ranks first or that had one. The
 * hunt's own look-ups bump huntLookupRevision (in the key); one from the Boxels screen or the System card does not
 * (2026-12-10 gate: the base kept a boxel's old count after its look-up came in).
 */
function lookupsMoved(base: GalaxyBase, top: readonly ExpeditionBoxelDTO[]): boolean {
  for (const { prefix, sig } of base.looked.values()) if (lookSig(huntLookupFor(prefix)) !== sig) return true;
  for (const d of top) if (d.name && lookSig(huntLookupFor(systemPrefixOf(d.name))) !== (base.looked.get(d.key)?.sig ?? "")) return true;
  return false;
}
/** Per bio index (a reloaded index, or a test's own, scores again), then by the base key. */
// Replaced (not cleared: a WeakMap cannot be) by clearExpeditionCache, with the other caches (review 2026-12-11 H2).
let galaxyBases = new WeakMap<object, Map<string, GalaxyBase>>();
const NO_INDEX = {};
function galaxyBaseFor(index: object | null): Map<string, GalaxyBase> {
  const k = index ?? NO_INDEX;
  let m = galaxyBases.get(k);
  if (!m) galaxyBases.set(k, (m = new Map()));
  return m;
}

/** The galaxy rows from `from`: distance, jumps and the per-jump numbers again, the best `limit` first. */
function rankGalaxy(
  rows: readonly { d: ExpeditionBoxelDTO; own: number }[],
  from: Xyz,
  jumpRangeLy: number,
  by: "matches" | "species" | "ev",
  limit: number,
): ExpeditionBoxelDTO[] {
  const scoreOf = (d: ExpeditionBoxelDTO, jumps: number) =>
    by === "matches" ? (d.matches ?? 0) / jumps : by === "species" ? (d.speciesBodies ?? 0) / jumps : d.ev / jumps;
  // The best `limit` by a running insertion (the HUD asks for 1; the drawer for up to MAX_FIELD_BOXELS).
  const best: { row: { d: ExpeditionBoxelDTO; own: number }; dist: number; jumps: number; v: number }[] = [];
  for (const row of rows) {
    const c = row.d.center;
    const dist = Math.hypot(c.x - from.x, c.y - from.y, c.z - from.z);
    const jumps = jumpsToReach(dist, jumpRangeLy) + row.own;
    const v = scoreOf(row.d, jumps);
    if (best.length >= limit && v <= best[best.length - 1]!.v) continue;
    let i = best.length;
    while (i > 0 && best[i - 1]!.v < v) i--;
    best.splice(i, 0, { row, dist, jumps, v });
    if (best.length > limit) best.pop();
  }
  return best.map(({ row: { d }, dist, jumps }) => ({
    ...d,
    distanceLy: Math.round(dist),
    jumps,
    evPerJump: Math.round(d.ev / jumps),
    ...(d.matches != null ? { matchesPerJump: Math.round((d.matches / jumps) * 10000) / 10000 } : {}),
  }));
}

export function clearExpeditionCache(): void {
  fieldCache.clear();
  needs.clear();
  clearGenusValues();
  // A species or price reload re-scores the hunt at once, not up to 10 minutes later (review 2026-12-11 H2).
  galaxyBases = new WeakMap();
}

export function parseCodes(raw: unknown): MassCode[] {
  const s = String(raw ?? "").toLowerCase();
  const pick = MASS_CODE_LETTERS.filter((c) => s.includes(c));
  return pick.length ? pick : [...EXPEDITION_CODES];
}

/** The value field: every boxel within the radius, scored and ranked by credits per jump (or species bodies). */
export async function expeditionField(
  q: {
    from: Xyz;
    radiusLy: number;
    jumpRangeLy: number | null;
    speciesId?: string | null;
    minEv?: number;
    limit?: number;
    codes?: MassCode[];
    /** The commander's own visited systems: no first footfall left for him there (each in its own mass code's boxel). */
    visitedPoints?: readonly (Xyz & { code?: MassCode | null })[];
    /** What to look for (plan 5.2); exobiology when absent. */
    target?: ExpeditionTarget;
    /** A route to this point instead of a sphere round `from`: boxels within `widthLy` of the line. */
    to?: Xyz | null;
    widthLy?: number;
    /**
     * Every boxel of the galaxy instead of a sphere (owner 2026-11-15, plan-1.4.0 §6.2): the g and h codes, by default
     * those where the target is commonest (`galaxyCodesFor`), nearest first through the jumps they take.
     */
    galaxy?: boolean;
    /**
     * A Stars hunt: fly only to the names whose share of the target is this or more (owner 2026-12-04: "User sets if
     * he wants to visit whole boxel or only above n% he sets"). 0 or absent: the whole boxel. Boxels the star
     * predictor does not count are counted whole.
     */
    visitShare?: number;
    /** Only the boxels this name can mean; with a sector in it, all of that sector's, wherever the ship is. */
    name?: BoxelNameFilter | null;
    /** Leave out the boxels a look-up shows finished (galaxyHuntLookups.ts `boxelFinished`). */
    open?: boolean;
    /** A helium search's order: the nearest first, or the highest. */
    first?: "near" | "high";
    /** Only boxels somebody knows a system of (boxelProof.ts). */
    known?: boolean;
    /** Only boxels that hold at least / at most so many systems, by the numbers known in them. */
    systemsFrom?: number | null;
    systemsTo?: number | null;
    /** How long to wait for EDEXO-API's word on the boxels (ms); absent: only what is kept counts, and nothing is asked. */
    askMs?: number;
  },
  deps: ExpeditionDeps,
): Promise<ExpeditionFieldDTO> {
  const radiusLy = Math.max(10, Math.min(MAX_RADIUS_LY, q.radiusLy || DEFAULT_RADIUS_LY));
  const jumpRangeLy = q.jumpRangeLy && q.jumpRangeLy > 0 ? q.jumpRangeLy : DEFAULT_JUMP_RANGE_LY;
  const entry = q.speciesId ? (deps.species.find((e) => e.id === q.speciesId) ?? null) : null;
  const limit = Math.max(1, Math.min(MAX_FIELD_BOXELS, q.limit ?? MAX_FIELD_BOXELS));
  const target: ExpeditionTarget = q.target ?? { kind: "exobio" };
  const features = target.kind === "exobio" || target.kind === "helium" ? null : loadFeatureTable(deps.root);
  const name = q.name ?? null;
  const names = loadSectorNames(deps.root);
  const sector = name?.sector ? sectorCellOf(names, name.sector) : null;
  // A sector's name says where to look: not round the ship, nor over the galaxy.
  const galaxy = q.galaxy === true && !sector;
  const visitShare = target.kind === "star" ? visitShareOf(q.visitShare) : 0;
  const askedGalaxyCodes = (q.codes ?? []).filter((c) => GALAXY_CODES.includes(c));
  const codes = ((): MassCode[] => {
    if (name) {
      if (name.code) return [name.code];
      if (!galaxy) return codesNamed(name, q.codes?.length ? q.codes : EXPEDITION_CODES);
      if (askedGalaxyCodes.length) return codesNamed(name, askedGalaxyCodes);
      // The sizes the name can stand for, and of those where the target is commonest: "GG-G" is never a g or an h boxel.
      const able = codesNamed(name, EXPEDITION_CODES);
      return features ? galaxyCodesFor(target, features, able) : able;
    }
    if (!galaxy) return q.codes?.length ? q.codes : [...EXPEDITION_CODES];
    if (askedGalaxyCodes.length) return askedGalaxyCodes;
    return features ? galaxyCodesFor(target, features, GALAXY_CODES) : [...GALAXY_CODES];
  })();
  const targetKey = targetKeyOf(target);
  const proven = provenFilter(q);
  const to = q.galaxy || sector ? null : (q.to ?? null);
  const widthLy = Math.max(50, Math.min(MAX_ROUTE_WIDTH_LY, q.widthLy || DEFAULT_ROUTE_WIDTH_LY));
  const parts = [
    galaxy ? "galaxy" : "",
    targetKey,
    to ? `${Math.round(to.x / 10)},${Math.round(to.y / 10)},${Math.round(to.z / 10)},${widthLy}` : "",
    Math.round(q.from.x / 10), Math.round(q.from.y / 10), Math.round(q.from.z / 10),
    radiusLy, Math.round(jumpRangeLy), entry?.id ?? "", codes.join(""), q.minEv ?? 0, limit, q.visitedPoints?.length ?? 0,
    deps.index ? 1 : 0,
    visitShare,
    // Scored again when a Spansh look-up of one of its boxels comes in.
    huntLookupRevision(),
    name?.text.toLowerCase() ?? "",
    q.open ? 1 : 0,
    proven.only ? `${proven.from ?? ""}-${proven.to ?? ""}` : "",
    // A helium search reads his own scans too.
    ...(target.kind === "helium" ? [q.first ?? "near", deps.store?.historyRevision ?? "", deps.store?.visitedSystems.size ?? "", deps.store?.explorationScans.size ?? ""] : []),
  ];
  // The galaxy's scores leave out the place (3-5), the jump range (7) and the limit (11): see galaxyBase.
  const placeless = galaxy && target.kind !== "helium" ? parts.filter((_, i) => ![3, 4, 5, 7, 11].includes(i)).join("|") : parts.join("|");
  const kept = deps.knownBoxels ?? knownBoxels;
  const needBefore = needs.get(placeless);
  let need = galaxy && !name && target.kind !== "helium" ? WHOLE_GALAXY : needBefore && Date.now() - needBefore.at < CACHE_MS ? needBefore.need : null;
  let asked: KnownState = need ? await kept.ask(need, q.askMs ?? 0) : "";
  // Scored again with every answer that comes in: the answers used are the ones here now.
  let revision = kept.revision;
  const askAbout = async (boxels: readonly ExpeditionBoxel[]): Promise<void> => {
    need = knownNeed(boxels);
    needs.delete(placeless);
    needs.set(placeless, { at: Date.now(), need });
    if (needs.size > 16) needs.delete(needs.keys().next().value!);
    asked = await kept.ask(need, q.askMs ?? 0);
    revision = kept.revision;
  };
  const answer = (value: ExpeditionFieldDTO): ExpeditionFieldDTO => {
    const left = proven.only ? (need?.left ?? 0) : 0;
    // That it cannot be asked matters to a list of known boxels only; that more is coming, to every list's sizes.
    const state = asked === "off" && !proven.only ? "" : asked;
    return state || left ? { ...value, ...(state ? { knownAsk: state } : {}), ...(left ? { knownLeft: left } : {}) } : value;
  };
  const key = () => `${parts.join("|")}|${revision}`;
  const hit = fieldCache.get(key());
  if (hit && Date.now() - hit.at < CACHE_MS) return answer(hit.value);
  const keep = (value: ExpeditionFieldDTO): ExpeditionFieldDTO => {
    fieldCache.set(key(), { at: Date.now(), value });
    if (fieldCache.size > 16) fieldCache.delete(fieldCache.keys().next().value!);
    return answer(value);
  };
  if (target.kind === "helium")
    return keep(
      await heliumField(
        {
          from: q.from,
          jumpRangeLy,
          min: target.min,
          first: q.first ?? "near",
          name,
          open: q.open === true,
          limit,
          radiusLy,
          to,
          widthLy,
          galaxy: q.galaxy === true,
          visitedPoints: q.visitedPoints ?? [],
          proven,
          askAbout,
        },
        { ...deps, knownBoxels: kept },
      ),
    );
  const baseKey = () => `${placeless}|${revision}`;
  const galaxyBase = galaxyBaseFor(deps.index);
  const base = galaxy ? galaxyBase.get(baseKey()) : undefined;
  const rankBy = features ? "matches" : entry ? "species" : "ev";
  let reuse = !!base && Date.now() - base.at < CACHE_MS;
  let ranked: ExpeditionBoxelDTO[] | null = null;
  if (reuse) {
    ranked = rankGalaxy(base!.rows, q.from, jumpRangeLy, rankBy, limit);
    if (lookupsMoved(base!, ranked)) {
      reuse = false;
      ranked = null;
      galaxyBase.delete(baseKey());
    }
  }

  const table = loadEvTable(deps.root);
  const barrenTable = loadBarrenTable(deps.root);
  const genusValue = genusValueTable(table, deps);
  // A sphere round the ship, or a tube along the route (plan 5.2); the recorded systems are counted in a
  // sphere that holds either.
  const along = to && !name ? boxelsAlong(q.from, to, widthLy, codes, names) : null;
  const area: SearchArea = sector
    ? { kind: "sector", from: q.from, ...sector }
    : galaxy
      ? { kind: "galaxy", from: q.from }
      : to
        ? { kind: "route", from: q.from, to, widthLy }
        : { kind: "sphere", from: q.from, radiusLy };
  const { boxels, skipped } = reuse
    ? { boxels: [] as ExpeditionBoxel[], skipped: base!.skipped }
    : name
      ? name.sector && !sector
        ? { boxels: [] as ExpeditionBoxel[], skipped: [] as MassCode[] }
        : boxelsNamed(name, area, codes, names)
      : galaxy
        ? { boxels: boxelsInGalaxy(codes, names, q.from), skipped: [] as MassCode[] }
        : (along ?? boxelsWithin(q.from, radiusLy, codes, names));
  if (!need && !reuse) await askAbout(boxels);
  const mid = sector
    ? {
        x: SECTOR_ORIGIN.x + (sector.cell[0] + 0.5) * SECTOR_SIZE_LY,
        y: SECTOR_ORIGIN.y + (sector.cell[1] + 0.5) * SECTOR_SIZE_LY,
        z: SECTOR_ORIGIN.z + (sector.cell[2] + 0.5) * SECTOR_SIZE_LY,
      }
    : to
      ? { x: (q.from.x + to.x) / 2, y: (q.from.y + to.y) / 2, z: (q.from.z + to.z) / 2 }
      : q.from;
  /*
    A route keeps boxels whose centre is up to the width plus a half-diagonal past either end (boxelsAlong), so their
    systems reach one more half-diagonal: the counters (which add one half-diagonal themselves) are given the other.
  */
  const halfDiag = Math.max(0, ...codes.map((c) => (boxelCubeLy(c) * Math.sqrt(3)) / 2));
  const reach = sector
    ? (SECTOR_SIZE_LY * Math.sqrt(3)) / 2
    : galaxy
      ? GALAXY_REACH_LY
      : to
        ? Math.hypot(to.x - q.from.x, to.y - q.from.y, to.z - q.from.z) / 2 + widthLy + halfDiag
        : radiusLy;
  const recorded = name ? await recordedInBoxels(deps.index, boxels) : await recordedNear(deps.index, mid, reach, codes.filter((c) => !skipped.includes(c)));
  const mine = new RecordedCounter(mid, reach, codes.filter((c) => !skipped.includes(c)));
  for (const p of q.visitedPoints ?? []) mine.add(p.x, p.y, p.z, p.code);
  const share = entry ? shareInGenus(entry, deps.species) : 0;
  const gate = entry ? gateForSpeciesId(entry.id) : null;
  // Cut round the field that is scored: the sphere, or the whole route's tube (it was the ship's sphere, so a boxel
  // by a nebula 3 kly down the route failed its rule against points near the ship).
  const catalogue = gate && !galaxy
    ? catalogueNear(deps.catalogue, mid, reach + gate.thresholdLy + (gate.records?.withinLy ?? 0) + 1280 * Math.sqrt(3) / 2)
    : deps.catalogue;
  const scored: ExpeditionBoxelDTO[] = [];
  const galaxyDist = new Map<ExpeditionBoxelDTO, number>();
  const looked = new Map<string, { prefix: string; sig: string }>();
  let galaxyRows: number | null = null;
  let passing = 0;
  // A Stars hunt leaves the Bubble out (owner 2026-12-04, shared/bubble.ts): Frontier changes things there.
  const skipBubble = target.kind === "star";
  let bubbleOut = 0;
  let finishedOut = 0;
  let out = { unknown: 0, size: 0 };
  const proofOf = boxelProofs({ root: deps.root, store: deps.store, files: proven.only }, kept);
  // In slices: a whole-galaxy hunt scores 105k boxels on the app's own thread (the server runs in Electron's main process).
  function* scoreAll(): Generator<void, void> {
    let step = 0;
    for (const b of boxels) {
      if (++step % BOXELS_PER_STEP === 0) yield;
      if (skipBubble && boxelTouchesBubble(b)) {
        bubbleOut++;
        continue;
      }
      const rec = recorded.countIn(b);
      const vis = mine.countIn(b);
      const barren = barrenIn(barrenTable, b.code, gridIdOf(b));
      // A boxel looked up (a whole-galaxy hunt's nearest, the HUD's, the card's).
      const prefix = b.name ? systemPrefixOf(b.name) : null;
      const look = prefix ? huntLookupFor(prefix) : null;
      if (look && galaxy) looked.set(boxelKey(b), { prefix: prefix!, sig: lookSig(look) });
      if (q.open && boxelFinished(look)) {
        finishedOut++;
        continue;
      }
      // Its known numbers size it where there are 5 or more, and it is never taken for smaller than they prove.
      const proof = proofOf(b, look, { recorded: rec, visited: vis, barren });
      const leftOut = leftOutBy(proven, proof);
      if (leftOut) {
        out[leftOut]++;
        continue;
      }
      const { size: systems, least } = proof;
      const region = deps.regionMap ? regionForCoords(deps.regionMap, b.center.x, b.center.y, b.center.z) : null;
      const s = boxelEV(b, { table, region, genusValue, recorded: rec, visited: vis, barren, systems, least });
      const routed = b as typeof b & { detourLy?: number; offLy?: number; t?: number };
      const dto = dtoOf(b, region, s, rec, jumpRangeLy, vis, routed.detourLy, proof);
      if (routed.detourLy != null) {
        dto.detourLy = Math.round(routed.detourLy);
        dto.offLy = Math.round(routed.offLy ?? 0);
        dto.along = Math.round((routed.t ?? 0) * 1000) / 1000;
      }
      if (features) {
        const cell = featureCellFor(features, region, b.code);
        /*
          The systems nobody has flown: his own, the barren ones and the ones with biology recorded are all known, and
          the recorded ones had been left in (2026-11-24, for the whole-galaxy hunt, where well-flown boxels ranked as
          if untouched). Barren and recorded are apart (one has biology, the other none); his own are among them.
        */
        // The systems a look-up lists or EDEXO-API knows there are flown too, in every mode (the hunt is for first
        // discoveries).
        const spanshKnown = look ? Object.keys(lookupSystems(look)).length : 0;
        const unflown = Math.max(0, s.systems - Math.max(vis, s.barren + rec, spanshKnown, proof.api));
        // A bio system carries the boxel's exobiology: its EV over the bio systems expected in it.
        const bioSystems = Math.max(0, s.remaining * s.pBio - s.recorded);
        let m = expectedMatches(target, cell, features, unflown, {
          p: unflown > 0 ? Math.min(1, bioSystems / unflown) : 0,
          perBioSystem: bioSystems > 0 ? s.ev / bioSystems : 0,
        });
        // A star type by the boxel's height (owner 2026-12-01, queue item 4): 1,024 ly and more from the plane its
        // heavy stars are dead by now (shared/starHeightMix.ts); no more than one per system.
        if (target.kind === "star") m = Math.min(unflown, m * starHeightFactor(b.code, b.center.y, target.star));
        /*
          "Predictor first" (owner 2026-12-04, plan-1.4.5.md §4a3): where the star predictor covers the boxel (h boxels
          with a known frame, a target the h odds give) its own count of the unlogged numbers replaces the tables'
          average of boxels like it. Known numbers are left out of it, so nothing found is taken off twice.
        */
        const predicted =
          target.kind === "star" && b.code === "h" && b.name ? predictedStarCount(b.name, target.star, s.systems, look, deps, visitShare) : null;
        if (predicted != null) {
          // Not capped by the tables' size: the count runs to the highest known number, which can pass it (each
          // number adds at most one). The jumps follow it: one per unlogged number counted, in place of the tables'
          // size, or a boxel counted to its number 687 ranked as if its 687 systems took 256 jumps (2026-12-04 gate:
          // the galaxy hunt's top went 11,430 ly out).
          m = predicted.count;
          dto.jumps = dto.jumps - Math.max(1, Math.round(s.remaining ?? s.systems)) + Math.max(1, predicted.numbers);
          dto.evPerJump = Math.round(s.ev / dto.jumps);
          dto.countFrom = "predictor";
        }
        if (look) {
          // Already found there (owner 2026-11-24): ranked lower by what was found, and kept in the list.
          const found = knownTargetsIn(look, target);
          if (predicted == null) m = Math.max(0, m - (found ?? 0));
          const whole = Object.values(lookupSystems(look)).filter((f) => systemStateOf(f) === "whole").length;
          dto.spansh = { known: spanshKnown, ...(found != null ? { found } : {}), whole, fetchedAt: look.fetchedAt, ...(look.source ? { source: look.source } : {}) };
        } else if (!(m > 0)) continue;
        dto.matches = Math.round(m * 1000) / 1000;
        dto.matchesPerJump = Math.round((m / dto.jumps) * 10000) / 10000;
        if (galaxy) galaxyDist.set(dto, b.distanceLy);
        scored.push(dto);
        continue;
      }
      if (entry) {
        const sp = boxelEVForSpecies(b, {
          table, region, genus: entry.genus ?? "", speciesId: entry.id, shareInGenus: share, catalogue, recorded: rec, visited: vis, barren, systems, least,
        });
        dto.speciesBodies = Math.round(sp.bodies * 1000) / 1000;
        if (sp.passesGate) passing++;
        // Under half a thousandth of a body reads 0.000 in the list: not worth a row.
        if (!(dto.speciesBodies > 0)) continue;
      } else if (dto.ev < (q.minEv ?? 0)) continue;
      if (galaxy) galaxyDist.set(dto, b.distanceLy);
      scored.push(dto);
    }
  }
  // The galaxy: each row's distance, kept apart from what it scored (rankGalaxy measures it again from each place).
  if (!reuse) await runSliced(scoreAll());
  if (galaxy) {
    const rows = reuse
      ? base!.rows
      : scored.map((d) => ({ d, own: d.jumps - jumpsToReach(galaxyDist.get(d) ?? d.distanceLy, jumpRangeLy) }));
    if (!reuse) {
      /*
        Kept: the newest two, none past their ten minutes (review 2026-12-11 H2: each finished hunt look-up changes the
        key, so up to four whole-galaxy score sets, ~105,000 rows each, stayed in memory).
      */
      const now = Date.now();
      for (const [k, b] of galaxyBase) if (now - b.at >= CACHE_MS) galaxyBase.delete(k);
      galaxyBase.set(baseKey(), { at: now, rows, passing, bubbleOut, finishedOut, out, skipped, checked: boxels.length, looked });
      while (galaxyBase.size > 2) galaxyBase.delete(galaxyBase.keys().next().value!);
    } else {
      passing = base!.passing;
      bubbleOut = base!.bubbleOut;
      finishedOut = base!.finishedOut;
      out = base!.out;
    }
    const top = ranked ?? rankGalaxy(rows, q.from, jumpRangeLy, rankBy, limit);
    scored.length = 0;
    scored.push(...top);
    galaxyRows = rows.length;
  }
  scored.sort(
    features
      ? (a, b) => (b.matchesPerJump ?? 0) - (a.matchesPerJump ?? 0)
      : entry
        ? (a, b) => (b.speciesBodies ?? 0) / b.jumps - (a.speciesBodies ?? 0) / a.jumps
        : (a, b) => b.evPerJump - a.evPerJump,
  );
  const value: ExpeditionFieldDTO = {
    from: q.from,
    radiusLy,
    jumpRangeLy,
    scored: galaxyRows ?? scored.length,
    skipped,
    ...(bubbleOut > 0 ? { bubbleOut } : {}),
    ...(visitShare > 0 ? { visitShare } : {}),
    ...(name ? { name: name.text } : {}),
    ...(sector ? { sector: sector.name } : {}),
    ...(name?.sector && !sector ? { noSector: name.sector } : {}),
    ...(q.open ? { open: true as const, ...(finishedOut ? { finishedOut } : {}) } : {}),
    ...provenWords(proven, out),
    species: entry?.id ?? null,
    target: targetKey,
    to: to ? { x: to.x, y: to.y, z: to.z } : null,
    widthLy: to ? widthLy : null,
    ...(galaxy
      ? {
          galaxy: true,
          codes,
          // Where the target is commonest over every code: a neutron star is a d or e boxel's, which the galaxy cannot list.
          ...(features ? { commonestCodes: galaxyCodesFor(target, features, MASS_CODE_LETTERS) } : {}),
        }
      : {}),
    rule: gate
      ? { text: ruleText(gate), ...rulePoints(gate, deps.catalogue, mid, reach), boxelsChecked: reuse ? base!.checked : boxels.length, boxelsPassing: passing }
      : null,
    boxels: scored.slice(0, limit),
    builtAt: table.builtAt,
  };
  return keep(value);
}

/** Stops in flying order from the ship: nearest first, then 2-opt; straight-line legs and jump estimates. */
export function expeditionPlan(
  keys: readonly string[],
  q: { from: Xyz; jumpRangeLy: number | null; evOf?: (key: string) => number | null },
  deps: Pick<ExpeditionDeps, "root">,
): ExpeditionPlanDTO {
  const names = loadSectorNames(deps.root);
  const jumpRangeLy = q.jumpRangeLy && q.jumpRangeLy > 0 ? q.jumpRangeLy : DEFAULT_JUMP_RANGE_LY;
  const stops = [...new Set(keys)].slice(0, 20).map((k) => boxelFromKey(k, names, q.from)).filter((b): b is ExpeditionBoxel => !!b);
  const pts = stops.map((b) => b.center);
  const order = stops.length > 1 ? twoOptOrder(q.from, pts, false) : stops.map((_, i) => i);
  let prev = q.from;
  let totalLy = 0;
  let totalJumps = 0;
  const out = order.map((i) => {
    const b = stops[i]!;
    const legLy = Math.hypot(b.center.x - prev.x, b.center.y - prev.y, b.center.z - prev.z);
    const legJumps = jumpsToReach(legLy, jumpRangeLy);
    prev = b.center;
    totalLy += legLy;
    totalJumps += legJumps;
    return { key: boxelKey(b), name: b.name, center: b.center, legLy: Math.round(legLy), legJumps, ev: q.evOf?.(boxelKey(b)) ?? null };
  });
  return { from: q.from, jumpRangeLy, stops: out, totalLy: Math.round(totalLy), totalJumps };
}

/**
 * The star predictor's count of a Stars target in a named h boxel (server/huntStarPredictor.ts), over its expected
 * size; the numbers a Spansh look-up knows are left out and its main stars set the window verdict. Null where the
 * predictor does not cover the boxel or the target.
 */
function predictedStarCount(
  boxelName: string,
  star: string,
  systems: number,
  look: ReturnType<typeof huntLookupFor>,
  deps: ExpeditionDeps,
  minShare = 0,
): { count: number; numbers: number } | null {
  const prefix = systemPrefixOf(boxelName);
  const known = new Set<number>();
  const knownStars = new Map<number, string>();
  if (look)
    for (const [n, f] of Object.entries(lookupSystems(look))) {
      known.add(Number(n));
      if (f.mainStar) knownStars.set(Number(n), f.mainStar);
    }
  const r = hPredictedCount(deps.root, prefix, starTargetKeys(star), Math.max(0, Math.ceil(systems) - 1), {
    known,
    knownStars,
    nebulae: nebulaNumbersIn(deps.catalogue, prefix),
    minShare,
  });
  return r ? { count: r.count, numbers: r.numbers } : null;
}

/** A hunt's "names of n % or more" as a share: 0 (the whole boxel) unless 1 % to 100 %. */
export function visitShareOf(v: unknown): number {
  const n = typeof v === "number" ? v : Number(v);
  return Number.isFinite(n) && n >= 0.01 && n <= 1 ? Math.round(n * 100) / 100 : 0;
}

// The nebula numbers live in nebulaNumbers.ts (the Wolf-Rayet list uses them too); re-exported for the tests.
export { nebulaNumbersIn } from "./nebulaNumbers.js";

/** How many system numbers past the highest known one the card's star predictions reach at most. */
const CARD_STARS_REACH = 20_000;

/** One boxel's score and the system names in it nobody has recorded. */
export function expeditionCandidates(
  key: string,
  q: {
    from: Xyz;
    jumpRangeLy: number | null;
    knownNames: (prefix: string) => Set<string>;
    /**
     * The predicted main stars of the boxel's systems 0 .. upTo (server/boxelStars.ts boxelStarSet), for the names'
     * star and the hunt's order (owner 2026-12-04: "Use procgen to determine a star"). Absent: no stars.
     */
    starsOf?: (prefix: string, upTo: number) => ReadonlyMap<number, PredictedStarDTO> | null;
    /** The hunt's Stars target (`star:…`): names whose predicted star is likeliest that come first. */
    target?: string | null;
  },
  deps: ExpeditionDeps,
): ExpeditionCandidatesDTO | null {
  // The systems somebody has been to are listed too, by how far they are explored.
  const table = loadEvTable(deps.root);
  const names = loadSectorNames(deps.root);
  const b = boxelFromKey(key, names, q.from);
  if (!b) return null;
  const region = deps.regionMap ? regionForCoords(deps.regionMap, b.center.x, b.center.y, b.center.z) : null;
  const known = b.name ? q.knownNames(b.name) : new Set<string>();
  const barrenTable = loadBarrenTable(deps.root);
  // The ones flown since 2025 without biology are known too: no name of theirs in the copy list.
  if (b.name) for (const n of barrenNumbersIn(barrenTable, b.code, gridIdOf(b))) known.add(`${systemPrefixOf(b.name)}${n}`.toLowerCase());
  const jumpRangeLy = q.jumpRangeLy && q.jumpRangeLy > 0 ? q.jumpRangeLy : DEFAULT_JUMP_RANGE_LY;
  const prefix = b.name ? systemPrefixOf(b.name) : "";
  const nebulae = b.name ? nebulaNumbersIn(deps.catalogue, prefix) : new Set<number>();
  // Nor is there a system under a catalogue star's number: it carries its catalogue name in the game.
  const catalogueStars = new Set([...(b.name ? unnamedNumbersIn(prefix) : [])].filter((n) => !known.has(`${prefix}${n}`.toLowerCase())));
  const notSystems = new Set([...nebulae, ...catalogueStars]);
  // An h boxel's numbers the Wolf-Rayet table knows (Spansh / EDAstro), as the hunt counts them (§4a3).
  const fileKnown = b.name && b.code === "h" ? hFileKnown(deps.root, prefix) : null;
  if (fileKnown) for (const n of fileKnown.known) known.add(`${prefix}${n}`.toLowerCase());
  // What EDEXO-API was asked of it for the list: how many systems are known there, and the highest number.
  const api = (deps.knownBoxels ?? knownBoxels).of(b) ?? { count: 0, top: -1 };
  // The highest number known, for how far the stars are worked out (the split does the same).
  let highest = Math.max(fileKnown?.highest ?? -1, api.top);
  for (const k of known) {
    const rest = k.startsWith(prefix.toLowerCase()) ? k.slice(prefix.length) : "";
    if (/^\d+$/.test(rest)) highest = Math.max(highest, Number(rest));
  }
  // The boxel's size: its own serial estimate from the numbers known (5 or more, as the hunt counts it, plan §4h),
  // else the tables'.
  let knownNumbers = 0;
  for (const k of known) {
    const rest = k.startsWith(prefix.toLowerCase()) ? k.slice(prefix.length) : "";
    if (/^\d+$/.test(rest) && Number(rest) <= highest) knownNumbers++;
  }
  const s = boxelEV(b, {
    table,
    region,
    genusValue: genusValueTable(table, deps),
    barren: barrenIn(barrenTable, b.code, gridIdOf(b)),
    systems: serialBoxelSize(highest, Math.max(knownNumbers, api.count)),
    least: highest + 1,
  });
  const size = s.systems;
  const upTo = Math.min(Math.max(highest, Math.ceil(size) - 1), highest + CARD_STARS_REACH);
  const stars = b.name && q.starsOf && upTo >= 0 ? q.starsOf(prefix, upTo) : null;
  const keys = q.target?.startsWith("star:") ? starTargetKeys(q.target.slice(5)) : [];
  const shareOf = (n: number): number => {
    const p = stars?.get(n);
    return p ? Math.min(1, keys.reduce((a, k) => a + predictedShareOf(p, k), 0)) : 0;
  };
  const parts = candidateParts(b, size, known, notSystems, keys.length && stars ? shareOf : undefined, api.top);
  /*
    How many of the target the star predictor itself expects among the names (owner 2026-12-04: a Wolf-Rayet hunt's card
    was "a wall of TTS"): the hunt's count is the average of boxels like it (region tables), this is the sum of each
    unlogged number's own share, below the highest known number and past it.
  */
  let predictedSure = 0;
  let predictedMaybe = 0;
  if (keys.length && stars && b.name) {
    const lowKnown = new Set([...known].map((k) => k.slice(prefix.length)));
    for (const n of stars.keys()) {
      if (notSystems.has(n) || lowKnown.has(String(n))) continue;
      if (parts.highestKnown != null && n <= parts.highestKnown) predictedSure += shareOf(n);
      else predictedMaybe += shareOf(n);
    }
  }
  // The words of each listed name's predicted star, and its share of the target.
  const starsDto: Record<string, CandidateStarDTO> = {};
  if (stars)
    for (const name of [...parts.sure, ...parts.maybe]) {
      const n = Number(name.slice(prefix.length));
      const p = stars.get(n);
      if (!p) continue;
      const w = predictedStarLabel(p);
      starsDto[String(n)] = { short: w.short, title: w.title, ...(keys.length ? { share: Math.round(shareOf(n) * 1000) / 1000 } : {}) };
    }
  return {
    ...(Object.keys(starsDto).length ? { stars: starsDto } : {}),
    ...(nebulae.size ? { nebulae: nebulae.size } : {}),
    ...(catalogueStars.size ? { catalogueStars: catalogueStars.size } : {}),
    ...(keys.length && stars ? { predicted: { sure: Math.round(predictedSure * 100) / 100, maybe: Math.round(predictedMaybe * 100) / 100 } } : {}),
    boxel: dtoOf(b, region, s, 0, jumpRangeLy),
    candidates: parts.sure,
    candidatesCount: parts.sureCount,
    maybe: parts.maybe,
    maybeCount: parts.maybeCount,
    highestKnown: parts.highestKnown,
    estimate: Math.ceil(size),
    ...knownSystemsOf(b, deps.store ?? null),
    knownSystems: Math.max(known.size, api.count),
    ...(api.count > knownNumbers ? { knownUnnamed: api.count - knownNumbers } : {}),
  };
}
