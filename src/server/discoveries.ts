/**
 * Everything the commander has scanned, as three searchable tables.
 *
 * "My discoveries" has always shown what he confirmed on foot — 373 rows of certainty, and a tiny
 * fraction of where he has actually been. The journals hold the rest: every star, every body, every
 * system he ever honked, with the physics already merged. None of it was reachable.
 *
 * ## Why a request rather than the snapshot
 *
 * The store holds ~14,000 scanned bodies. Putting that on the websocket snapshot would send it on
 * every tick, to pay for a panel that is closed almost all of the time. So it is built on demand,
 * the way the feeder status is, and the cost lands on opening the panel.
 *
 * ## Value, and the two kinds of number in here
 *
 * **Estimated** is what the app thinks a body is worth — `explorationValue.ts`'s model, the same one
 * the system map prices with. **Sold** is what the commander was actually paid, from the journal's
 * own sale events. They are different claims and are never added together or silently swapped: a
 * system he has sold reads its real payment, one he is holding reads an estimate, and the row says
 * which. Exploration sales are apportioned across a batch by body count (see
 * `GameStateStore.soldExplorationBySystem`); exobiology sales are exact.
 *
 * ## What counts as "scanned"
 *
 * A row exists for every body with a journal `Scan`, including bodies whose cartographic data has
 * been sold — `soldExplorationScans` keeps the physics precisely so history does not vanish when he
 * cashes in. Value on those rows is the sale, not an estimate, because the estimate no longer
 * applies to anything he can sell again.
 */
import { bodyFeatures, directParent, type BodyFeatureKey } from "../shared/bodyFeatures.js";
import { almostTouching, knownTwinsOf, sharedPositions, type StarOrbit } from "../shared/closeStars.js";
import { greenGiantForRecord, greenMarkToAsk, type GreenGiantSources } from "./greenGiants.js";
import type {
  BodyExoState,
  DiscoveriesDTO,
  DiscoveryBodyRow,
  DiscoveryStarRow,
  DiscoverySystemRow,
  ExplorationScanRecord,
} from "../shared/types.js";
import type { GameStateStore } from "./gameState.js";
import {
  bodyScanValueCredits,
  starScanValueCredits,
  systemHonkCredits,
  type HonkBody,
} from "./explorationValue.js";
import { regionForSystem } from "./regionMapData.js";
import { journalSurfaceGravityToG, SOLAR_RADIUS_METERS } from "../shared/journalPhysics.js";
import { commanderFirstDiscoveredBody } from "./developerPopulatedSystems.js";
import { isTerraformableState } from "../shared/terraformState.js";
import { bodyKey } from "../shared/bodyKey.js";
import { footOrganicLocks } from "./organicLocks.js";
import { lookupPriceStrict, type PriceIndex } from "./priceList.js";
import type { BacklogBodyRange } from "./firstDiscoveryBacklog.js";

/**
 * Radii are reported against the Sun and the Earth, never in kilometres.
 *
 * That is how the game shows them, and kilometres carry a second problem: Elite has a km/miles
 * setting, so a column in kilometres is one the commander has to convert depending on how his game
 * is configured. A ratio has no such setting.
 */
const SOLAR_RADIUS_M = SOLAR_RADIUS_METERS;
const EARTH_RADIUS_M = 6_371_000;

/** Metres to a ratio of some reference radius, or null when the scan carried none. */
function radiusIn(metres: number | undefined, reference: number): number | null {
  return metres != null && Number.isFinite(metres) ? metres / reference : null;
}

/** Earth gravities, from whichever unit the record carries. */
function gravityG(rec: ExplorationScanRecord): number | null {
  const g = rec.surfaceGravity;
  if (g == null || !Number.isFinite(g)) return null;
  return journalSurfaceGravityToG(g);
}

/**
 * Is this body one the commander could walk on?
 *
 * `landable` is the journal's own flag and the only honest answer; a missing flag is not a "no",
 * which is why this returns a tri-state rather than a boolean.
 */
function landable(rec: ExplorationScanRecord): boolean | null {
  return typeof rec.landable === "boolean" ? rec.landable : null;
}

/** `Earthlike body` -> `Earth-like`, and the rest left as the journal writes them. */
function prettyClass(planetClass: string | undefined): string {
  const s = (planetClass ?? "").trim();
  if (!s) return "";
  return /^earth-?like/i.test(s) ? "Earth-like world" : s;
}

/**
 * The species the commander has actually confirmed on this body.
 *
 * From the body's own organic locks rather than from the foot catalog, because the locks are what
 * the panel everywhere else in the app treats as proof.
 */
export function confirmedOn(b: Pick<BodyExoState, "organicGenusLocks" | "confirmedVariants"> | undefined): string[] {
  if (!b) return [];
  const out = new Set<string>();
  for (const lock of b.organicGenusLocks ?? []) {
    if (lock.fromSibling) continue; // a sibling moon's species, a hint here, not a find
    const label = (lock.speciesLocalised || lock.genusLocalised || "").trim();
    if (label) out.add(label);
  }
  for (const v of b.confirmedVariants ?? []) {
    const label = String(v ?? "").trim();
    if (label) out.add(label);
  }
  return [...out].sort();
}

/** What My discoveries prices biology with (GitHub issue 3): the price list and the backlog's unworked ranges. */
export interface DiscoveriesExo {
  prices: PriceIndex;
  ranges: ReadonlyMap<string, BacklogBodyRange>;
}

/**
 * A body's biology, floor and ceiling: the species he scanned on foot there (x5 with his first footfall) once he
 * worked it, else the backlog's range for its signals. Null with neither.
 */
export function bodyExobio(
  b: Pick<BodyExoState, "organicGenusLocks"> | undefined,
  key: string,
  firstFootfall: boolean,
  exo: DiscoveriesExo,
): { minCr: number; maxCr: number; basis: "found" | "estimate" } | null {
  const foot = footOrganicLocks(b?.organicGenusLocks);
  if (foot.length) {
    const mult = firstFootfall ? 5 : 1;
    let cr = 0;
    const seen = new Set<string>();
    for (const l of foot) {
      const name = (l.speciesLocalised || "").trim();
      if (!name || seen.has(name.toLowerCase())) continue;
      seen.add(name.toLowerCase());
      const p = lookupPriceStrict(exo.prices, name, l.speciesSymbol || name);
      if (p != null && Number.isFinite(p) && p > 0) cr += p * mult;
    }
    return cr > 0 ? { minCr: Math.round(cr), maxCr: Math.round(cr), basis: "found" } : null;
  }
  const r = exo.ranges.get(key);
  return r ? { minCr: r.minCr, maxCr: r.maxCr, basis: "estimate" } : null;
}

export function buildDiscoveries(
  store: GameStateStore,
  projectRoot: string,
  /** The commander's green gas giant calls and EDAstro's K10 systems (server/greenGiants.ts). */
  green?: Omit<GreenGiantSources, "greenCodexBodies" | "k10Systems">,
  /**
   * One list only (1.4.4 plan §1a: My discoveries asks for the tab it shows): the others come back empty and their
   * rows, features and green giant checks are not built. The system counters every list relies on are kept.
   */
  only?: "systems" | "bodies" | "stars",
  /** Biology prices (GitHub issue 3); without it every exobiology field reads none. */
  exo?: DiscoveriesExo,
): DiscoveriesDTO {
  const wantSystems = !only || only === "systems";
  const wantBodies = !only || only === "bodies";
  const wantStars = !only || only === "stars";
  const greenSrc: GreenGiantSources = {
    marks: { get: () => null },
    ...green,
    greenCodexBodies: store.greenCodexBodies,
    k10Systems: store.k10Systems,
  };
  /* Physics first: a sold system still has its bodies, it just has no price left. */
  const sold = store.soldExplorationScans;
  const scanOf = (key: string) => store.explorationScans.get(key) ?? sold.get(key) ?? null;
  // One system unpacked at a time (packedSoldScans.ts). A body scanned again after the sale is its live scan.
  const scans = function* (): Generator<[string, ExplorationScanRecord]> {
    for (const addr of sold.systemAddresses())
      for (const r of sold.inSystem(addr)) {
        const key = bodyKey(addr, r.bodyId);
        yield [key, store.explorationScans.get(key) ?? r];
      }
    for (const [key, r] of store.explorationScans) if (!sold.has(key)) yield [key, r];
  };

  const stars: DiscoveryStarRow[] = [];
  // Each system's stars with their orbits, for "Almost touching" (shared/closeStars.ts).
  const orbits = new Map<number, (StarOrbit & { row: DiscoveryStarRow })[]>();
  const bodies: DiscoveryBodyRow[] = [];
  /** systemAddress -> accumulating row. */
  const systems = new Map<number, DiscoverySystemRow>();

  const systemRow = (addr: number, name: string): DiscoverySystemRow => {
    let row = systems.get(addr);
    if (!row) {
      const pos = store.systemPositions.get(addr);
      row = {
        systemAddress: addr,
        name,
        region: pos ? regionForSystem(projectRoot, pos.x, pos.y, pos.z) : null,
        x: pos?.x ?? null,
        y: pos?.y ?? null,
        z: pos?.z ?? null,
        stars: 0,
        bodies: 0,
        landables: 0,
        terraformables: 0,
        earthLikes: 0,
        waterWorlds: 0,
        ammoniaWorlds: 0,
        bioBodies: 0,
        bioSignals: 0,
        speciesConfirmed: 0,
        firstDiscoveries: 0,
        // The game's own answer, straight from the main star. `false` means nobody had been here.
        // Not in a system Frontier populated, whatever the star says (commanderDiscoveredSystem).
        firstDiscoveredSystem: store.commanderDiscoveredSystem(addr),
        firstFootfalls: 0,
        dssMapped: 0,
        primaryStarType: null,
        estimatedCredits: 0,
        soldExplorationCredits: null,
        soldExobiologyCredits: null,
        exobioMinCr: 0,
        exobioMaxCr: 0,
        exobioEstimated: false,
        fullyScanned: store.fssAllBodiesCompleteSystems.has(addr),
        firstVisit: null,
        lastVisit: null,
      };
      systems.set(addr, row);
    }
    return row;
  };

  // The Feature filter on the Systems tab: a system has a feature when any body or star of it has.
  const addFeatureKeys = (row: DiscoverySystemRow, hits: readonly { key: BodyFeatureKey }[]) => {
    if (!hits.length) return;
    const set = new Set(row.featureKeys ?? []);
    for (const h of hits) set.add(h.key);
    row.featureKeys = [...set];
  };

  // Every system he has been to gets a row, even one he flew through without scanning — the absence
  // of scans is itself an answer to "where have I not looked".
  for (const [addr, name] of store.visitedSystems) systemRow(addr, name);

  // The honk, carried by each system's arrival star as the game's map shows it (explorationValue.ts):
  // the other bodies per system, and the arrival star's row and first-discovery flag.
  const honk = new Map<
    number,
    { bodies: HonkBody[]; arrival: boolean; arrivalRow: DiscoveryStarRow | null; arrivalFd: boolean }
  >();
  const honkOf = (addr: number) => {
    let h = honk.get(addr);
    if (!h) honk.set(addr, (h = { bodies: [], arrival: false, arrivalRow: null, arrivalFd: false }));
    return h;
  };

  for (const [key, rec] of scans()) {
    const addr = rec.systemAddress;
    const sys = systemRow(addr, rec.starSystem || String(addr));
    const b = store.bodies.life(key);
    const at = rec.updatedAt || "";
    if (at && (!sys.firstVisit || at < sys.firstVisit)) sys.firstVisit = at;
    if (at && (!sys.lastVisit || at > sys.lastVisit)) sys.lastVisit = at;

    const firstDiscoverer = commanderFirstDiscoveredBody(addr, rec.wasDiscovered);
    /*
      The system's own verdict, carried onto each row so the Bodies and Stars tabs can ask the same
      question the Systems tab asks. Read from the store rather than recomputed: `gameState` decides
      it on the arrival star and that is the only definition the game itself uses.
    */
    const firstDiscoveredSystem = store.commanderDiscoveredSystem(addr);
    if (firstDiscoverer) sys.firstDiscoveries += 1;

    if (rec.starType?.trim()) {
      const mass = Number(rec.stellarMass);
      const v = starScanValueCredits(Number.isFinite(mass) ? mass : 0, rec.starType, firstDiscoverer);
      sys.stars += 1;
      sys.estimatedCredits += v.value;
      // The arrival star is body 0 in almost every system, and is what a commander means by "the
      // star" when filtering a system list.
      if (sys.primaryStarType == null || rec.bodyId === 0) sys.primaryStarType = rec.starType;
      const sp = directParent(rec.parents);
      const starHits =
        wantStars || wantSystems
          ? bodyFeatures(rec, sp && sp.kind !== "Null" ? scanOf(bodyKey(addr, sp.id)) : null)
          : [];
      addFeatureKeys(sys, starHits);
      const arrivalStar = !((rec.distanceFromArrivalLs ?? 0) > 0);
      if (!wantStars) {
        if (arrivalStar) {
          const h = honkOf(addr);
          h.arrival = true;
          h.arrivalFd = firstDiscoverer;
        } else honkOf(addr).bodies.push({ kind: "star", stellarMass: rec.stellarMass ?? 1, starType: rec.starType });
        continue;
      }
      stars.push({
        key,
        ...(starHits.length
          ? { features: starHits.map((f) => f.label), featureKeys: starHits.map((f) => f.key) }
          : {}),
        systemAddress: addr,
        system: sys.name,
        region: sys.region,
        bodyName: rec.bodyName,
        starType: rec.starType,
        subclass: rec.subclass ?? null,
        luminosity: rec.luminosity ?? null,
        solarMasses: Number.isFinite(mass) ? mass : null,
        radiusSolar: radiusIn(rec.radius, SOLAR_RADIUS_M),
        surfaceTemperatureK: rec.surfaceTemperature ?? null,
        distanceLs: rec.distanceFromArrivalLs ?? null,
        firstDiscoverer,
        firstDiscoveredSystem,
        estimatedCredits: Math.round(v.value),
        scannedAt: at || null,
      });
      const row = stars[stars.length - 1]!;
      const list = orbits.get(addr) ?? orbits.set(addr, []).get(addr)!;
      list.push({
        key,
        row,
        name: rec.bodyName,
        barycentre: sp?.kind === "Null" ? sp.id : null,
        semiMajorAxisM: rec.semiMajorAxis ?? null,
        eccentricity: rec.eccentricity ?? null,
        radiusM: rec.radius ?? null,
      });
      if (arrivalStar) {
        const h = honkOf(addr);
        h.arrival = true;
        h.arrivalRow = stars[stars.length - 1]!;
        h.arrivalFd = firstDiscoverer;
      } else {
        honkOf(addr).bodies.push({
          kind: "star",
          // A missing mass reads 1, as Data value and the system map read it (one honk everywhere).
          stellarMass: rec.stellarMass ?? 1,
          starType: rec.starType,
        });
      }
      continue;
    }

    const planetClass = rec.planetClass?.trim();
    if (!planetClass) continue;

    const terraformable = isTerraformableState(rec.terraformState);
    const massEM = Number(rec.massEM);
    const firstMapper = store.dssFirstMapperEligibleByBodyKey.get(key) === true;
    const dssComplete = store.dssMappedBodyKeys.has(key);
    const v = bodyScanValueCredits(
      planetClass,
      terraformable,
      Number.isFinite(massEM) ? massEM : 0,
      firstDiscoverer,
      firstMapper,
      true,
      store.dssMappingEfficientByBodyKey.get(key) === true,
    );
    const estimated = dssComplete ? v.dssMapped : v.fss;
    honkOf(addr).bodies.push({
      kind: "planet",
      planetClass,
      terraformable,
      massEM: rec.massEM ?? 1,
    });
    const species = confirmedOn(b);
    const signals = b?.biologicalSignals ?? null;
    const isLandable = landable(rec);
    const footfall = store.firstFootfallBodies.has(key);

    sys.bodies += 1;
    sys.estimatedCredits += estimated;
    if (isLandable) sys.landables += 1;
    if (terraformable) sys.terraformables += 1;
    if (/earth-?like/i.test(planetClass)) sys.earthLikes += 1;
    if (/^water world/i.test(planetClass)) sys.waterWorlds += 1;
    if (/^ammonia world/i.test(planetClass)) sys.ammoniaWorlds += 1;
    if (signals && signals > 0) {
      sys.bioBodies += 1;
      sys.bioSignals += signals;
    }
    sys.speciesConfirmed += species.length;
    if (dssComplete) sys.dssMapped += 1;
    if (footfall) sys.firstFootfalls += 1;
    const bio = exo && signals && signals > 0 ? bodyExobio(b, key, footfall, exo) : null;
    if (bio) {
      sys.exobioMinCr += bio.minCr;
      sys.exobioMaxCr += bio.maxCr;
      if (bio.basis === "estimate") sys.exobioEstimated = true;
    }

    if (!wantBodies && !wantSystems) continue;
    const dp = directParent(rec.parents);
    const parentRec = dp && dp.kind !== "Null" ? scanOf(bodyKey(addr, dp.id)) : null;
    const hits = bodyFeatures(rec, parentRec);
    if (!wantBodies) {
      addFeatureKeys(sys, hits);
      continue;
    }
    const features = hits.map((f) => f.label);
    const greenGiant = greenGiantForRecord(rec, greenSrc);
    const askMark = greenMarkToAsk(rec, greenGiant, greenSrc);
    addFeatureKeys(sys, hits);
    bodies.push({
      key,
      ...(hits.length ? { featureKeys: [...new Set(hits.map((f) => f.key))] } : {}),
      greenGiant,
      ...(askMark !== undefined ? { greenMark: askMark } : {}),
      ...(features.length ? { features } : {}),
      systemAddress: addr,
      system: sys.name,
      region: sys.region,
      bodyName: rec.bodyName,
      planetClass: prettyClass(planetClass),
      atmosphere: rec.atmosphereType?.trim() || null,
      volcanism: rec.volcanism?.trim() || null,
      terraformState: rec.terraformState?.trim() || null,
      landable: isLandable,
      gravityG: gravityG(rec),
      surfaceTemperatureK: rec.surfaceTemperature ?? null,
      radiusEarth: radiusIn(rec.radius, EARTH_RADIUS_M),
      massEM: Number.isFinite(massEM) ? massEM : null,
      distanceLs: rec.distanceFromArrivalLs ?? null,
      bioSignals: signals,
      speciesConfirmed: species,
      dssMapped: dssComplete,
      firstDiscoverer,
      firstDiscoveredSystem,
      firstFootfall: footfall,
      estimatedCredits: Math.round(estimated),
      exobioMinCr: bio?.minCr ?? null,
      exobioMaxCr: bio?.maxCr ?? null,
      exobioBasis: bio?.basis ?? null,
      scannedAt: at || null,
    });
  }

  for (const [addr, tally] of store.soldExplorationBySystem) {
    const row = systems.get(addr);
    if (row) row.soldExplorationCredits = Math.round(tally.credits);
  }
  for (const [addr, tally] of store.soldOrganicBySystem) {
    const row = systems.get(addr);
    if (row) row.soldExobiologyCredits = Math.round(tally.credits);
  }
  for (const [addr, h] of honk) {
    if (!h.arrival) continue;
    const credits = systemHonkCredits(h.bodies, h.arrivalFd);
    if (h.arrivalRow) h.arrivalRow.estimatedCredits += credits;
    const row = systems.get(addr);
    if (row) row.estimatedCredits += credits;
  }
  for (const row of systems.values()) row.estimatedCredits = Math.round(row.estimatedCredits);

  // Stars almost touching their partner, and systems sharing their position (owner 2026-12-02; shared/closeStars.ts).
  for (const list of orbits.values())
    for (const [key, t] of almostTouching(list)) {
      const o = list.find((x) => x.key === key);
      if (o) o.row.touching = t;
    }
  const ownTwins = wantStars
    ? sharedPositions(
        [...store.systemPositions].map(([addr, p]) => [addr, systems.get(addr)?.name ?? String(addr), p] as [number, string, typeof p]),
      )
    : new Map<number, string[]>();
  for (const r of stars) {
    const others = [...new Set([...knownTwinsOf(r.systemAddress), ...(ownTwins.get(r.systemAddress) ?? [])])];
    if (others.length) r.sharedPosition = others;
  }

  return {
    generatedAt: new Date().toISOString(),
    systems: wantSystems ? [...systems.values()] : [],
    bodies,
    stars,
  };
}
