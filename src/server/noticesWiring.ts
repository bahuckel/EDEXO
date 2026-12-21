/**
 * The green gas giants' sources, the Notable card's options and the notices' view of the journal store. Moved out of
 * edexoBootstrap.ts (2026-10-27: the file was ten lines from its size cap); the wiring is unchanged.
 */
import type { GameStateStore } from "./gameState.js";
import type { NoticesContext } from "./notices.js";
import type { createNoticesService } from "./notices.js";
import { greenGiantForRecord, type createGreenGiantMarks, type GreenGiantSources } from "./greenGiants.js";
import { setNotableOptionsProvider } from "./notableOptions.js";
import { BODY_FEATURES } from "../shared/bodyFeatures.js";
import { fullJumpRange } from "../shared/jumpRange.js";
import { queryPoi } from "./edastroPoi.js";
import { queryCarriers } from "./edastroCarriers.js";
import { edastroGreenFor, nearbyNsp, nspK10Systems } from "./edastroNsp.js";
import { galacticRecords } from "./galacticRecords.js";
import { mainStarRecord } from "../shared/mainStar.js";
import { RARE_STAR_FAMILIES } from "../shared/rareStars.js";
import { DEFAULT_NOTIFY_PREFS } from "../shared/notices.js";
import { PHOTO_ALERTS_ON, photoNoticeOf, repeatShotsIn } from "../shared/ownerPhotoTargets.js";
import { brightestStarClass } from "./ownerPhotoTargets.js";
import { ownerToolsOn } from "./ownerTools.js";
import { nudgeTestOn } from "./ownerNudgeTest.js";
import { getProjectRoot } from "./paths.js";
import { loadRegionMap } from "./regionMapData.js";
import { regionForCoords, type RegionMapData } from "../shared/regionMap.js";

export function createNoticesWiring({
  store,
  notices,
  greenMarks,
}: {
  store: GameStateStore;
  notices: ReturnType<typeof createNoticesService>;
  greenMarks: ReturnType<typeof createGreenGiantMarks>;
}) {
  const bodiesInSystem = function* (addr: number) {
    yield* store.liveScansInSystem(addr);
    yield* store.soldScansInSystem(addr);
  };
  const greenExtras = { k10FromEdastro: nspK10Systems, edastroGreenFor, bodiesInSystem, marks: greenMarks };
  const greenSources = (): GreenGiantSources => ({
    ...greenExtras,
    greenCodexBodies: store.greenCodexBodies,
    k10Systems: store.k10Systems,
  });
  const scanOf = (k: string) => store.explorationScans.get(k) ?? store.soldExplorationScans.getIfHeld(k) ?? null;
  /** The arrival star's type (distance 0), else the lowest-numbered star scanned: the phenomena model's main star. */
  const mainStarTypeOf = (addr: number): string | null =>
    mainStarRecord([...store.liveScansInSystem(addr), ...store.soldScansInSystem(addr)])?.starType ?? null;
  // The Notable card: green gas giants always (they are notable like an Earth-like), features as chosen.
  setNotableOptionsProvider(() => {
    const prefs = notices.prefs();
    const on = prefs.features;
    return {
      green: greenExtras,
      features: new Set(BODY_FEATURES.filter((f) => on[f.key]).map((f) => f.key)),
      rules: (prefs.customRules ?? []).filter((r) => r.on && r.conds.length),
      rareStars: new Set(RARE_STAR_FAMILIES.filter((f) => (prefs.rareStars ?? DEFAULT_NOTIFY_PREFS.rareStars)[f.key]).map((f) => f.key)),
    };
  });
  // The galaxy region map for the NSP notice (K10 regions), read once on first use; null without the file.
  let regionMap: RegionMapData | null | undefined;
  const regionMapOnce = (): RegionMapData | null => (regionMap === undefined ? (regionMap = loadRegionMap(getProjectRoot())) : regionMap);
  const noticesContext: NoticesContext = {
    isKnownBody: (k) => store.explorationScans.has(k) || store.soldExplorationScans.hasIfHeld(k),
    allScans: function* () {
      yield* store.explorationScans.values();
      yield* store.soldExplorationScans.values();
    },
    currentSystem: () => ({ name: store.currentSystem ?? "", address: store.currentSystemAddress ?? null }),
    loadoutJumpLy: () => store.loadoutMaxJumpRangeLy,
    fullJumpLy: () => fullJumpRange(store.jumpRange),
    // Both read the commander's own EDAstro downloads; with none fetched they find nothing.
    nearbyPois: (origin, radiusLy, groups) =>
      queryPoi({ origin, groups, limit: 50 })
        .filter((r) => r.distanceLy != null && r.distanceLy <= radiusLy)
        .map((r) => ({
          key: r.key,
          name: r.name,
          system: r.system,
          typeLabel: r.typeLabel,
          distanceLy: r.distanceLy!,
        })),
    nearbyCarriers: (origin, radiusLy) =>
      queryCarriers({ origin, limit: 100 })
        .filter((r) => r.distanceLy != null && r.distanceLy <= radiusLy)
        .map((r) => ({
          callsign: r.callsign,
          name: r.name,
          system: r.system,
          systemAddress: r.systemAddress,
          distanceLy: r.distanceLy!,
          lastSeenDays: r.lastSeenDays,
          services: r.services,
        })),
    nearbyNsps: (origin, radiusLy) => nearbyNsp(origin, radiusLy),
    regionAt: (origin) => {
      const m = regionMapOnce();
      return m ? regionForCoords(m, origin.x, origin.y, origin.z) : null;
    },
    galacticRecord: (key) => galacticRecords().get(key) ?? null,
    greenGiant: (rec) => greenGiantForRecord(rec, greenSources()),
    // The owner's photo list, his exe only (owner 2026-12-05): a notice for a gas giant worth a System map photo.
    // Off since 2026-12-19 (PHOTO_ALERTS_ON).
    ...(PHOTO_ALERTS_ON && ownerToolsOn(getProjectRoot())
      ? {
          photoTarget: (scan) =>
            photoNoticeOf(
              {
                ...scan,
                star: scan.systemAddress != null ? brightestStarClass([...store.liveScansInSystem(scan.systemAddress), ...store.soldScansInSystem(scan.systemAddress)]) : null,
              },
              nudgeTestOn(),
            ),
          photoRepeats: repeatShotsIn,
        }
      : {}),
    scanOf,
    rawStock: () => store.jumponium.raw,
  };
  return { greenExtras, greenSources, scanOf, mainStarTypeOf, noticesContext };
}
