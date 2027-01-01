/**
 * The journal merge cache's shape and format history: what GameStateStore serialises and restores. Split out of gameState.ts (code review D, 2026-09-27).
 */
import type { ObservedFlag } from "../shared/observedFlag.js";
import type { BodyExoState, ExplorationScanRecord, JournalLine, SystemLife } from "../shared/types.js";
import type { BodiesPacked } from "./packedBodies.js";
import type { SoldScansPacked } from "./packedSoldScans.js";
import type { SurfaceMark } from "./surfaceMarksFile.js";

import type { FsdFuelState } from "../shared/fsdFuel.js";
import type { FsdWearState } from "../shared/fsdWear.js";
import type { ShipDamageState } from "../shared/shipDamage.js";
import type { OwnAssetsState } from "../shared/ownAssets.js";
import type { JumponiumState } from "../shared/jumponium.js";
import type { EngineeringState } from "../shared/engineeringState.js";
import type { JumpRangeState } from "../shared/jumpRange.js";
import type { ShipFlight } from "../shared/dto/routeSystem.js";

export type PendingOrganicSample = {
  fullKey: string;
  bodyKey: string;
  speciesKey: string;
  label: string;
};

export type OrganicAnalyseProgress = { count: number; label: string };

/** Credits a system has actually paid out, and how many things were sold to get them. */
export type SoldTally = { credits: number; items: number; sales: number; lastAt: string };

/**
 * Increment when journal-derived snapshot shape changes — invalidates on-disk merge cache.
 *
 * "Shape" includes *adding* a field, not only changing one. Every field here is optional on decode,
 * so a stale cache does not fail: it restores the old shape, the new field comes back empty, and the
 * feature that reads it stays dark with nothing logged anywhere.
 *
 * 27 — no new field. Exobiology is shared only between twin moons on one barycentre, no longer
 *     between every moon of a planet (owner, 2026-10-04). A 26 cache holds genus hints, signal
 *     counts and `fromSibling` locks merged across moons that do not share, and keeps them.
 * 13 — `systemLife`: bodies in a system with signs of life (population, security or government, a
 *     controlling faction) or on the developer-populated list count as footfalled (no ×5), unless
 *     this commander discovered the system. An old cache has the scans' `WasFootfalled: false` for
 *     them and would keep promising the bonus.
 * 12 — organic locks carry `at`, the time of the latest scan of that species on that body, for the
 *     glance bar's "last three scanned". An 11 cache has none, and would order every body by DSS.
 * 11 — `organicGenusLocks` holds one lock per species per body (a foot scan updates it rather than
 *     pushing a copy per `ScanOrganic`, and replaces a comp-scan or sibling lock for the same
 *     species), with `samples` / `analysed` for the genus progress card and `fromSibling` on locks
 *     copied from a neighbouring moon. An old cache holds four copies per sampled species and no
 *     progress at all.
 * 10 — `organicGenusLocks` now also carries locks built from `CodexEntry`, so a species the
 *     composition scanner named on a body counts as confirmed there (`source: "codex"`). A cache
 *     written by the old code holds foot scans only, and no replay would add the rest.
 * 9 — no new field. `mainStarWasDiscoveredBySystem` is now derived from the **arrival star**
 *     (`DistanceFromArrivalLS === 0`) rather than from `BodyID 0`, which does not exist in every
 *     system: one starts at body 2, and the commander's own discovery was missing from
 *     the first-discovery filter because of it. The map's shape is unchanged and its contents are
 *     not, which is exactly the case note 5 below is about.
 * 6 — `soldExplorationBySystem` and `soldOrganicBySystem`, so "my discoveries" can rank a system by
 *     what it actually paid instead of by an estimate of what it might.
 * 5 — no new field. `WasFootfalled` is now read from every scan type and the physics gate tests
 *     content rather than the `Detailed` label, so a cache built by the old code carries wrong
 *     `firstFootfallBodies` and missing body scans. **A change in how the payload is derived
 *     invalidates it exactly as much as a change in its shape** — the owner's Stratum Tectonicas
 *     stayed flagged as a first footfall through a fix that had already landed, because the shape
 *     had not changed and the old answer was restored verbatim.
 * 4 — `systemPositions`, so the galaxy map can place the backlog.
 * 3 — `mainStarWasDiscoveredBySystem`. It was added to the payload without bumping this, so caches
 * written before 2026-09-08 replayed nothing and the FIRST chip could never light for anyone holding
 * one. Bumping forces a single rebuild per user, which is the whole cost.
 */
/*
  Bumped to 6 for `surfaceShipMark` / `overlayTouchdownBodyKey`, and to 7 when that mark grew a
  `bodyNameNorm` — the field the radar matches against. Worth noting how *that* one got through:
  the format had already moved, and the guard test snapshots the payload's **keys**, not the shape
  of what is inside them. A cache written minutes earlier was still admitted and restored a ship
  with no body name, which silently stopped matching the surface it was parked on.

  So: a change to a field's *contents* needs the bump as much as a new field does.

  A cache is a replay's *result*, not the journal, so a field added to the store is simply absent
  from every cache already on disk — and the next start restores a store with a hole in it rather
  than replaying the lines that would fill it. That is how the minimap came up with no ship on a
  body the commander was standing on: the Touchdown was inside the cached span.

  Anything derived from the journal that the UI reads has to be either in this payload or
  deliberately transient. Bump the format when you add one.

  15: bio bodies kept a "Body 2" placeholder name from ScanOrganic/CodexEntry over the Scan's real
  name; caches written before the fix carry those names.
  16: `codexRegionLogged` — the [CODEX] tag's per-region, per-colour codex record.
  17: `commanderFid` — tells the commander's own shared-exomastery backups from other people's.
  18: sibling moons no longer inherit logged variants (their colours were read as their own).
  19: star `absoluteMagnitude` (the colour rule's luminosity for catalogue stars).
  20: `codexMapLogged` — every codex entry, any category, per region (the Codex map).
  21: `codexSightings` — biological codex entries with system and time (dynamic species rarity).
  22: `achievementDone` — plants that count for achievements, per region.
  23: scan `rings` + `ageMy`, `greenCodexBodies`, `k10Systems` — green gas giants and the body features.
  24: `nspSeen` — notable stellar phenomena met per system (FSS signal, codex name).
  25: `archivedDssMappedBodyKeys` — sold bodies remember they were mapped.
  26: scan `fssResolved` — a body known only from an arrival AutoScan is shown as "FSS required";
      `codexRegionBySystem`, `organicRunStartedAt`, `fsdTarget`, `lastJumpTarget` — a warm boot
      left them empty where a cold one had them (plan 2.4, O-19).
  28: `systemVisitedAt`, `systemStarClass` — the NavRoute finder's Previous list (when, which star).
  29: body `geologicalSignals` and `geologyLogged` — the Planetary body card's Volcanism field.
  30: `targetedSystems` — every FSDTarget (address, name, star class), for the Boxels screen.
  31: `greenCodexBodies` keyed by the gas giant scanned with the codex entry, not the codex line's
      `BodyID` (the body the ship was at; shared/greenCodexMatch.ts).
  32: `jumpRange` — the full jump range as flown, boosts and economical-route hops left out
      (shared/jumpRange.ts); `fsdFuel` — fuel per jump fitted on the commander's jumps
      (shared/fsdFuel.ts).
  33: `fsdWear` — the FSD's health from Loadout and its wear per neutron supercharge (shared/fsdWear.ts, plan 8.4).
  34: `fsdWear` per ship (`{ current, ships }`): wear learned per ShipID, the drive's supercharge factor (owner,
      2026-10-13: the Caspian takes less damage).
  35: `ownAssets` — the commander's own carrier (CarrierLocation, CarrierJumpRequest) and colonised systems
      (ColonisationSystemClaim), for the galaxy map's badges (shared/ownAssets.ts).
  36: `jumponium` — raw materials aboard (Materials at login, then the material events), FSD injections made
      and their recipes as used (shared/jumponium.ts).
  37: `jumponium` grows the Laboratory: AFM refills made and learned ("afm:<tier>") and the AFMUs fitted from
      `Loadout` (a full re-read finds them in the journals).
  38: `shipDamage` — the ship's damage part by part from Loadout, HullDamage, AfmuRepairs and repairs, for the HUD's
      Ship section (shared/shipDamage.ts, discuss item 32; a full re-read finds the last Loadout).
  39: comp scans of colour-first genera ("Prasinum Sinuous Tubers", "Aureum Brain Tree", "Luteolum Anemone") and of
      Bark Mounds / Amphora Plant / Crystalline Shards lock their real genus (shared/codexLog.ts codexGenusOfSpecies);
      cached locks had the first word ("Prasinum") as the genus.
  40: `lastFuelMainT` / `lastFuelAt` — the main tank's last known level (the neutron planner without the game running,
      owner 2026-10-30); and the scans' `orbitEpochMs`, when their mean anomaly was true (the scan route's positions,
      plan 1.3.3 R-4): cached scans had no time for it and sat at a fixed angle.
  41: `shipFlight` / `shipEventMs` — supercruise, normal flight, landed or docked, for the scan route's ship (plan 1.3.5
      R-1); and `currentBodyKey` now moves on a DSS (SAAScanComplete) as well.
  42: `jumponium.mats` — manufactured and encoded materials aboard, for the Laboratory's Guardian tab (1.3.7,
      shared/guardianTech.ts); a full re-read counts them from the last Materials line on.
  43: a twin moon's DSS genera go to `siblingGenusHints`, no longer into the body's own `genusHints` (review 2026-11-10
      A3); cached twins had them merged into their own list. And a re-scan after a sale fills its gaps from the sold copy
      (A9).
  44: a twin moon no longer inherits `dssComplete` from its sibling (owner 2026-11-11): cached twins read "DSS ✓"
      unmapped.
  45: `aboard` (ship, SRV, on foot, another's): a death keeps the cartographic data unless the ship went (owner
      2026-11-11).
  46: `fsdWear` reads the AFMU's repairs of the drive as health readings (shared/fsdWear.ts fsdWearAfmu, 2026-12-04):
      cached wear learned across an AFMU repair read too little or a gain.
  47: a Repair listing "Wear" mends the drive too, and a station repair of the drive is a reading of full health that
      the next Loadout measures from (fsdWearRepair, owner 2026-12-04): cached wear missed both.
  48: a journal from a game in another language is read with the game's English plant and codex words (journalEnglish.ts,
      plan-1.4.5.md §4c): cached French, German, … runs never completed, priced or matched their species.
  49: `honkBodyCountBySystem` — each system's honk body count, kept after a sale (owner 2026-12-05: "fix the honk gap
      after a sale"); a cache from before had dropped the count of every sold system, which a full re-read restores.
  50: the `FSSAllBodiesFound` count is kept there too (review 2026-12-05 night: a system finished without a honk lost its
      total at a sale); a cache from before lacks it for systems sold before.
  51: `engineering` — every owned ship with its modules and engineering, stored modules, engineers, suits, weapons,
      loadouts and the ship locker, for the Engineering tab (1.4.7, shared/engineeringState.ts).
  52: `engineering.brokerPaid` — what each technology broker purchase charged (the game's own cost, 1.4.7).
  53: `engineering.ships[].stats` — each ship's totals from its last Loadout (jump range, mass, cargo, fuel, rebuy), for
      the build vs build view (owner 2026-12-18); cached ships lack them until a re-read.
  54: `nspSeen` no longer holds S-type stars, and `ownSignalCount` says that the game counted this very body's signals.
  55: each star's asteroid belts (`belts`), for the System map; cached stars lack them until a re-read.
  56: `soldOrganicBySystem` credits a sale to the body whose first footfall fits its bonus, and `organicRunStartedAt`
      forgets the runs begun before a death; cached sums had some sales on another system.
  57: `engineering.carriers` — which carriers are a fleet's and which a squadron's, for the ships stored on them.
  58: `achievementDone` holds every plant with a codex line (a comp scan, a first sample); cached ones had most plants
      only after their third sample.
  59: a plant analysed and lost in a death before its sale is no longer `analysed` on its body (`organicGenusLocks`).
  60: `shipDamage.hangars` and `shipId` — the vehicles each ship carries, from their launches and purchases (a full
      re-read finds those of the ships not flown now).
  61: `engineering` forgets a ship traded in for a new one, and moves what is stored on a carrier when that jumps.
  62: `shipDamage.vehicles` and `hangars`: an SRV or a Nomad is whole again once it was in the bay.
*/
export const JOURNAL_MERGE_CACHE_FORMAT = 62;

/**
 * The oldest format a start still opens, to show the app at once while the journals are read again beside it
 * (journalRebuild.ts): what a newer format added or put right is missing or wrong until then, the rest is as it was.
 * 45 is 1.3.9's. A format whose old figures must not be seen even for that moment moves this up to itself.
 */
export const OLDEST_FORMAT_TO_OPEN = 45;

/** Serializable journal-derived slice of {@link GameStateStore} (not user prefs). */
export type JournalMergeCachePayload = {
  format: number;
  commanderName: string | null;
  /** Frontier's commander id — tells your own shared-exomastery backups from other commanders'. */
  commanderFid?: string | null;
  currentSystem: string | null;
  currentSystemAddress: number | null;
  viewingSystemAddress: number | null;
  visitedSystems: [number, string][];
  /** Format 28: last arrival per system, and the star class its jump named. */
  systemVisitedAt?: [number, string][];
  systemStarClass?: [number, string][];
  /** Format 30: systems targeted in the galaxy map: address, name, star class. */
  targetedSystems?: [number, string, string][];
  /** Every body, packed by system (packedBodies.ts). */
  bodiesPacked?: BodiesPacked;
  /** The same as rows: from a cache written before encoding 8, and empty since. */
  bodies: [string, BodyExoState][];
  explorationScans: [string, ExplorationScanRecord][];
  /** Physics-only archive of scans whose system was sold, packed by system (packedSoldScans.ts). */
  soldScansPacked?: SoldScansPacked;
  /** The same archive as rows: from a cache written before encoding 7. */
  soldExplorationScans?: [string, ExplorationScanRecord][];
  /** Bodies whose data has been sold — see {@link GameStateStore.soldBodyKeys}. */
  soldBodyKeys?: string[];
  fssBodySignalsBodyKeys: string[];
  dssMappedBodyKeys: string[];
  /** Present when {@link format} >= 25 — see {@link GameStateStore.archivedDssMappedBodyKeys}. */
  archivedDssMappedBodyKeys?: string[];
  dssFirstMapperEligibleByBodyKey: [string, boolean][];
  dssMappingEfficientByBodyKey: [string, boolean][];
  orbitParentPlanetByBody: [string, number][];
  lastEventIso: string | null;
  aboard?: "ship" | "srv" | "foot" | "other" | null;
  footJournalContextBuffer: JournalLine[];
  organicAnalyseByKey: [string, OrganicAnalyseProgress][];
  bodyDetailedFootfallState: [string, boolean][];
  /** §10.3. Optional so a cache written before this loads; absent simply means "not drawn yet". */
  commanderPos?: { x: number; y: number; z: number } | null;
  /**
   * Phase 3 provenance. Optional so a cache written before this existed still loads — it simply has
   * no ages until the next rebuild from the logs, and an absent flag reads as unknown, which is the
   * honest answer rather than a silent `false`.
   */
  bodyFootfallFlag?: [string, ObservedFlag][];
  bodyMappedFlag?: [string, ObservedFlag][];
  firstFootfallBodies: string[];
  /**
   * Codex keys for species this commander has logged (B4). Optional so a cache written before this
   * existed still loads — it simply has none until the next rebuild from the logs.
   */
  codexLoggedSpecies?: string[];
  /** [CODEX] keys, see {@link GameStateStore.codexRegionLogged}. */
  codexRegionLogged?: string[];
  /** The codex's region per system (achievements by region), from `CodexEntry`. */
  codexRegionBySystem?: [number, string][];
  /** Open sampling runs: `body::species` → start (ms epoch). */
  organicRunStartedAt?: [string, number][];
  /** The nav lock and the last jump target, for the next-jump card. */
  fsdTarget?: { starSystem: string; systemAddress: number; starClass: string; at: string } | null;
  lastJumpTarget?: { starSystem: string; systemAddress: number; starClass: string; at: string; arrived: boolean; destination?: boolean } | null;
  /** Codex map keys, see {@link GameStateStore.codexMapLogged}. */
  codexMapLogged?: string[];
  /** Codex sightings, see {@link GameStateStore.codexSightings}. */
  codexSightings?: [string, string][];
  /** Achievement completions, see {@link GameStateStore.achievementDone}. */
  achievementDone?: [string, string][];
  /** Green codex bodies, see {@link GameStateStore.greenCodexBodies}. */
  greenCodexBodies?: [string, string][];
  /** K10 anomaly systems, see {@link GameStateStore.k10Systems}. */
  k10Systems?: number[];
  /** Phenomena met, see {@link GameStateStore.nspSeen}. */
  nspSeen?: [number, string[]][];
  /** Minutes per approach-and-landing and per sampling run, for the triage screen's own timing (B5). */
  landingMinutesSamples?: number[];
  samplingMinutesSamples?: number[];
  pendingOrganicSales: PendingOrganicSample[];
  /** Present when {@link format} >= 6 — where the ship is parked, and on which body. */
  surfaceShipMark?: SurfaceMark | null;
  /** Present when {@link format} >= 6 — the body the ship last touched down on. */
  overlayTouchdownBodyKey?: string | null;
  /** The body the ship is at — see {@link GameStateStore.currentBodyKey}. */
  currentBodyKey?: string | null;
  /** The ship's flight state and when it last changed — see {@link GameStateStore.shipFlight}. */
  shipFlight?: ShipFlight;
  shipEventMs?: number;
  fssAllBodiesCompleteSystems: number[];
  /** Present when {@link format} >= 13 — signs of life per system, from the arrival line. */
  systemLife?: [number, SystemLife][];
  fssDiscoveryScanBySystem: [number, { systemName: string; bodyCount: number; progress: number; nonBodies?: number }][];
  /** Optional — `FSSAllBodiesFound.Count` per system. */
  fssAllBodiesFoundCountBySystem?: [number, number][];
  /** Format 49: every system's last honk body count, kept after a sale. */
  honkBodyCountBySystem?: [number, number][];
  /** What selling actually paid, per system. See the maps of the same names. */
  soldExplorationBySystem?: [number, SoldTally][];
  soldOrganicBySystem?: [number, SoldTally][];
  /** Present when {@link format} >= 2. */
  mainStarWasDiscoveredBySystem?: [number, boolean][];
  /**
   * The evidence rank behind each entry above (0 arrival star, 1 BodyID 0). Without it a restored
   * cache forgot which answers were already taken, and a return visit's arrival Scan — which reports
   * the system as discovered, by him — overwrote his first discovery (code review A3, 2026-09-27).
   * Optional: a cache written before it restores every entry at rank 0, i.e. "first answer taken".
   */
  mainStarSourceRankBySystem?: [number, number][];
  systemPositions?: [number, { x: number; y: number; z: number }][];
  remainingJumpsInRoute?: number | null;
  loadoutMaxJumpRangeLy?: number | null;
  loadoutShipType?: string | null;
  loadoutShipName?: string | null;
  loadoutCargoCapacityT?: number | null;
  loadoutFuelMainCapacityT?: number | null;
  loadoutFuelReserveCapacityT?: number | null;
  lastFsdJumpFuelUsedT?: number | null;
  lastFsdJumpDistLy?: number | null;
  /** The main tank's last known level and when (gameState.ts `lastFuelMainT`). */
  lastFuelMainT?: number | null;
  lastFuelAt?: string | null;
  jumpRange?: JumpRangeState;
  fsdFuel?: FsdFuelState;
  /** The FSD's health and wear per supercharge (shared/fsdWear.ts, plan 8.4). */
  fsdWear?: FsdWearState;
  /** The ship's damage part by part, for the HUD's Ship section (shared/shipDamage.ts, discuss item 32). */
  shipDamage?: ShipDamageState;
  /** The commander's own fleet carrier and colonised systems (shared/ownAssets.ts). */
  ownAssets?: OwnAssetsState;
  /** Raw materials aboard and FSD injections made (shared/jumponium.ts). */
  jumponium?: JumponiumState;
  /** The Engineering tab's ships, engineers, suits and locker (shared/engineeringState.ts). */
  engineering?: EngineeringState;
};
