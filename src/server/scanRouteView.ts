/**
 * The scan view of one system (plan 1.3.3 R-4, owner 2026-10-30: "a 3D variant of the system map, values for all of
 * the planets, and the shortest route between them to scan the high-value ones"). Every star and planet where its
 * orbit puts it now (orbitPositions.ts), valued, and the shortest route from the arrival star (or the body the ship
 * is at) through the planets whose mapped value is at least the commander's minimum and the bodies with biology left
 * to sample (scanRoute.ts).
 *
 * The bodies are the system map's (`explorationRecordsForSystem`: own scans, then EDSM) for a system in the
 * journals, valued at the rate this commander would get (first discovered, first mapped, as the scans say); else
 * Spansh's, at the base rate, as the route's other systems are fetched (routeSystemValues.ts).
 */
import type { ExplorationScanRecord, RemoteSystemRecord } from "../shared/types.js";
import type { ScanRouteBeltDTO, ScanRouteBodyDTO, ScanRouteDTO } from "../shared/dto/routeSystem.js";
import type { GameStateStore } from "./gameState.js";
import type { GreenGiantPictures } from "./greenGiants.js";
import { METRES_PER_LS, parentIds, systemPositions, systemViewPositions, viewLength } from "../shared/orbitPositions.js";
import { shortestScanRoute } from "../shared/scanRoute.js";
import { bodyScanValueCredits, starScanValueCredits } from "./explorationValue.js";
import { explorationRecordIsStellar } from "./explorationStellar.js";
import { isTerraformableState } from "../shared/terraformState.js";
import { commanderFirstDiscoveredBody } from "./developerPopulatedSystems.js";
import { beltClusters, explorationRecordsForSystem, starBelts } from "./systemMap.js";
import { notableTagForRecord } from "./snapshotSystemInfo.js";
import { computeBody, computeBodyUncached } from "./bodyComputeCore.js";
import { getCachedPrices, getCachedSpeciesDatabase } from "./speciesDb.js";
import { bodyExpectedValue } from "../shared/systemTriage.js";
import { systemContents } from "./systemContents.js";
import { routeSystemValues, systemScanValues } from "./routeSystemValues.js";
import type { RouteSystemBodyDTO, RouteSystemValuesDTO } from "../shared/dto/routeSystem.js";
import { bodyKey } from "../shared/bodyKey.js";
import { likelyCodex } from "../shared/codexCount.js";
import { bodyGenusProgress } from "../shared/genusProgress.js";
import { systemHonkCredits, type HonkBody } from "./explorationValue.js";
import { explorationDataValueBreakdown } from "./explorationDataEstimate.js";
import { brightestStar } from "../shared/gasGiantLook.js";
import { DEFAULT_WORK, legSeconds, paceOf, planetarySystemOf, stopWorkSeconds, type ScanDone, type ScanWorkModel } from "../shared/scanRouteTime.js";
import { shortBodyName } from "./noticesCore.js";

const isBelt = (r: ExplorationScanRecord) =>
  /asteroidcluster/i.test((r.bodyType ?? "").replace(/\s+/g, "")) || /belt cluster/i.test(r.bodyName ?? "");

/** Bio per body id: signals, expected value, whether biology is left to sample (and how many species), and CODEX ×N. */
type Bio = Map<number, { signals: number | null; cr: number | null; left: boolean; speciesLeft?: number | null; codexNew: number; codexFirst: number }>;

/** The journals' bio bodies of a system, with what this commander would get for them. */
function journalBio(store: GameStateStore, addr: number): Bio {
  const out: Bio = new Map();
  const db = getCachedSpeciesDatabase();
  const prices = getCachedPrices();
  // The current system's bodies are the main screen's: its cache. Another system's would flush it (256 bodies).
  const compute = addr === store.currentSystemAddress ? computeBody : computeBodyUncached;
  for (const state of store.bioBodiesInSystem(addr)) {
    const computed = compute(state, db, prices, store);
    const signals = state.biologicalSignals ?? null;
    // Finished as the genus card says it, sold or not. A plant only seen (logged, comp scanned, lost in a death) is not.
    const done = bodyGenusProgress(state.genusHints, state.organicGenusLocks, null).filter((g) => g.status === "done").length;
    const speciesLeft = signals != null && signals > 0 ? Math.max(0, signals - done) : null;
    // Sampled out: every signal has a finished plant.
    const left = speciesLeft !== 0;
    out.set(state.bodyId, { signals, cr: bodyExpectedValue(computed)?.expectedCredits ?? null, left, speciesLeft, ...likelyCodex(computed.matches) });
  }
  return out;
}

/** Spansh's bio bodies of a route system, valued at 1× (routeSystemValues.ts). */
function spanshBio(store: GameStateStore, sys: RemoteSystemRecord): Bio {
  const byName = new Map(routeSystemValues(store, sys).bodies.map((b) => [b.name, b]));
  const out: Bio = new Map();
  for (const r of sys.records) {
    const b = byName.get(r.bodyName);
    if (b?.bioSignals) out.set(r.bodyId, { signals: b.bioSignals, cr: b.bioCr, left: true, speciesLeft: b.bioSignals, codexNew: b.codexNew, codexFirst: b.codexFirst });
  }
  return out;
}

export interface ScanRouteInput {
  addr: number;
  name: string;
  records: readonly ExplorationScanRecord[];
  source: "journal" | "spansh" | "edexo-api";
  bio: Bio;
  /** Body keys mapped already (journal), and whether the commander's scans were the first. */
  mapped?: (key: string) => boolean;
  firstDiscovered?: (r: ExplorationScanRecord) => boolean;
  totalBodies: number | null;
  minDssCr: number;
  /** A bio body's expected value it must reach to be a stop (0: every one), and CODEX bodies under it with the switch. */
  bioMinCr?: number;
  codexOn?: boolean;
  /** Stops the commander skipped: the route is planned without them. */
  skip?: ReadonlySet<number>;
  /** Body ids known only from EDSM / Spansh (others discovered them; the commander has not scanned them). */
  others?: ReadonlySet<number>;
  /** What the commander's own scans here sell for now; null for a system not in the journals. */
  currentCr?: number | null;
  /** The body the ship is at, in this system: the route starts there instead of the arrival star. */
  hereId?: number | null;
  atMs: number;
  /** The work times learnt from his journals (server/scanPace.ts); the defaults without. */
  work?: ScanWorkModel;
  /** What the journal saw done in this system since arriving (the current system only, else left out): for his pace. */
  done?: readonly ScanDone[];
  /** A gas giant's cloud colours read from the game, by body key (giantScans.ts). */
  giantColours?: GreenGiantPictures["coloursOf"];
}

/** The body the ship is at when `addr` is the current system (GameStateStore.currentBodyKey), else null. */
export function shipBodyIn(store: GameStateStore, addr: number): number | null {
  const key = store.currentBodyKey;
  const prefix = `${addr}:`;
  if (addr !== store.currentSystemAddress || !key?.startsWith(prefix)) return null;
  const id = Number(key.slice(prefix.length));
  return Number.isInteger(id) ? id : null;
}

/**
 * The system's brightest star (radius² × T⁴, shared/gasGiantLook.ts brightestStar): the System map tints gas giants by
 * the same star, and so does the route's predicted look (review 2026-12-10: the two picked differently).
 */
function mainStarOfRecords(records: ScanRouteInput["records"]): { starType: string; subclass: number | null } | null {
  const best = brightestStar(records.filter((r) => !r.isSynthetic && !!r.starType && explorationRecordIsStellar(r)));
  return best?.starType ? { starType: best.starType, subclass: best.subclass ?? null } : null;
}

/** A star's belts with known edges, on both of the view's scales; `depth` is the star's own (its belts are one down). */
function viewBelts(r: ExplorationScanRecord, clusters: ReadonlyMap<string, number> | undefined, depth: number): ScanRouteBeltDTO[] {
  return starBelts(r.belts ?? [], clusters).flatMap((b) => {
    if (!b.innerRadM || !b.outerRadM) return [];
    const ls: [number, number] = [b.innerRadM / METRES_PER_LS, b.outerRadM / METRES_PER_LS];
    return [{ ...b, ls, view: [viewLength(ls[0], depth + 1), viewLength(ls[1], depth + 1)] as [number, number] }];
  });
}

/** The view from records: positions, values, targets and the route. Pure, for tests. */
export function buildScanRoute(input: ScanRouteInput): ScanRouteDTO {
  const { records, bio, minDssCr, atMs } = input;
  const bioMinCr = input.bioMinCr ?? 0;
  const codexOn = input.codexOn ?? false;
  // The header's totals: every body scanned, every planet mapped in place of its scan, and the honk with them.
  let scanCr = 0;
  let mappedCr = 0;
  const honk: HonkBody[] = [];
  let arrivalFd: boolean | null = null;
  const positions = systemPositions(records, atMs);
  const depths = new Map<number, number>();
  const view = systemViewPositions(records, atMs, depths);
  const clusters = beltClusters(records);
  const name = input.name || records.find((r) => r.starSystem)?.starSystem || `System ${input.addr}`;
  const bodies: ScanRouteBodyDTO[] = [];
  let startId: number | null = null;
  for (const r of records) {
    if (r.isSynthetic || r.isBarycentreJournal || isBelt(r)) continue;
    const star = explorationRecordIsStellar(r) && !!r.starType;
    if (!star && !r.planetClass) continue;
    const pos = positions.get(r.bodyId) ?? { x: 0, y: 0, z: 0 };
    const fd = input.firstDiscovered?.(r) ?? false;
    const key = bodyKey(r.systemAddress, r.bodyId);
    const mapped = input.mapped?.(key) ?? false;
    let fssCr: number;
    let dssCr: number | null = null;
    if (star) fssCr = starScanValueCredits(r.stellarMass ?? 1, r.starType, fd).value;
    else {
      // First mapper while nobody has mapped it (the scan's WasMapped false).
      const v = bodyScanValueCredits(r.planetClass, isTerraformableState(r.terraformState), r.massEM ?? 1, fd, r.wasMapped === false && input.source === "journal");
      fssCr = v.fss;
      dssCr = v.dssMapped;
    }
    scanCr += fssCr;
    mappedCr += dssCr ?? fssCr;
    if (star && !((r.distanceFromArrivalLs ?? 0) > 0)) arrivalFd = fd;
    else
      honk.push(
        star
          ? { kind: "star", stellarMass: r.stellarMass ?? 1, starType: r.starType }
          : { kind: "planet", planetClass: r.planetClass, terraformable: isTerraformableState(r.terraformState), massEM: r.massEM ?? 1 },
      );
    const b = bio.get(r.bodyId);
    const belts = star ? viewBelts(r, clusters.get(r.bodyId), depths.get(r.bodyId) ?? 0) : [];
    const colours = /giant/i.test(r.planetClass ?? "") ? input.giantColours?.(key) : null;
    const dssTarget = !star && !mapped && (dssCr ?? 0) >= minDssCr;
    const bioLeft = !!b && (b.signals ?? 0) > 0 && b.left;
    const bioTarget = bioLeft && (b!.cr ?? 0) >= bioMinCr;
    // Under the bio minimum, a body with a CODEX entry still goes when the switch is on (owner, 2026-10-31).
    const codexTarget = !bioTarget && codexOn && bioLeft && (b?.codexNew ?? 0) > 0;
    if (star && (r.distanceFromArrivalLs === 0 || (startId == null && r.bodyId === 0))) startId = r.bodyId;
    bodies.push({
      id: r.bodyId,
      name: r.bodyName,
      short: shortBodyName(r.bodyName, name),
      kind: star ? "star" : "planet",
      cls: star ? (r.starType ?? null) : (r.planetClass ?? null),
      tag: star ? null : notableTagForRecord(r),
      pos,
      viewPos: view.get(r.bodyId) ?? { x: 0, y: 0, z: 0 },
      ringCentre: (() => {
        const pid = parentIds(r.parents)[0];
        return pid != null ? (view.get(pid) ?? null) : null;
      })(),
      parentPos: (() => {
        const pid = parentIds(r.parents)[0];
        return pid != null ? (positions.get(pid) ?? null) : null;
      })(),
      parentId: parentIds(r.parents)[0] ?? null,
      moon: Array.isArray(r.parents) && r.parents.some((p) => !!p && typeof p === "object" && "Planet" in (p as object)),
      orbitLs: r.semiMajorAxis ? r.semiMajorAxis / METRES_PER_LS : null,
      radiusKm: r.radius ? r.radius / 1000 : null,
      tempK: r.surfaceTemperature ?? null,
      ...(star && r.ageMy != null ? { ageMy: r.ageMy } : {}),
      ...(star && r.rotationPeriod != null ? { rotationS: r.rotationPeriod } : {}),
      ...(belts.length ? { belts } : {}),
      ...(!star && r.edsmHydrated && !r.tempPrecise ? { edsmTemp: true } : {}),
      massEM: star ? null : (r.massEM ?? null),
      ...(colours ? { giantColours: colours } : {}),
      fssCr,
      dssCr,
      mapped,
      bioSignals: b?.signals ?? null,
      bioCr: b?.cr ?? null,
      target: dssTarget && (bioTarget || codexTarget) ? "both" : dssTarget ? "dss" : bioTarget ? "bio" : codexTarget ? "codex" : null,
      codexNew: b?.codexNew ?? 0,
      codexFirst: b?.codexFirst ?? 0,
      others: input.others?.has(r.bodyId) ?? false,
      group: planetarySystemOf(shortBodyName(r.bodyName, name)),
      speciesLeft: b?.speciesLeft ?? null,
    });
  }
  // No arrival star in the records: the first star, else the root.
  if (startId == null) startId = bodies.find((b) => b.kind === "star")?.id ?? null;
  // The ship at a body here (owner, 2026-11-01: "the start of the route is from that body, onward"); a station, ring
  // or belt the ship is at is no body here, and the arrival star stays.
  const startShip = input.hereId != null && input.hereId !== startId && bodies.some((b) => b.id === input.hereId);
  if (startShip) startId = input.hereId!;
  const start = (startId != null ? bodies.find((b) => b.id === startId)?.pos : null) ?? { x: 0, y: 0, z: 0 };
  // The body the ship is at stays a stop while it still is one (the first, at no distance): its work is not done.
  const targets = bodies.filter((b) => b.target && !input.skip?.has(b.id));
  const skipped = bodies.filter((b) => b.target && input.skip?.has(b.id)).map((b) => b.id);
  const route = shortestScanRoute(start, targets.map((b) => ({ item: b.id, pos: b.pos, group: b.group })));
  const total = input.totalBodies;
  // The minutes: supercruise to each stop and the work there; his pace in this system so far (scanRouteTime.ts).
  const work = input.work ?? DEFAULT_WORK;
  const legS: number[] = [];
  const workS: number[] = [];
  let from = start;
  const byId = new Map(bodies.map((x) => [x.id, x]));
  for (const s of route.order) {
    const b = byId.get(s.item)!;
    legS.push(Math.round(legSeconds(from, b.pos)));
    workS.push(Math.round(stopWorkSeconds(b.target, b.speciesLeft ?? null, work)));
    from = b.pos;
  }
  const travelS = legS.reduce((a, x) => a + x, 0);
  const workTotalS = workS.reduce((a, x) => a + x, 0);
  const pace = input.done?.length ? paceOf(input.done, (id) => positions.get(id), work) : null;
  const doneHere = input.done ? new Set(input.done.map((x) => x.bodyId)).size : null;
  return {
    addr: String(input.addr),
    name,
    source: input.source,
    state: "ok",
    atMs,
    minDssCr,
    bioMinCr,
    codexOn,
    totals: {
      scanCr: Math.round(scanCr + (arrivalFd != null ? systemHonkCredits(honk, arrivalFd) : 0)),
      mappedCr: Math.round(mappedCr + (arrivalFd != null ? systemHonkCredits(honk, arrivalFd) : 0)),
      currentCr: input.currentCr ?? null,
      codexNew: bodies.reduce((a, x) => a + x.codexNew, 0),
      codexFirst: bodies.reduce((a, x) => a + x.codexFirst, 0),
    },
    startId,
    startShip,
    mainStar: mainStarOfRecords(records),
    systemAddress: input.addr,
    bodies,
    route: { order: route.order.map((s) => s.item), totalLs: route.totalLs },
    ...(skipped.length ? { skipped } : {}),
    bodyCount: { known: bodies.length, total, missing: total != null ? Math.max(0, total - bodies.length) : 0 },
    routeDssCr: targets.reduce((a, b) => a + (b.target === "dss" || b.target === "both" ? (b.dssCr ?? 0) : 0), 0),
    routeBioCr: targets.reduce((a, b) => a + (b.target === "bio" || b.target === "both" || b.target === "codex" ? (b.bioCr ?? 0) : 0), 0),
    time: { legS, workS, travelS, workTotalS, totalS: travelS + workTotalS, model: work, pace, doneHere },
  };
}

/**
 * A route system the journals know (one he has been to, or EDSM filled in): its worth from his own records, as the
 * route lists and the map's panel show a Spansh system's (routeSystemValues.ts), at 1×. Null when the journals have
 * nothing of it.
 */
export function journalSystemValues(store: GameStateStore, addr: number, name: string): RouteSystemValuesDTO | null {
  const records = explorationRecordsForSystem(store, addr);
  if (!records.length || records[0] === store.remoteSystems.get(addr)?.records[0]) return null;
  const scan = systemScanValues(records);
  const db = getCachedSpeciesDatabase();
  const prices = getCachedPrices();
  const names = new Map(records.map((r) => [r.bodyId, r.bodyName]));
  const bio = new Map<number, Pick<RouteSystemBodyDTO, "bioSignals" | "bioCr" | "species" | "codexNew" | "codexFirst">>();
  const compute = addr === store.currentSystemAddress ? computeBody : computeBodyUncached;
  for (const state of store.bioBodiesInSystem(addr)) {
    const computed = compute(state, db, prices, store);
    const row = bodyExpectedValue(computed);
    const species = computed.matches
      .filter((m) => !m.unlikely)
      .map((m) => ({
        name: m.entry.displayName,
        cr: m.priceCredits ?? null,
        chancePct: typeof m.presenceProbabilityPercent === "number" ? Math.round(m.presenceProbabilityPercent) : null,
        logged: m.loggedBy === "you" || m.loggedBy === "others",
      }))
      .sort((a, b) => Number(b.logged) - Number(a.logged) || (b.chancePct ?? -1) - (a.chancePct ?? -1))
      .slice(0, 4);
    bio.set(state.bodyId, {
      bioSignals: state.biologicalSignals ?? null,
      bioCr: row?.expectedCredits ?? null,
      species,
      ...likelyCodex(computed.matches),
    });
  }
  const bodies: RouteSystemBodyDTO[] = [];
  for (const id of new Set([...scan.bodies.keys(), ...bio.keys()])) {
    const s = scan.bodies.get(id);
    const b = bio.get(id);
    if (!s?.tag && !b) continue;
    bodies.push({
      name: names.get(id) ?? `Body ${id}`,
      tag: s?.tag ?? null,
      fssCr: s?.fss ?? 0,
      dssCr: s?.dss ?? null,
      bioSignals: b?.bioSignals ?? null,
      bioCr: b?.bioCr ?? null,
      species: b?.species ?? [],
      codexNew: b?.codexNew ?? 0,
      codexFirst: b?.codexFirst ?? 0,
    });
  }
  const worth = (x: RouteSystemBodyDTO) => (x.tag ? (x.dssCr ?? 0) : 0) + (x.bioCr ?? 0);
  bodies.sort((a, b) => worth(b) - worth(a));
  const total = store.systemBodyCount(addr);
  const contents = systemContents(records);
  return {
    addr: String(addr),
    name: name || records.find((r) => r.starSystem)?.starSystem || `System ${addr}`,
    state: "ok",
    source: "journal",
    bodyCount: scan.bodies.size,
    bodyTotal: total,
    missing: total != null ? Math.max(0, total - scan.bodies.size) : 0,
    fssCr: scan.fssCr,
    dssCr: scan.dssCr,
    dssBodies: scan.dssBodies,
    totalCr: scan.totalCr,
    bioCr: bodies.reduce((a, x) => a + (x.bioCr ?? 0), 0),
    codexNew: bodies.reduce((a, x) => a + x.codexNew, 0),
    codexFirst: bodies.reduce((a, x) => a + x.codexFirst, 0),
    bodies,
    ...(contents ? { contents } : {}),
    fetchedAt: null,
  };
}

/** The route's settings: the DSS minimum, the bio minimum, the codex switch, the skipped stops; the timing (server/scanPace.ts). */
export interface ScanRouteOptions {
  minDssCr: number;
  bioMinCr: number;
  codexOn: boolean;
  /** Stops the commander skipped. */
  skip?: ReadonlySet<number>;
  work?: ScanWorkModel;
  done?: readonly ScanDone[];
  giantColours?: GreenGiantPictures["coloursOf"];
}

/**
 * A system in the journals: its records, the commander's values, its honk's count. Null when there are none. The
 * bodies his scans lack are filled in from EDSM's and Spansh's (`others`, owner 2026-10-31: "Scan value should also
 * detect non-FSS-ed planets if they were previously discovered"): placed, valued at the base rate (others discovered
 * them), counted in the totals, marked as not scanned by him; his own record wins for a body both have.
 */
export function journalScanRoute(
  store: GameStateStore,
  addr: number,
  name: string,
  opts: ScanRouteOptions,
  atMs: number,
  spansh: RemoteSystemRecord | null = null,
  /** The body the ship is at, when the caller knows better than the journal (the netlog's last near body). */
  hereId?: number | null,
): ScanRouteDTO | null {
  const own = explorationRecordsForSystem(store, addr);
  // A Spansh lookup's records (the map's last resort) are the other path: here only own scans and EDSM's.
  if (!own.length || own[0] === store.remoteSystems.get(addr)?.records[0]) return null;
  const records = [...own];
  const have = new Set(own.map((r) => r.bodyId));
  const others = new Set<number>();
  const prefix = `${addr}:`;
  const edsm = [...store.edsmExplorationByKey].filter(([k]) => k.startsWith(prefix)).map(([, r]) => r);
  for (const r of [...edsm, ...(spansh?.records ?? [])]) {
    if (have.has(r.bodyId)) continue;
    have.add(r.bodyId);
    records.push(r);
    if (!r.isBarycentreJournal) others.add(r.bodyId);
  }
  const bio = journalBio(store, addr);
  if (spansh && others.size)
    for (const [id, b] of spanshBio(store, spansh)) if (others.has(id) && !bio.has(id)) bio.set(id, b);
  return buildScanRoute({
    addr,
    name,
    records,
    source: "journal",
    bio,
    mapped: (k) => store.dssMappedBodyKeys.has(k),
    firstDiscovered: (r) => !r.edsmHydrated && commanderFirstDiscoveredBody(addr, r.wasDiscovered),
    totalBodies: store.systemBodyCount(addr) ?? spansh?.bodyCount ?? null,
    ...opts,
    others,
    currentCr: explorationDataValueBreakdown(store, addr).totalCredits,
    hereId: hereId !== undefined ? hereId : shipBodyIn(store, addr),
    atMs,
  });
}

/** A route system from Spansh, at the base rate. */
export function spanshScanRoute(
  store: GameStateStore,
  sys: RemoteSystemRecord,
  opts: ScanRouteOptions,
  atMs: number,
  hereId?: number | null,
): ScanRouteDTO {
  return buildScanRoute({
    addr: sys.systemAddress,
    name: sys.starSystem,
    records: sys.records,
    source: sys.source === "edexo-api" ? "edexo-api" : "spansh",
    bio: spanshBio(store, sys),
    totalBodies: sys.bodyCount ?? null,
    ...opts,
    hereId: hereId !== undefined ? hereId : shipBodyIn(store, sys.systemAddress),
    atMs,
  });
}
