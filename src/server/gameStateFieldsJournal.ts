/*
  The store's journal record, as fields: the commander, the systems, scans and sales, signals, footfall, the codex and
  the exobiology runs (1.4.4 class refactor). Declarations only, in their original order. GameStateStore (gameState.ts)
  extends this through GameStateSessionFields, so every field is still an own property of the store, initialised in
  the same order as before, and the methods stay on the store.
*/
import type {
  RemoteSystemRecord,
  ExplorationScanRecord,
  JournalLine,
  SystemLife,
} from "../shared/types.js";
import { PackedBodies } from "./packedBodies.js";
import { PackedSoldScans } from "./packedSoldScans.js";
import { SoldScanLists } from "./soldScanLists.js";
import type { ObservedFlag } from "../shared/observedFlag.js";
import { createGreenCodexMatcher } from "../shared/greenCodexMatch.js";
import type { PendingOrganicSample, OrganicAnalyseProgress, SoldTally } from "./journalMergePayload.js";

export class GameStateJournalFields {
  /** From journal `LoadGame.Commander` (latest session in merged logs). */
  commanderName: string | null = null;
  /** `LoadGame.FID` / `Commander.FID` — whose shared-exomastery files are this commander's own (§S). */
  commanderFid: string | null = null;
  currentSystem: string | null = null;
  currentSystemAddress: number | null = null;
  /**
   * When set, the UI lists bodies for this system instead of `currentSystemAddress`.
   * Cleared on FSD/carrier jump so the app tracks the commander again.
   */
  viewingSystemAddress: number | null = null;
  /** Systems seen in the merged journal (jumps, Location, FSS complete) for picker / search. */
  readonly visitedSystems = new Map<number, string>();
  /**
   * Systems he targeted in the galaxy map (`FSDTarget`, every one in the journals): name and the star
   * class the game gave. They exist, so a saved boxel reaches at least that far (auto-boxel detector,
   * owner 2026-10-06).
   */
  readonly targetedSystems = new Map<number, { name: string; starClass: string }>();
  /**
   * The NavRoute finder's "Previous" list (owner, 2026-10-04): when each system was last arrived in
   * (jump, carrier jump or a load there), and its star class as the jump to it named it (StartJump).
   */
  readonly systemVisitedAt = new Map<number, string>();
  readonly systemStarClass = new Map<number, string>();

  /** Lazily built from {@link visitedSystems}; invalidated whenever that map changes. */
  visitedSystemNames: Set<string> | null = null;
  /** {@link visitedSystems} the other way round, by lower-case name: made at the first sale, kept up from then on. */
  visitedAddressByName: Map<string, number> | null = null;
  /**
   * Merged `Scan` rows for bodies in-system (basic + detailed) for system map / exploration estimates.
   * Key: `${systemAddress}:${bodyId}` (not cleared on jump — keyed by address).
   */
  readonly explorationScans = new Map<string, ExplorationScanRecord>();

  /**
   * Scan rows kept for their physics after the commander sold the system's cartographic data.
   *
   * Selling clears {@link explorationScans} for that system, because everything the app says about
   * payouts, first discovery and first mapping has to go with it. That was right for value and
   * wrong for everything else: the same record carries surface gravity, materials, solid
   * composition and — through the system's star rows — the body's host star. The commander sells
   * almost everything, so 13,713 scanned bodies had shrunk to 676 usable scan rows across 75
   * systems, and the matcher was scoring history with the star and composition terms permanently
   * blank.
   *
   * Nothing that computes credits, eligibility or map state may read this map. It is physics only:
   * what the body is, never what it is worth. {@link physicsExplorationScan} is the one accessor.
   */
  // Packed by system, unpacked where something asks (packedSoldScans.ts).
  readonly soldExplorationScans = new PackedSoldScans();
  /** Sold bodies' scans read their lists from there (soldScanLists.ts). */
  readonly soldScanLists = new SoldScanLists((k) => this.explorationScans.get(k) ?? this.soldExplorationScans.get(k));
  /** Packed by system as well (packedBodies.ts): `get` to read one, `edit` to change it, `withLife` to walk them. */
  readonly bodies = new PackedBodies(this.soldScanLists);

  /**
   * Every body whose cartographic data has been sold, for good.
   *
   * Scanning a sold body again moves its row back into {@link explorationScans} (the live copy is the
   * better physics), and until now that also put its value back into the unsold total — the arrival
   * star of a home system, every time he came back. Universal Cartographics does not buy the same
   * body twice, so the value estimate skips these keys (owner, 2026-09-25: a re-scan after a sale
   * does not count again). Data lost on death is *not* added here: it can be scanned and sold again.
   */
  readonly soldBodyKeys = new Set<string>();

  /**
   * Bumped on every write to {@link explorationScans}. Consumers cache per-system indexes and
   * per-body computations keyed on this — records are replaced rather than mutated, so map size
   * alone is not a safe signature.
   */
  explorationScansRevision = 0;

  /** Moves each time the store is emptied to be read again: work that ran across it has seen half a store. */
  timesEmptied = 0;
  /**
   * Moves when the whole history was exchanged for one read anew (journalRebuild.ts): the same systems and bodies, with
   * more or better figures. What is worked out from them and kept by their numbers alone has this in its key.
   */
  historyRevision = 0;

  /** Moves when a scan, on foot or by the composition scanner, names a species on a body (ownFinds.ts). */
  organicLocksRevision = 0;
  /**
   * What cartographic data has actually paid, per system.
   *
   * The journal reports a sale, not a price list: `MultiSellExplorationData` carries one
   * `TotalEarnings` for a batch of systems and only `NumBodies` to tell them apart. So the batch is
   * **apportioned** by body count — a system with twice the bodies is credited twice the earnings.
   * That is an estimate of a real number rather than a real number, and anything that shows it has
   * to say so; it is still far closer to the truth than the per-body model, which never sees a
   * bonus or a discount and cannot know what the commander chose to sell.
   *
   * Recorded before the sale clears the system's scan rows, or there would be nothing left to
   * attribute it to.
   */
  readonly soldExplorationBySystem = new Map<number, SoldTally>();

  /**
   * What exobiology has actually paid, per system.
   *
   * Exact, unlike the exploration side. `SellOrganicData` names a value and a bonus per species, and
   * the pending-sale queue still knows which body each completed sample came from — so the credits
   * land on the system the commander actually walked on rather than the station he sold at.
   */
  readonly soldOrganicBySystem = new Map<number, SoldTally>();

  /**
   * EDSM fallback rows for system map only (no journal `Scan` in merged logs for that system).
   * Cleared per body when a real journal {@link mergeExplorationScan} arrives.
   */
  readonly edsmExplorationByKey = new Map<string, ExplorationScanRecord>();

  /**
   * Systems looked up from Spansh (see `remoteSystems.ts`). Not journal data: not in the merge cache,
   * not cleared by a re-merge, not counted anywhere the commander's own record is. The map shows them where the
   * journals have nothing, and fills in the bodies his own scans lack (owner 2026-12-05); his own always come first.
   */
  readonly remoteSystems = new Map<number, RemoteSystemRecord>();
  /** A lookup in flight or failed, per system — transient, for the screen to say so. */
  readonly remoteLookups = new Map<
    number,
    { starSystem: string; state: "loading" | "error"; error?: string; at?: number }
  >();
  /** Bodies with at least one journal `FSSBodySignals` line (FSS “scan” of that body); keyed globally, not current system only. */
  readonly fssBodySignalsBodyKeys = new Set<string>();
  /** Bodies that completed DSS probe mapping (`SAAScanComplete` in journal); keyed globally. */
  readonly dssMappedBodyKeys = new Set<string>();
  /**
   * Bodies that were mapped when their data left {@link dssMappedBodyKeys} (sold, or lost on death).
   * The value is gone, the mapping happened: the Notable card and overlay still show a sold body as
   * mapped (2026-09-30). Only read for rows of the sold archive — a live re-scan uses the live set.
   */
  readonly archivedDssMappedBodyKeys = new Set<string>();
  /**
   * First-mapper bonus eligibility frozen at `SAAScanComplete` from merged `Scan.WasMapped` at that time.
   * Later `Scan` lines often set `WasMapped: true` after your map; without this, DSS estimates wrongly drop the bonus.
   */
  readonly dssFirstMapperEligibleByBodyKey = new Map<string, boolean>();
  /** `SAAScanComplete`: `ProbesUsed` <= `EfficiencyTarget` — optional tail multiplier on mapped estimate. */
  readonly dssMappingEfficientByBodyKey = new Map<string, boolean>();
  /**
   * Twin moons: maps `systemAddress:bodyId` → the **barycentre** it shares with its twin, from journal
   * `Parents` (`moonPairBarycentreId`; the parent planet until 2026-10-04, hence the name). Lets FSS/DSS
   * propagate before both moons have a full merged `Scan` row.
   */
  readonly orbitParentPlanetByBody = new Map<string, number>();
  lastEventIso: string | null = null;
  /**
   * Where the commander is, from the journal (journalEvents.noteAboard): a `Died` loses the cartographic data only with
   * the ship (owner 2026-11-11). Null when not known yet (a start from the cache): treated as the ship, as before.
   */
  aboard: "ship" | "srv" | "foot" | "other" | null = null;

  /**
   * Sliding window of merged journal JSON lines in **time order** (oldest → newest).
   * Used only to resolve `Body` / `BodyName` from the nearest prior journal entry for a given
   * `systemAddress` + body id — **not** tied to the commander's “current” system.
   */
  readonly footJournalContextBuffer: JournalLine[] = [];

  /**
   * Exobiology analyse progress per body + codex identity (from ScanOrganic).
   * Key: `${systemAddress}:${bodyId}::${speciesKey}`
   */
  readonly organicAnalyseByKey = new Map<string, OrganicAnalyseProgress>();
  /**
   * Latest `WasFootfalled` from journal detailed scans per body (systemAddress:bodyId).
   * false = no footfall yet at time of that scan; used with Disembark to detect first footfall.
   */
  readonly bodyDetailedFootfallState = new Map<string, boolean>();
  /**
   * Footfall and mapping as tri-states with provenance — INCLUDE-BODY-IDS Phase 3.
   *
   * {@link bodyDetailedFootfallState} above is now a **projection** of `bodyFootfallFlag`, kept
   * because the payout path and the merge cache both speak boolean. Everything writes through
   * {@link observeFootfall} / {@link observeMapped}, so the two cannot drift, and the sticky-`true`
   * rule now applies to the payout path as well rather than only to the new surface.
   *
   * The flags carry what a bare boolean cannot: **when** the claim was made, and by whom. A `false`
   * is only true as of its timestamp, and rung 2 of the target ladder is meaningless without a date
   * (§1.5, §2.7).
   */
  readonly bodyFootfallFlag = new Map<string, ObservedFlag>();
  readonly bodyMappedFlag = new Map<string, ObservedFlag>();

  /** Bodies where this commander gets first-footfall organic payout (1× + 4× bonus = 5× list in valuation). */
  readonly firstFootfallBodies = new Set<string>();

  /**
   * Signs of life per system, read off the arrival line (owner, 2026-09-25).
   *
   * Tewi C 5 — a 95M body in the Bubble — showed ×5 and paid ×1: planets in populated systems never
   * show a first footfall, whatever a scan's `WasFootfalled` says. The owner's sales agree: no sale
   * from a populated system (98) or a colony (10) needs a bonus to explain it.
   *
   * His order of checks, each one a sign that somebody is here:
   *
   *   0. `WasDiscovered: false` on the arrival star — this commander is the first in the system, so
   *      none of the rest can apply and the planet's own scan decides. See
   *      {@link noFirstFootfallInSystem}; the star's scan lands after the jump, so it is read there.
   *   1. `Population` > 0 → `populated`.
   *   2. Security or government other than anarchy / none → `facility` (a detention centre has no
   *      people but a Prison government).
   *   3. A controlling faction → `claimed` when that is all there is (a colonisation claim under
   *      construction: Luyten 143-23 and Col 285 Sector AK-W b16-5 read like this and are colonies
   *      now), `facility` otherwise.
   *   4. Only when the journal shows none of these: the list of systems Frontier populated.
   */
  readonly systemLife = new Map<number, SystemLife>();

  /**
   * Species this commander has a codex page for, by `codexSpeciesKey` (B4).
   *
   * Collected from every `CodexEntry` in the merged journals, colour variant stripped: the variant is
   * a fact about the host star, and the same species is amethyst in one system and emerald in the
   * next. What the app does with it is the opposite of a warning — a species *missing* from here is
   * the one a codex hunter wants to fly to.
   */
  readonly codexLoggedSpecies = new Set<string>();
  /** `region|species|colour` (and `region|species|*`) for every organic codex entry — [CODEX], shared/codexLog.ts. */
  readonly codexRegionLogged = new Set<string>();
  /**
   * `regionJoinKey|entryKey` for every `CodexEntry`, any category (stars, planets, geology, plants,
   * space life) — the Codex map colours EDSM's systems by these (owner, 2026-09-27).
   */
  readonly codexMapLogged = new Set<string>();
  /**
   * `speciesKey|regionJoinKey|systemAddress` → earliest timestamp, for every biological `CodexEntry`.
   * The species rarity adds the ones newer than its EDSM dump, so the tiers and region counts move
   * with what the commander logs (owner, 2026-09-27: "make it dynamic").
   */
  readonly codexSightings = new Map<string, string>();
  /**
   * Achievements: `regionJoinKey|entryKey` → earliest time the plant counted, by its codex line (a comp
   * scan, a first sample) or its third sample. Journals only.
   */
  readonly achievementDone = new Map<string, string>();
  /** Region of each system from its `CodexEntry` lines (the only journal event naming one). */
  readonly codexRegionBySystem = new Map<number, string>();
  /**
   * Bodies the codex logged as a green gas giant: `bodyKey` → codex id (shared/greenGasGiant.ts). The
   * codex line's own `BodyID` is the body the ship was at, not the one scanned (2026-10-08), so the
   * body is the fitting gas giant scanned with it (shared/greenCodexMatch.ts).
   */
  readonly greenCodexBodies = new Map<string, string>();
  readonly greenCodexMatcher = createGreenCodexMatcher();
  /** Systems where the codex logged a K10-Type Anomaly — an NSP that only spawns around green gas giants. */
  readonly k10Systems = new Set<number>();
  /**
   * Notable stellar phenomena this commander met, per system (owner, 2026-09-30: "check how they are
   * reported"): the FSS says one is there on arrival (`$Fixed_Event_Life_…`, type Codex), and a
   * `CodexEntry` of a phenomenon family names it once he drops in. Names, or "" for a signal not yet named.
   */
  readonly nspSeen = new Map<number, string[]>();
  /** The achievement the commander tracks (a user preference, not journal state). */
  trackedAchievementId: string | null = null;

  /**
   * How long this commander's own trips actually take, in minutes (B5).
   *
   * The triage screen ships with medians measured from one commander's 244 journals — 1.2 minutes to
   * land, 2.5 to sample a genus — and those are *this* commander's habits, not a constant of the
   * game. Somebody who flies an Anaconda and takes their time is not somebody in a Mandalay who does
   * not. B5 asked for knobs; the app can measure instead, from the journals it already reads, and a
   * measured number beats one the user has to guess at.
   *
   * Collected on replay: `SupercruiseExit` to `Touchdown` on the same body, and the first
   * `ScanOrganic` sample of a species to its `Analyse`.
   */
  readonly landingMinutesSamples: number[] = [];
  readonly samplingMinutesSamples: number[] = [];
  /** Open legs, cleared as they complete. Not persisted: a half-finished trip is not a measurement. */
  scExitAt: { at: number; body: string } | null = null;
  organicRunStartedAt = new Map<string, number>();
  /** The run finished last, for the time on its "Complete" card. Not persisted: the card stays up for a minute. */
  organicRunDone: { key: string; startedAt: number; endedAt: number } | null = null;
  /** Completed samples (3× Analyse) not removed by SellOrganicData / Died — FIFO for sales without body on BioData. */
  pendingOrganicSales: PendingOrganicSample[] = [];

  /** SystemAddress values where journal reported `FSSAllBodiesFound` (FSS discovery pass finished). */
  readonly fssAllBodiesCompleteSystems = new Set<number>();
  /**
   * Authoritative body tally from journal `FSSAllBodiesFound.Count` when present (stars/planets/moons count).
   */
  readonly fssAllBodiesFoundCountBySystem = new Map<number, number>();
  /**
   * Latest merged journal `FSSDiscoveryScan` (honk) per system.
   * `bodyCount` is bodies only (stars/planets/moons); `nonBodies` is the rings and belts it counted beside them (absent
   * in a cache written before it was kept: only the chances of server/systemHolds.ts use it); `progress` is 0–1 FSS discovery progress.
   */
  readonly fssDiscoveryScanBySystem = new Map<
    number,
    { systemName: string; bodyCount: number; progress: number; nonBodies?: number }
  >();
  /**
   * Every system's body count by its last discovery scan, kept after the data is sold (owner 2026-12-05: "fix the honk
   * gap after a sale"). A sale clears `fssDiscoveryScanBySystem` (the value and the FSS progress start again), which
   * left the body checks, the metallicity panel's own systems and the Scan route's totals without the count of every
   * system he had sold. Read through `systemBodyCount`. Cleared by a full reset only. An `FSSAllBodiesFound` count is
   * kept here too (a one- or two-star system can be finished without a honk; the sale clears that map as well).
   */
  readonly honkBodyCountBySystem = new Map<number, number>();

  /**
   * Whether each system's **main star** had been discovered before this commander scanned it.
   *
   * Populated from `Scan`, which is the only event that carries `WasDiscovered`. It used to be fed
   * from `FSDJump` / `CarrierJump`, which never carry it — measured across this commander's 244
   * journals, the field appears on 0 of 6,549 of those events — so the map was permanently empty and
   * the "FIRST" badge that reads it had never once rendered.
   *
   * Keyed on the main star rather than on any body because that is what the badge claims. A body can
   * be undiscovered inside a system somebody else found: of the 1,159 systems where this commander
   * was first to scan *something*, 672 had a primary that was already known. Counting those as a
   * system discovery would inflate the badge nearly threefold.
   *
   * Absent means "no main-star scan yet", which is not the same as `true` — 1,417 of 2,847 visited
   * systems have no `BodyID 0` scan at all, and the badge must stay silent for those rather than
   * claim the system was already found.
   */
  readonly mainStarWasDiscoveredBySystem = new Map<number, boolean>();
  /**
   * How good the evidence behind each {@link mainStarWasDiscoveredBySystem} entry is: `0` for the
   * arrival star, `1` for a body-zero fallback. A better source replaces a worse one whenever it
   * turns up, and journals do not arrive in body order.
   *
   * Not persisted: it only resolves ties while merging, and a replay rebuilds it.
   */
  readonly mainStarSourceRankBySystem = new Map<number, number>();
  remainingJumpsInRoute: number | null = null;
}
