import { bodyFeatures, directParent } from "../shared/bodyFeatures.js";
import { greenGiantForRecord, greenMarkToAsk } from "./greenGiants.js";
import { notableOptions } from "./notableOptions.js";
import { customRuleHits } from "../shared/customBodyRules.js";
import type {
  ExplorationScanRecord,
  MapRingDTO,
  ScanRing,
  SpeciesDatabase,
  SystemMapBodyDetailDTO,
  SystemMapNodeDTO,
  SystemMapSnapshot,
} from "../shared/types.js";
import { estimateSurfaceTemperatureRange } from "./surfaceTemperatureRange.js";
import { shortBodyLabel } from "../shared/systemMapLabels.js";
import { formatFullSpectralNotation, spectralDiscGlyph } from "../shared/spectralNotation.js";
import type { GameStateStore } from "./gameState.js";
import {
  bodyScanValueCredits,
  referenceFssAt1EarthMass,
  starScanValueCredits,
  systemHonkCredits,
  type HonkBody,
} from "./explorationValue.js";
import type { SpatialCatalogue } from "../shared/spatialGates.js";
import { estimatedTemperatureRangeForScan } from "./planetTemperature.js";
import { type PriceIndex } from "./priceList.js";
import { allStarParentIds, directParentBodyId, isBarycentreSyntheticBodyId } from "./orbitUtils.js";
import { estimateExplorationJournalDataCreditsForSystem, firstMapperForDssPayout } from "./explorationDataEstimate.js";
import { approximateSystemRoughFssDssTotals } from "./systemRoughValueEstimate.js";
import { mergeExplorationRecordsWithInferredPlaceholders } from "./inferredSystemMapPlaceholders.js";
import { explorationRecordIsStellar } from "./explorationStellar.js";
import { commanderFirstDiscoveredBody } from "./developerPopulatedSystems.js";
import { footfallCertainty } from "../shared/footfallValue.js";
import {
  isBeltClusterRecord,
  isStarOnSystemMap,
  canonicalStarSystemNameForMap,
  buildOrbitChildMapFromJournalChains,
  parentToChildrenFromOrbitChild,
  allIdsInOrbitGraph,
  rootBodyIdsFromOrbitGraph,
  sortChildIdsForSystemMap,
  attachMoonsByParsedDesignation,
  orbitPrimaryKeyFromRecord,
  inferBarycentreDisplayTag,
} from "./systemMapOrbitGraph.js";
import { bodyKey } from "../shared/bodyKey.js";
import {
  bodyHasJournalExoEvidence,
  exoMatchRun,
  maxExoHeuristicPair,
  buildExoPayoutRangeForRecord,
  scanForMatch,
  exoMatchSummaries,
  type ExoMatchRun,
} from "./systemMapExo.js";
import {
  roleForStarType,
  formatCompositionList,
  terraformableFromRecord,
  shortLabel,
  emptyBodyDetail,
  exoValueTierFromHeuristic,
  explorationRecordsForSystem,
  type StarRolesConfig,
} from "./systemMapParts.js";

/** A Scan ring for the map: eRingClass_Icy / _Rocky / _MetalRich / _Metalic (sic) → its class name. */
function mapRing(x: ScanRing): MapRingDTO {
  const c = x.ringClass.replace(/^eRingClass_/i, "").toLowerCase();
  const cls = c === "icy" ? "icy" : c === "rocky" ? "rocky" : c === "metalrich" ? "metalrich" : c === "metalic" || c === "metallic" ? "metallic" : "other";
  return { cls, massMt: x.massMt, innerRadM: x.innerRadM, outerRadM: x.outerRadM };
}
// The parts' public names stay importable from here, as before the split.
export {
  loadStarRolesConfig,
  roleForStarType,
  buildPrimaryStarsHeader,
  countPhysicalBodiesInSystemMapTree,
  explorationRecordsForSystem,
} from "./systemMapParts.js";
export type { StarRolesConfig } from "./systemMapParts.js";
export { exoMarkerBasis, bodyHasJournalExoEvidence, bodyHasExoMarkers } from "./systemMapExo.js";
export type { ExoMarkerBasis, ExoMatchRun } from "./systemMapExo.js";

export function buildSystemMapSnapshot(
  store: GameStateStore,
  focusSystemAddress: number | null,
  db: SpeciesDatabase,
  cfg: StarRolesConfig,
  prices: PriceIndex,
  /**
   * Phase 7 point catalogues, threaded from the caller rather than loaded here.
   *
   * The map's value tiers and its per-body species lists come from the same matcher as the detail
   * panel. Leaving the catalogue out here did not make the map neutral — it made it *disagree*: a
   * body could be coloured rich, and listed as holding Electricae radialem, by a candidate the
   * panel beside it had already demoted for sitting 175 ly from the nearest nebula.
   */
  spatialCatalogue: SpatialCatalogue | null,
  /**
   * The body tab's own pipeline runs from the same snapshot, by body key (plan 1.2.17 Part 3, 2026-10-15): the map
   * ran the whole chain again per body on a first view (~13 % of it). On the owner's history the two agreed on every
   * one of 589 bodies, shown species and chances (docs/perf/map-vs-tab.mts). A body without one runs its own.
   */
  tabRuns?: ReadonlyMap<string, ExoMatchRun>,
): SystemMapSnapshot | null {
  if (focusSystemAddress == null) return null;
  /** Narrowed copy: the closures below lose the null-check on the captured parameter. */
  const focusAddr: number = focusSystemAddress;
  const allRecs = explorationRecordsForSystem(store, focusSystemAddress, { fill: true });
  /*
    Belt clusters are not bodies on the map, but the belt is: the game draws it between the star and
    its first planet. Counted per star from each cluster's `Parents` ({Ring} then {Star}).
  */
  const beltClustersByStar = new Map<number, number>();
  for (const r of allRecs) {
    if (!isBeltClusterRecord(r) || !Array.isArray(r.parents)) continue;
    for (const p of r.parents as Record<string, unknown>[]) {
      const star = p && typeof p === "object" ? p.Star : undefined;
      if (typeof star === "number") {
        beltClustersByStar.set(star, (beltClustersByStar.get(star) ?? 0) + 1);
        break;
      }
    }
  }
  let recs = allRecs.filter((r) => !isBeltClusterRecord(r));
  if (recs.length === 0) return null;

  const starSystemName = canonicalStarSystemNameForMap(recs);
  recs = mergeExplorationRecordsWithInferredPlaceholders(store, focusSystemAddress, recs, starSystemName);

  /** The star a body falls back to when its own orbit cannot be resolved: the one you arrive at. */
  const arrivalStarRecord = recs.find((r) => r.starType && !((r.distanceFromArrivalLs ?? 0) > 0)) ?? null;
  const byId = new Map<number, ExplorationScanRecord>();
  for (const r of recs) byId.set(r.bodyId, r);

  /*
    The honk, shown on the arrival star as the game's own map shows it (explorationValue.ts
    systemHonkCredits): a third of every other scanned body's value, x2.6 when the system is a first.
  */
  const honkBodies: HonkBody[] = recs
    .filter((r) => r !== arrivalStarRecord && !r.isBarycentreJournal)
    .flatMap((r): HonkBody[] =>
      explorationRecordIsStellar(r)
        ? [{ kind: "star", stellarMass: r.stellarMass ?? 1, starType: r.starType }]
        : r.planetClass
          ? [
              {
                kind: "planet",
                planetClass: r.planetClass,
                terraformable: terraformableFromRecord(r),
                massEM: r.massEM ?? 1,
              },
            ]
          : [],
    );

  const orbitChild = buildOrbitChildMapFromJournalChains(recs, byId, starSystemName);
  attachMoonsByParsedDesignation(recs, orbitChild, starSystemName, byId);

  const detailsByBodyId: Record<string, SystemMapBodyDetailDTO> = {};
  let totalFss = 0;
  let totalDss = 0;
  let totalFssFd = 0;
  let totalDssFd = 0;
  let totalDssVersusFssUplift = 0;

  for (const r of recs) {
    if (r.isBarycentreJournal) {
      const bk = bodyKey(r.systemAddress, r.bodyId);
      detailsByBodyId[String(r.bodyId)] = {
        ...emptyBodyDetail(r.bodyId, "Mutual barycentre", bk),
        isMutualBarycentre: true,
        semiMajorAxis: r.semiMajorAxis,
        baryEccentricity: r.eccentricity,
        baryOrbitalInclination: r.orbitalInclination,
        baryPeriapsis: r.periapsis,
        baryOrbitalPeriod: r.orbitalPeriod,
        baryAscendingNode: r.ascendingNode,
        baryMeanAnomaly: r.meanAnomaly,
        baryJournalNullId: r.journalBarycentreNullId,
      };
      continue;
    }

    const bk = bodyKey(r.systemAddress, r.bodyId);
    const exo = store.bioBodyState(bk);
    const hasExo = exo ? bodyHasJournalExoEvidence(exo) : false;
    const tf = terraformableFromRecord(r);
    const mass = r.massEM ?? 1;
    const isStar = isStarOnSystemMap(r, starSystemName);
    const journalStellar = explorationRecordIsStellar(r);

    const fd = commanderFirstDiscoveredBody(r.systemAddress, r.wasDiscovered);

    let dssVersusFssUplift: number | null = null;
    let dssProjected: number | null = null;
    let dssProbeEfficientApplied: boolean | null = null;

    let fss: number | null = null;
    let fssFd: number | null = null;
    let dss: number | null = null;
    let dssFd: number | null = null;
    let valuePlus = false;
    let honk: number | null = null;

    if (journalStellar) {
      const sm = r.stellarMass ?? 1;
      const sv = starScanValueCredits(sm, r.starType, fd);
      const svFd = starScanValueCredits(sm, r.starType, true);
      const isArrival = r === arrivalStarRecord;
      honk = isArrival ? systemHonkCredits(honkBodies, fd) : null;
      fss = sv.value + (honk ?? 0);
      fssFd = svFd.value + (isArrival ? systemHonkCredits(honkBodies, true) : 0);
      dss = fss;
      dssFd = fssFd;
      totalFss += fss;
      totalDss += dss;
      totalFssFd += fssFd;
      totalDssFd += dssFd;
    } else if (r.planetClass) {
      const mapped = store.dssMappedBodyKeys.has(bk);
      const fm = firstMapperForDssPayout(store, bk, r, mapped);
      const eff = mapped && store.dssMappingEfficientByBodyKey.get(bk) === true;
      const base = bodyScanValueCredits(r.planetClass, tf, mass, fd, false, true, false);
      const mappedVal = bodyScanValueCredits(r.planetClass, tf, mass, fd, fm, true, eff);
      const baseFd = bodyScanValueCredits(r.planetClass, tf, mass, true, false, true, false);
      const mapFd = bodyScanValueCredits(r.planetClass, tf, mass, true, true, true, false);
      const projectedMapped = bodyScanValueCredits(r.planetClass, tf, mass, fd, fm, true, false).dssMapped;
      fss = base.fss;
      dss = mapped ? mappedVal.dssMapped : base.fss;
      fssFd = baseFd.fss;
      dssFd = mapped ? mapFd.dssMapped : baseFd.fss;
      dssVersusFssUplift = mapped && fss != null && dss != null ? dss - fss : null;
      dssProjected = mapped ? null : projectedMapped;
      dssProbeEfficientApplied = mapped ? eff : null;
      totalFss += fss;
      totalDss += dss;
      totalFssFd += fssFd;
      totalDssFd += dssFd;
      if (mapped) totalDssVersusFssUplift += dss - fss;

      const ref = referenceFssAt1EarthMass(r.planetClass, tf);
      valuePlus = ref > 0 && fss > ref * 1.12;
    }

    const scan = scanForMatch(store, r, exo);
    const est = scan ? estimatedTemperatureRangeForScan(scan) : null;

    /*
     * One matcher run for the three things the map asks about this body.
     *
     * The value tier, the payout range and the candidate list want the same answer, and they used to
     * fetch it separately — 81 runs of the matcher on a 27-body system to produce 27 results, each
     * rebuilding the same context and walking the same 108 species.
     */
    const matchRun = tabRuns?.get(bk) ?? exoMatchRun(store, db, r, spatialCatalogue);
    const maxExo = maxExoHeuristicPair(store, prices, r, matchRun);
    // The + / ++ mark and the popup's top-species credits say there is life worth the trip: only on journal evidence,
    // as the bio mark (a landable body with no signals came out "Exo +" from what its conditions suit; owner,
    // 2026-11-13).
    const exoTier = hasExo
      ? exoValueTierFromHeuristic(maxExo.tierValue, store.exoMapTierPlusMinCr, store.exoMapTierPlusPlusMinCr)
      : 0;
    const parentResolved = orbitChild.get(r.bodyId);
    const parentBodyId = parentResolved ?? directParentBodyId(r.parents);
    const parentStarIds = allStarParentIds(r.parents);

    const role = journalStellar ? roleForStarType(r.starType, cfg) : undefined;

    // Green gas giant verdict, and the body features the commander switched on (notableOptions.ts).
    const nopts = notableOptions();
    const green = nopts.green
      ? greenGiantForRecord(r, {
          ...nopts.green,
          greenCodexBodies: store.greenCodexBodies,
          k10Systems: store.k10Systems,
        })
      : null;
    // The "green?" question, where edGGG's ladder leaves it open (greenQuestionWorthAsking).
    const askMark = nopts.green ? greenMarkToAsk(r, green, nopts.green.marks) : undefined;
    const dpf = nopts.features.size ? directParent(r.parents) : null;
    const featureHits = [
      ...(nopts.features.size
        ? bodyFeatures(r, dpf && dpf.kind !== "Null" ? (byId.get(dpf.id) ?? null) : null).filter((f) =>
            nopts.features.has(f.key),
          )
        : []),
      // His own rules after the features (owner, 2026-11-02).
      ...(nopts.rules.length ? customRuleHits(r, nopts.rules) : []),
    ];

    detailsByBodyId[String(r.bodyId)] = {
      bodyId: r.bodyId,
      ...(green ? { green } : {}),
      ...(askMark !== undefined ? { greenMark: askMark } : {}),
      ...(featureHits.length ? { features: featureHits } : {}),
      bodyName: shortBodyLabel(r.bodyName, starSystemName),
      bodyKey: bk,
      isStar,
      journalStellar,
      starType: r.starType,
      fullSpectralNotation: journalStellar
        ? formatFullSpectralNotation(r.starType, r.subclass, r.luminosity)
        : null,
      starRole: role,
      planetClass: r.planetClass,
      ...(!isStar && r.rings?.length ? { ringList: r.rings.map(mapRing) } : {}),
      terraformState: r.terraformState,
      landable: r.landable,
      massEM: r.massEM,
      radius: r.radius,
      stellarMass: r.stellarMass,
      semiMajorAxis: r.semiMajorAxis,
      surfaceTemperature: r.surfaceTemperature,
      // Whole kelvin only from EDSM: Spansh's and EDEXO-API's rows carry the full value (review 2026-12-11 C2).
      ...(r.edsmHydrated && !r.tempPrecise ? { edsmTemp: true } : {}),
      surfaceGravity: r.surfaceGravity,
      surfacePressure: r.surfacePressure,
      atmosphereType: r.atmosphereType,
      atmosphere: r.atmosphere,
      volcanism: r.volcanism,
      tidalLock: r.tidalLock,
      compositionSummary: formatCompositionList(r.composition) || formatCompositionList(r.materials),
      atmosphereCompositionSummary: formatCompositionList(r.atmosphereComposition),
      fssCredits: fss,
      fssFirstDiscoverCredits: fssFd,
      fssFirstDiscoverBonus: fss != null && fssFd != null ? fssFd - fss : null,
      ...(honk != null ? { honkCredits: honk } : {}),
      dssCredits: dss,
      dssFirstDiscoverCredits: dssFd,
      dssFirstDiscoverBonus: dss != null && dssFd != null ? dssFd - dss : null,
      dssVersusFssUpliftCredits: dssVersusFssUplift,
      dssProjectedCredits: dssProjected,
      dssProbeEfficientApplied: dssProbeEfficientApplied,
      valuePlus,
      hasExobiology: hasExo,
      bioBodyKey: hasExo ? bk : null,
      estimatedSurfaceTempK: est != null ? { minK: est.tMin, maxK: est.tMax, midK: est.tMid } : null,
      surfaceTemperatureRangeK: estimateSurfaceTemperatureRange(r, byId, arrivalStarRecord),
      exoMatchSummaries: exoMatchSummaries(matchRun),
      maxExoHeuristicCredits: hasExo ? maxExo.displayMax : 0,
      exoValueTier: exoTier,
      exoPayoutRange: buildExoPayoutRangeForRecord(store, prices, r, matchRun),
      parentBodyId,
      parentStarIds,
      isInferredPlaceholder: !!r.isSynthetic,
    };
  }

  const starsOrderedByBodyId = recs
    .filter((r) => isStarOnSystemMap(r, starSystemName))
    .sort((a, b) => a.bodyId - b.bodyId);
  const starLetterMap = new Map(starsOrderedByBodyId.map((s, i) => [s.bodyId, String.fromCharCode(65 + i)]));
  const parentToChildren = parentToChildrenFromOrbitChild(orbitChild);
  const graphIds = allIdsInOrbitGraph(recs, orbitChild);
  const rootIds = rootBodyIdsFromOrbitGraph(graphIds, orbitChild);
  const arrivalBodyId =
    recs.find((r) => typeof r.distanceFromArrivalLs === "number" && r.distanceFromArrivalLs === 0)?.bodyId ??
    null;

  function mapSubTree(bodyId: number, visiting: Set<number>): SystemMapNodeDTO | null {
    if (visiting.has(bodyId)) return null;
    visiting.add(bodyId);
    try {
      const childIds = sortChildIdsForSystemMap(parentToChildren.get(bodyId) ?? [], byId, starSystemName);
      const children: SystemMapNodeDTO[] = [];
      for (const cid of childIds) {
        const sub = mapSubTree(cid, visiting);
        if (sub) children.push(sub);
      }

      if (isBarycentreSyntheticBodyId(bodyId)) {
        const tag = inferBarycentreDisplayTag(children, starLetterMap, starSystemName);
        const pretty = tag ? `Bary ${tag}` : "Barycentre";
        const bk = bodyKey(focusAddr, bodyId);
        const existing = detailsByBodyId[String(bodyId)];
        if (!existing) {
          detailsByBodyId[String(bodyId)] = {
            ...emptyBodyDetail(bodyId, pretty, bk),
            isMutualBarycentre: true,
            baryAffectsBodyIds: children.map((c) => c.bodyId),
            baryJournalNullId: byId.get(bodyId)?.journalBarycentreNullId,
          };
        } else {
          existing.bodyName = pretty;
          existing.baryAffectsBodyIds = children.map((c) => c.bodyId);
          existing.isMutualBarycentre = true;
          const jr = byId.get(bodyId);
          if (jr?.journalBarycentreNullId != null) existing.baryJournalNullId = jr.journalBarycentreNullId;
        }
        return {
          bodyId,
          bodyName: tag,
          label: "×",
          mapLabel: "×",
          isStar: false,
          journalStellar: false,
          hasExobiology: false,
          valuePlus: false,
          maxExoHeuristicCredits: 0,
          exoValueTier: 0,
          namePlus: false,
          starVisual: "default",
          orbitPrimaryKey: "",
          children,
          isBarycentre: true,
          semiMajorAxis: null,
        };
      }

      const r = byId.get(bodyId);
      if (!r) {
        const placeholderKey = bodyKey(focusAddr, bodyId);
        const phName = `Body ${bodyId}`;
        detailsByBodyId[String(bodyId)] = {
          ...emptyBodyDetail(bodyId, phName, placeholderKey),
          isInferredPlaceholder: true,
        };
        return {
          bodyId,
          bodyName: phName,
          label: "?",
          mapLabel: "?",
          isStar: false,
          journalStellar: false,
          hasExobiology: false,
          valuePlus: false,
          maxExoHeuristicCredits: 0,
          exoValueTier: 0,
          namePlus: false,
          starVisual: "default",
          orbitPrimaryKey: "",
          children,
          isInferredPlaceholder: true,
          semiMajorAxis: null,
        };
      }

      const d = detailsByBodyId[String(r.bodyId)];
      const orbitPrimaryKey = orbitPrimaryKeyFromRecord(r, starsOrderedByBodyId, starSystemName);
      const journalStellarNode = explorationRecordIsStellar(r);
      const isHubStar = isStarOnSystemMap(r, starSystemName);
      const baseLabel = shortLabel(r, starSystemName);
      let mapLabel = baseLabel;
      let namePlus = false;
      let starVisual: "default" | "neutron" = "default";
      if (isHubStar || journalStellarNode) {
        mapLabel = spectralDiscGlyph(r.starType, r.subclass, r.planetClass);
        if (d?.starRole === "neutron_boost") {
          mapLabel = `${mapLabel}++`;
          starVisual = "neutron";
        }
        namePlus = d?.starRole === "fuel";
      } else {
        if (!r.isSynthetic) {
          if (terraformableFromRecord(r)) mapLabel = `${mapLabel}*`;
          const tier = d?.exoValueTier ?? 0;
          if (tier === 2) mapLabel = `${mapLabel}++`;
          else if (tier === 1) mapLabel = `${mapLabel}+`;
        } else {
          mapLabel = "?";
        }
      }

      const isUnexplored = commanderFirstDiscoveredBody(r.systemAddress, r.wasDiscovered);

      return {
        bodyId: r.bodyId,
        bodyName: shortBodyLabel(r.bodyName, starSystemName),
        label: baseLabel,
        mapLabel,
        isStar: isHubStar,
        journalStellar: journalStellarNode,
        hasExobiology: d?.hasExobiology ?? false,
        valuePlus: d?.valuePlus ?? false,
        maxExoHeuristicCredits: d?.maxExoHeuristicCredits ?? 0,
        exoValueTier: d?.exoValueTier ?? 0,
        namePlus,
        starVisual,
        orbitPrimaryKey,
        children,
        isInferredPlaceholder: !!r.isSynthetic,
        semiMajorAxis:
          typeof r.semiMajorAxis === "number" && Number.isFinite(r.semiMajorAxis) ? r.semiMajorAxis : null,
        isArrivalBody: arrivalBodyId != null && r.bodyId === arrivalBodyId,
        isUnexplored,
        ...(isHubStar && beltClustersByStar.get(r.bodyId)
          ? { beltClusters: beltClustersByStar.get(r.bodyId) }
          : {}),
        ...(() => {
          const bk = bodyKey(r.systemAddress, r.bodyId);
          const bio = store.bioBodyState(bk)?.biologicalSignals ?? null;
          const pr = d?.exoPayoutRange ?? null;
          const x5 =
            pr != null &&
            footfallCertainty({
              journalWasFootfalled: pr.journalWasFootfalled,
              commanderFirstFootfall: pr.commanderFirstFootfall,
            }) === "unwalked";
          const ringed = !isHubStar && !journalStellarNode && (r.ringCount ?? 0) > 0;
          return {
            ...(bio != null && bio > 0 ? { bioSignals: bio } : {}),
            ...(ringed ? { rings: r.ringCount } : {}),
            ...(x5 ? { firstFootfallX5: true } : {}),
            ...(store.currentBodyKey === bk ? { youAreHere: true } : {}),
          };
        })(),
      };
    } finally {
      visiting.delete(bodyId);
    }
  }

  const tree = rootIds
    .map((id) => mapSubTree(id, new Set<number>()))
    .filter((n): n is SystemMapNodeDTO => n != null);

  const roughTotals = approximateSystemRoughFssDssTotals(store, focusSystemAddress, recs);
  const journalSaleFocused = estimateExplorationJournalDataCreditsForSystem(store, focusSystemAddress);
  const exoTotal = systemExoTotal(detailsByBodyId);

  return {
    systemAddress: focusSystemAddress,
    starSystem: starSystemName,
    tree,
    detailsByBodyId,
    totalFss,
    totalDss,
    totalFssFirstDiscover: totalFssFd,
    totalDssFirstDiscover: totalDssFd,
    totalDssVersusFssUplift: totalDssVersusFssUplift,
    formulaAttribution: "",
    approxSystemFssValue: roughTotals.roughSystemFss,
    approxSystemDssValue: roughTotals.roughSystemDss,
    journalExplorationSaleCreditsFocused: journalSaleFocused,
    ...(exoTotal ? { exoTotal } : {}),
  };
}

/**
 * Every body's payout range added up (GitHub issue 3): the floor and the ceiling of the system's biology, from the
 * ranges the body cards already show. Null when no body has one.
 */
export function systemExoTotal(
  details: Record<string, Pick<SystemMapBodyDetailDTO, "exoPayoutRange">>,
): NonNullable<SystemMapSnapshot["exoTotal"]> | null {
  let minCr = 0;
  let maxCr = 0;
  let bodies = 0;
  let signals = 0;
  for (const d of Object.values(details)) {
    const r = d.exoPayoutRange;
    if (!r) continue;
    minCr += r.minCr;
    maxCr += r.maxCr;
    bodies += 1;
    signals += r.slotCount;
  }
  return bodies ? { minCr, maxCr, bodies, signals } : null;
}
