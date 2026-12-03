/**
 * The match context for one body: its host star, orbit, region, signals, colour star, starlight and the system's
 * other bodies. The system's own stars are in speciesSystemStars.ts and the starlight in speciesStarLight.ts
 * (1.4.4 §4: moves only); their names are exported from here as before.
 */
import type {
  BodyExoState,
  ExplorationScanRecord,
  SpeciesMatchContext,
} from "../shared/types.js";
import { journalPressureToAtm } from "../shared/journalPhysics.js";
import { hostStarBodyIdsForExobiology, parseJournalParentEntry, resolveHostStarBodyId, orbitsAStar } from "./orbitUtils.js";
import { hostStarClassKeys } from "../shared/hostStarGates.js";
import { getProjectRoot } from "./paths.js";
import { regionForSystem, regionIndexForSystem } from "./regionMapData.js";
import type { GameStateStore } from "./gameState.js";
import { bodyKey } from "../shared/bodyKey.js";
import { mainStarClassOf, mainStarOf, starDistanceLs } from "./speciesSystemStars.js";
import { colourStarTypeFor, STARLIGHT_READING, starTypesByLightFor, stellarIrradianceFor } from "./speciesStarLight.js";

export { mainStarClassOf, mainStarOf, starDistanceLs } from "./speciesSystemStars.js";
export {
  brightestStarTypeFor,
  colourStarTypeByDesignation,
  colourStarTypeFor,
  STARLIGHT_READING,
  starTypesByLightFor,
  stellarIrradianceFor,
  type LuminosityReading,
} from "./speciesStarLight.js";

/**
 * Per-system index of exploration records, cached on the store's scan revision.
 *
 * Building it walks the *entire* `explorationScans` map — over 100k records after a long play
 * history — and it ran once per body, on every snapshot build. Records are replaced rather than
 * mutated on update, so the revision counter is the signature; map size alone would go stale.
 *
 * Sold systems are included: this index exists to find a body's host star and its physical fields,
 * and selling the data does not move the star. The sold archive only grows on a sale, so the
 * revision counter still covers it.
 */
let cachedScanIndex: { signature: string; byId: Map<number, ExplorationScanRecord> } | null = null;

export function systemExplorationScanIndex(
  store: GameStateStore,
  systemAddress: number,
): Map<number, ExplorationScanRecord> {
  const signature = `${systemAddress}:${store.explorationScansRevision}:${store.remoteSystems.get(systemAddress)?.fetchedAt ?? ""}`;
  if (cachedScanIndex && cachedScanIndex.signature === signature) return cachedScanIndex.byId;
  const byId = new Map<number, ExplorationScanRecord>();
  // A Spansh lookup is the weakest source, so it goes in first and anything of his own overwrites it.
  for (const r of store.remoteSystems.get(systemAddress)?.records ?? []) byId.set(r.bodyId, r);
  for (const r of store.soldScansInSystem(systemAddress)) byId.set(r.bodyId, r);
  for (const r of store.liveScansInSystem(systemAddress)) byId.set(r.bodyId, r);
  cachedScanIndex = { signature, byId };
  return byId;
}

/** Build optional matching context from merged exploration scans + scanner signal hints on the body. */
export function buildSpeciesMatchContext(exo: BodyExoState, store: GameStateStore): SpeciesMatchContext {
  return buildSpeciesMatchContextFromRecords({
    exo,
    rec: store.physicsExplorationScan(bodyKey(exo.systemAddress, exo.bodyId)),
    byId: systemExplorationScanIndex(store, exo.systemAddress),
    regionCoords:
      store.systemPositions.get(exo.systemAddress) ?? store.remoteSystems.get(exo.systemAddress)?.coords ?? null,
    /**
     * The system's position for the spatial gates (Phase 7).
     *
     * `commanderPos` is where the commander last jumped to, so it is the right coordinate for bodies
     * in the *current* system and the wrong one for a system being viewed remotely. Only attach it
     * when the body actually belongs to the commander's current system — a wrong coordinate would
     * demote candidates for a reason that has nothing to do with them. A looked-up system carries its
     * own coordinates from Spansh, so the nebula / core gates can judge it. A system flown earlier has
     * its own `StarPos` from the journal (owner, 2026-10-07: Electricae radialem shown on Aishaist SA-G
     * b39-0 C 5 once he had jumped on — without a position every gate stood aside).
     */
    spatialCoords:
      store.commanderPos && exo.systemAddress === store.currentSystemAddress
        ? store.commanderPos
        : (store.remoteSystems.get(exo.systemAddress)?.coords ?? store.systemPositions.get(exo.systemAddress) ?? null),
    systemBodyListComplete: store.fssAllBodiesCompleteSystems.has(exo.systemAddress),
  });
}

/** What {@link buildSpeciesMatchContextFromRecords} needs: the body, its system's records, positions. */
export interface MatchContextInputs {
  exo: Pick<BodyExoState, "systemAddress" | "bodyId" | "scan" | "signalHints">;
  /** The body's own merged record (physics), when there is one. */
  rec: ExplorationScanRecord | null | undefined;
  /** Every record in the body's system, by body id. */
  byId: Map<number, ExplorationScanRecord>;
  /** The system's position for the region lookup. */
  regionCoords: { x: number; y: number; z: number } | null | undefined;
  /** The system's position for the spatial gates (nebula, core, Guardian sites). */
  spatialCoords: { x: number; y: number; z: number } | null | undefined;
  /** The FSS honk found every body, so a missing companion body is really missing. */
  systemBodyListComplete: boolean;
}

/**
 * The match context from records alone — no store. The app's builder above is a thin wrapper, and the
 * probes call this directly, so what they measure is the matcher the app runs (code review B1,
 * 2026-09-27: six hand-built copies in scripts had drifted — the accuracy probe had no host-star
 * classes, orbit distance, colour star, spatial or companion-body gates at all).
 */
export function buildSpeciesMatchContextFromRecords(i: MatchContextInputs): SpeciesMatchContext {
  const { exo, byId } = i;
  const rec = i.rec ?? null;
  const scan = exo.scan;

  let parentStarType: string | undefined;
  let parentStarSubclass: number | undefined;
  let parentStarLuminosity: string | undefined;
  if (rec) {
    const starId = resolveHostStarBodyId(rec, byId);
    if (starId != null) {
      const starRec = byId.get(starId);
      const st = starRec?.starType?.trim();
      if (st) parentStarType = st;
      if (typeof starRec?.subclass === "number" && Number.isFinite(starRec.subclass)) {
        parentStarSubclass = starRec.subclass;
      }
      const lum = starRec?.luminosity?.trim();
      if (lum) parentStarLuminosity = lum;
    }
  }

  /**
   * The host-star class *set*, which is not always one star (§7.12).
   *
   * A body orbiting a barycentre names no star in its parents chain, and picking one of the pair is
   * how a neutron-star system came to contribute an M-dwarf observation to Electricae pluma. Collect
   * every star the chain names, and every star in the system when it names none.
   */
  let hostStarClasses: string[] | undefined;
  let colourCandidateStarTypes: string[] | undefined;
  if (rec) {
    const types = hostStarBodyIdsForExobiology(rec, byId).map((id) => byId.get(id)?.starType);
    const keys = hostStarClassKeys(types);
    if (keys.length) hostStarClasses = keys;
    const raw = [...new Set(types.map((t) => t?.trim()).filter((t): t is string => !!t))];
    if (raw.length) colourCandidateStarTypes = raw;
  }

  const orbitDistanceFromParentStarLs = starDistanceLs(rec, scan, byId);

  let signalHints: string[] | undefined;
  if (exo.signalHints?.length) {
    const s = new Set<string>();
    for (const h of exo.signalHints) {
      const t = h.trim().toLowerCase();
      if (t) s.add(t);
    }
    signalHints = s.size ? [...s] : undefined;
  }

  const ctx: SpeciesMatchContext = {};
  const pos = i.regionCoords;
  if (pos) {
    const root = getProjectRoot();
    const idx = regionIndexForSystem(root, pos.x, pos.z);
    if (idx != null && idx > 0) {
      const name = regionForSystem(root, pos.x, pos.y, pos.z);
      if (name) {
        ctx.regionName = name;
        ctx.regionIndex = idx;
      }
    }
  }
  if (parentStarType) ctx.parentStarType = parentStarType;
  if (parentStarSubclass !== undefined) ctx.parentStarSubclass = parentStarSubclass;
  if (parentStarLuminosity) ctx.parentStarLuminosity = parentStarLuminosity;
  if (orbitDistanceFromParentStarLs !== undefined)
    ctx.orbitDistanceFromParentStarLs = orbitDistanceFromParentStarLs;
  if (rec && Array.isArray(rec.parents)) {
    ctx.orbitsAStar = orbitsAStar(rec.parents);
    const p0 = parseJournalParentEntry(rec.parents[0]);
    if (p0) ctx.parentKind = p0.kind;
  }
  if (signalHints?.length) ctx.signalHints = signalHints;
  if (hostStarClasses?.length) ctx.hostStarClasses = ctx.orbitalHostStarClasses = hostStarClasses;
  if (colourCandidateStarTypes?.length) ctx.colourCandidateStarTypes = colourCandidateStarTypes;
  const mainStar = mainStarClassOf(byId);
  if (Number.isFinite(exo.systemAddress)) ctx.systemAddress = exo.systemAddress;
  const arrivalLs = rec?.distanceFromArrivalLs ?? scan?.distanceFromArrivalLs;
  if (typeof arrivalLs === "number" && Number.isFinite(arrivalLs)) ctx.distanceFromArrivalLs = arrivalLs;
  if (mainStar) ctx.systemMainStarClass = mainStar;
  const mainRec = mainStarOf(byId);
  if (mainRec?.starType?.trim()) ctx.systemMainStarType = mainRec.starType.trim();
  if (mainRec?.luminosity?.trim()) ctx.systemMainStarLuminosity = mainRec.luminosity.trim();
  if (mainRec?.distanceFromArrivalLs === 0) ctx.systemMainStarIsArrival = true;
  const stars = [...byId.values()]
    .filter((r) => r.starType?.trim())
    .map((r) => ({ type: r.starType!.trim(), ...(r.luminosity?.trim() ? { luminosity: r.luminosity.trim() } : {}) }));
  if (stars.length) ctx.systemStars = stars;
  const colourStar = rec ? colourStarTypeFor(rec, byId) : undefined;
  if (colourStar) ctx.colourStarType = colourStar;

  if (rec) {
    const byLight = starTypesByLightFor(rec, byId);
    if (byLight.length > 1) ctx.colourStarTypes = byLight;
  }
  // Host-star gates read the brightest star (the colour star) over the orbital host: known-spawn FSS
  // 2 better / 0 worse (Anemone under Y-dwarf hosts), post-DSS and journals identical (2026-09-27).
  if (colourStar) {
    const k = hostStarClassKeys([colourStar]);
    if (k.length) ctx.hostStarClasses = k;
  }
  const light = rec ? stellarIrradianceFor(rec, byId, STARLIGHT_READING) : undefined;
  if (light !== undefined) ctx.stellarIrradiance = light;
  if (i.spatialCoords) ctx.systemCoords = i.spatialCoords;
  /**
   * What else is in this system, for the companion-body conditions (Amphora, the Brain Trees).
   *
   * Every body but this one: a metal-rich world does not satisfy its own requirement, and including
   * it would let a species vouch for itself in a one-body system. Completeness comes from the honk —
   * without `FSSAllBodiesFound` a missing Earth-like world only means the FSS has not got to it.
   */
  const classes: string[] = [];
  for (const [bodyId, r] of byId) {
    if (bodyId === exo.bodyId) continue;
    const pc = r.planetClass?.trim();
    if (pc) classes.push(pc);
  }
  if (classes.length) ctx.systemBodyClasses = [...new Set(classes)];
  ctx.systemBodyListComplete = i.systemBodyListComplete;

  const rawP = scan?.SurfacePressure ?? rec?.surfacePressure;
  if (rawP != null && Number.isFinite(rawP)) ctx.surfacePressureAtm = journalPressureToAtm(rawP);

  return ctx;
}
