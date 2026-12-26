/*
  The store's session fields: the ship and its live files, the user's switches, the screen's
  focus, the surface marks, and the memos and positions declared last (1.4.4 class refactor). Declarations only, in
  their original order, after GameStateJournalFields'; GameStateStore (gameState.ts) extends this class, so every field
  is still an own property of the store, initialised in the same order as before.
*/
import { EMPTY_EXO_FILTER, type ExoFilter } from "../shared/exoFilter.js";
import type { BodyExoState, ExplorationScanRecord, HudPrefsDTO, PhotoStampPrefs } from "../shared/types.js";
import { DEFAULT_SYSTEM_CARD_CHIPS, type SystemCardChipsPrefs } from "../shared/systemCardChips.js";
import { DEFAULT_STAR_PREDICTIONS, type StarPredictionMode } from "../shared/starPredictions.js";
import type { JournalHistoryPreset } from "../shared/journalHistoryPreset.js";
import { JOURNAL_POLL_DEFAULT_MS, STATUS_POLL_DEFAULT_MS } from "../shared/pollRates.js";
import { RADAR_RADIUS_DEFAULT_M } from "../shared/radarRadius.js";
import type { FootTravelFix, StatusDestination } from "./footTravelStatus.js";
import type { ExoOrganicTrackerInternal } from "./exoOrganicTracker.js";
import type { SurfaceMark } from "./surfaceMarksFile.js";
import type { NavRouteWaypointDTO } from "./navRouteFuel.js";
import { emptyFsdFuel, type FsdFuelState } from "../shared/fsdFuel.js";
import { newFsdWear, type FsdWearState } from "../shared/fsdWear.js";
import { newOwnAssets, type OwnAssetsState } from "../shared/ownAssets.js";
import { newJumponium, type JumponiumState } from "../shared/jumponium.js";
import { newEngineering, type EngineeringState } from "../shared/engineeringState.js";
import { newShipDamage, type ShipDamageState } from "../shared/shipDamage.js";
import { emptyJumpRange, type JumpRangeState } from "../shared/jumpRange.js";
import type { ShipFlight } from "../shared/dto/routeSystem.js";
import { GameStateJournalFields } from "./gameStateFieldsJournal.js";

export class GameStateSessionFields extends GameStateJournalFields {
  /** Journal `Loadout` / `LoadGame` — FSD range with minimal fuel (Ly). */
  loadoutMaxJumpRangeLy: number | null = null;
  /** Journal `Loadout`: the ship flown (`Ship`, journal id), its own name (`ShipName`) and its hold (`CargoCapacity`, t). */
  loadoutShipType: string | null = null;
  loadoutShipName: string | null = null;
  loadoutCargoCapacityT: number | null = null;
  /** From journal `Loadout.FuelCapacity` (tonnes). */
  loadoutFuelMainCapacityT: number | null = null;
  loadoutFuelReserveCapacityT: number | null = null;
  /** Latest `FSDJump` sample for fuel-per-ly calibration. */
  lastFsdJumpFuelUsedT: number | null = null;
  lastFsdJumpDistLy: number | null = null;
  /** The FSD is supercharged (`JetConeBoost`'s BoostValue) until the next jump; null when it is not. */
  jetConeBoost: number | null = null;
  /** The full jump range as flown: boosted jumps and economical-route hops left out (shared/jumpRange.ts). */
  jumpRange: JumpRangeState = emptyJumpRange();
  /** The drive's fuel per jump, fitted on the commander's jumps (shared/fsdFuel.ts). */
  fsdFuel: FsdFuelState = emptyFsdFuel();
  /** The FSD's health from Loadout and its wear per neutron supercharge (shared/fsdWear.ts, plan 8.4). */
  fsdWear: FsdWearState = newFsdWear();
  /** The ship's damage part by part, for the HUD's Ship section (shared/shipDamage.ts, discuss item 32). */
  shipDamage: ShipDamageState = newShipDamage();
  /** The commander's own fleet carrier and colonised systems (shared/ownAssets.ts), for the map's badges. */
  ownAssets: OwnAssetsState = newOwnAssets();
  /** Raw materials aboard and the FSD injections made (shared/jumponium.ts). */
  jumponium: JumponiumState = newJumponium();
  /** Every owned ship with its modules and engineering, engineers, suits and the locker (shared/engineeringState.ts). */
  engineering: EngineeringState = newEngineering();
  /** Counts the Engineering state's changes this run (not cached), so a client asks again only when it moved. */
  engineeringRev = 0;
  /** Live `Status.json` cargo (tonnes): the ship's mass now, for forecasts (the samples use the journal's, fsdFuel.ts). */
  liveStatusCargoT: number | null = null;
  /** When that cargo was read (ms): a jump the journal has no cargo for may take it only if made then. */
  liveStatusCargoAtMs: number | null = null;

  /** From live `Status.json` poll (tonnes); null when file missing or parse failed. */
  liveStatusFuelMainT: number | null = null;
  /**
   * The main tank's last known level (t) and when (owner, 2026-10-30: "log the last known fuel level instead of
   * assuming the fuel is full if the game is not running"): live Status.json while it has fuel, else the journal's
   * last word on it (LoadGame, FSDJump, FuelScoop, refuels, the reservoir). Another ship or a death: unknown.
   */
  lastFuelMainT: number | null = null;
  lastFuelAt: string | null = null;
  /** Whether Elite runs (gamePresence.ts, the desktop app only); null when not known. */
  gameRunning: boolean | null = null;
  liveStatusFuelReserveT: number | null = null;
  lastLiveShipFuelPushKey: string | null = null;

  /**
   * Parsed `NavRoute.json` from the journal folder (live file; not journal-cached), while it agrees with the game's
   * last FSDTarget ({@link navRouteAgrees}); null when it does not.
   */
  liveNavRoute: NavRouteWaypointDTO[] | null = null;
  /** The file as last read, agreeing or not, and when the game wrote it (its `timestamp`, ms; null when unknown). */
  liveNavRouteFile: NavRouteWaypointDTO[] | null = null;
  liveNavRouteFileAtMs: number | null = null;
  /**
   * The file a FSDTarget last found wrong (its systems and when it was written): still wrong after that target is spent
   * on arrival, until the game rewrites the file (code review 2026-11-02: the old route came back at the destination).
   */
  rejectedNavRouteKey: string | null = null;
  lastLiveNavRoutePushKey: string | null = null;

  /** User pref: extra lines on a branded panel snapshot (Options), all off by default. */
  photoStamp: PhotoStampPrefs = { commander: false, system: false, timestamp: false };
  /** User pref: the header System card's chips, his order, two rows (plan-1.4.6 §91); the old row by default. */
  systemCardChips: SystemCardChipsPrefs = DEFAULT_SYSTEM_CARD_CHIPS;
  /** The body the sample run in progress is on. */
  footSessionBodyKey: string | null = null;

  /** Electron overlay: live organic sample distance (see `exoOrganicTracker.ts`). */
  exoOrganicTracker: ExoOrganicTrackerInternal | null = null;
  /** Latest Status.json fix; updated on poll when overlay may be active. */
  exoOrganicLastFix: FootTravelFix | null = null;
  /** Latest `Status.json` `Destination` (targeted body), for the HUD; null when none is set. */
  statusDestination: StatusDestination | null = null;
  /**
   * The system locked in the nav panel (`FSDTarget`), which fires well before the countdown. Cleared
   * on arriving there. Second rung of the next-jump ladder, see {@link nextJumpTarget}.
   * `remaining`: the line's RemainingJumpsInRoute, when it came with a plotted route (checks NavRoute.json against it).
   */
  fsdTarget: { starSystem: string; systemAddress: number; starClass: string; at: string; remaining?: number } | null = null;
  /**
   * The boxel system last put on the clipboard (server/boxelRun.ts), for the HUD's next-jump card:
   * "Copied … · boxel run". Not journal state; this session only.
   */
  boxelCopied: { name: string; at: string; run: boolean; source?: "boxel" | "neutron" } | null = null;
  /**
   * Bumped whenever something the Boxels screen shows changes without a jump: a route plotted, a
   * system targeted, a run started or finished, a system copied. The screen re-reads on a change.
   */
  boxelsRevision = 0;
  /** Last hyperspace target from `StartJump`, for the HUD's next-jump card. See AppSnapshot.jumpTarget. */
  lastJumpTarget: {
    starSystem: string;
    systemAddress: number;
    starClass: string;
    at: string;
    arrived: boolean;
  } | null = null;
  /**
   * A hyperspace jump under way, for the HUD's "Hyperspace jump in progress" (owner 2026-12-10): set by StartJump
   * (JumpType Hyperspace), kept through the FSDTarget the game writes for the next hop mid-jump, cleared by FSDJump or
   * by whatever else ends it (Location, LoadGame, Died, Resurrect, Shutdown). Session only: never in the journal cache.
   * The jump under way (hyperspaceJump.ts). `targetPos`: the target's place on the route when the jump started, kept
   * because a one-jump route is cleared mid-jump (NavRouteClear ~6 s after StartJump empties NavRoute.json).
   */
  hyperspaceJump: {
    starSystem: string;
    systemAddress: number;
    starClass: string;
    at: string;
    taxi?: boolean;
    targetPos?: [number, number, number];
    /** The tank and cargo when it started (review 2026-12-11: the game may write the lower fuel during the tunnel). */
    fuelT0?: number;
    cargoT0?: number;
  } | null = null;

  /**
   * How often the two live files are re-read, in milliseconds. Both were compiled-in constants.
   *
   * Kept on the store rather than in the timer closures so one place answers "what is it now" for
   * `/api/status`, the settings route and the persisted preferences file. Changing either re-arms
   * its timer immediately — see `edexoBootstrap.applyPollRates`.
   */
  statusPollMs = STATUS_POLL_DEFAULT_MS;
  journalPollMs = JOURNAL_POLL_DEFAULT_MS;

  /**
   * How far the sample radar draws, in metres. See `shared/radarRadius.ts` for why it moved off a
   * constant. Server-side rather than a launcher preference because the radar's DTO carries it, and
   * the HUD and the app both read that one field.
   */
  minimapRadiusM = RADAR_RADIUS_DEFAULT_M;

  /**
   * Which species and bodies the commander wants on screen (shared/exoFilter.ts). Empty to start with, so everything
   * is shown; it never reaches the matcher or the chances.
   */
  exoFilter: ExoFilter = EMPTY_EXO_FILTER;
  /** Mirrored launcher HUD settings, see AppSnapshot.hudPrefs. */
  hudPrefs: HudPrefsDTO | null = null;

  /**
   * Look the destination system up on EDSM as soon as the commander jumps into it (§50).
   *
   * **Default off, and it stays off until the commander stores their own EDSM key**, because turning
   * it on sends the name of every system they enter to a third party. That is not a preference like
   * a temperature unit; it is a standing consent to outbound traffic, so it is opt-in twice over.
   */
  edsmAutoFetchEnabled = false;

  /**
   * Send discoveries to Canonn Research (§CAPI).
   *
   * **Default off**, and unlike the EDSM toggle there is no second key to hide behind: Canonn's
   * endpoint is unauthenticated and takes the journal line verbatim with the commander's name on it.
   * So the switch itself is the whole consent, and the option that offers it says so in those words.
   */
  canonnUploadEnabled = false;

  /**
   * Send live exploration and exobiology events to EDDN (owner, 2026-09-24).
   *
   * **Default off**, like Canonn: the switch is the whole consent. EDDN takes the commander name as
   * `uploaderID` and hashes it before relaying; everything else personal is stripped. See
   * `eddnUpload.ts`.
   */
  eddnUploadEnabled = false;

  /**
   * Send the same live events to EDEXO-API, EDEXO's own galaxy service (owner, 2026-12-06). Default off, the switch
   * is the consent; no commander name is sent. See `edexoApiUploader.ts`.
   */
  edexoApiUploadEnabled = false;

  /**
   * Spansh and EDSM as EDEXO-API's backup (owner 2026-12-10: "if EDEXO-API is on, users can only send data and have
   * other API services as backup, if enabled"; on by default, his pick). Read through lookupPolicy.ts; no effect
   * while EDEXO-API is not online (Spansh and EDSM are asked as before then).
   */
  lookupBackupEnabled = true;
  /** Options' choice of three (review 2026-12-11 §1.5; lookupPolicy.ts): EDEXO-API then Spansh / EDSM by default. */
  lookupMode: "api-then-others" | "api-only" | "others-only" = "api-then-others";
  /** EDSM's Receive box: whether EDEXO asks EDSM anything (lookupPolicy.ts). */
  edsmLookupsEnabled = true;

  /**
   * The app version the "share your discoveries?" question was last answered in, either way (null: never). Owner
   * 2026-12-06: ask when neither EDDN nor EDEXO-API sending is on; 2026-12-10: once per update, only while both are
   * off ("prompt once an update if they have both EDDN and EDEXO disabled, in a nice tone").
   */
  contributePromptAnsweredIn: string | null = null;

  /**
   * Contributing the journal itself to EDSM, the way EDMC and EDDiscovery do.
   *
   * **Default off, and gated on the API key like auto-fetch** — but this one sends far more than the
   * name of the system you are in. It sends the game's own journal lines, minus the ~250 event types
   * EDSM publishes as unwanted. The Options panel says that in those words before the switch.
   *
   * Separate from {@link edsmAutoFetchEnabled} on purpose: reading somebody's data and handing them
   * yours are different decisions, and a commander who wants the first is not thereby agreeing to
   * the second.
   */
  edsmUploadEnabled = false;

  /**
   * Keep sending while the commander plays.
   *
   * A second switch under {@link edsmUploadEnabled}, because "I will contribute my journal" and "do
   * it without asking me again" are not the same promise. It runs the ordinary catch-up on a timer
   * rather than tailing the journal into a second queue: the catch-up already skips files whose size
   * has not moved, so a tick with nothing new is a few hundred `stat` calls and no network at all,
   * and one code path that is tested beats two that have to agree with each other.
   */
  edsmLiveUploadEnabled = false;

  /** This session's view of the catch-up run, for the panel. Not persisted — it describes a run. */
  edsmUploadProgress: import("./edsmCatchUp.js").EdsmCatchUpProgress | null = null;

  /**
   * This session's tally of what actually went to Canonn.
   *
   * Not persisted: a count that survives a restart says nothing about what the commander is doing
   * now, and the option's job is to show that the switch is doing something rather than to keep
   * a lifetime score.
   */
  canonnUploadSent = 0;
  canonnUploadFailed = 0;

  /** This session's tally of what EDDN accepted and refused. Not persisted, for the same reason. */
  eddnUploadSent = 0;
  eddnUploadFailed = 0;

  /** This session's tally for EDEXO-API (messages), and how many wait for the service. */
  edexoApiUploadSent = 0;
  edexoApiUploadFailed = 0;
  /** Messages waiting for EDEXO-API (set by communityUploads.ts to its sender's queue). */
  edexoApiPending: () => number = () => 0;

  /**
   * How much journal history to merge: all logs in the folder, or a rolling window from “now”.
   * Separately persisted in user settings JSON (not part of the journal merge payload).
   */
  journalHistoryPreset: JournalHistoryPreset = "all";

  /**
   * System map `+` / `++` thresholds (CR per species: list × 5 if this commander has first-footfall on the body, else × 1).
   * Clamped to 1M…20M; `++` is always strictly greater than `+`.
   */
  exoMapTierPlusMinCr = 10_000_000;
  exoMapTierPlusPlusMinCr = 17_000_000;

  /** When true, header “Data value” includes estimated FSS/DSS UC value from merged scans (see Options). */
  includeExplorationScanDataInDataValue = false;
  /**
   * Data value counts the +30 % Pranav Antal exobiology sale bonus (owner, 2026-10-03). Off by default:
   * whether a sale gets it depends on where the commander sells, which the app does not follow.
   */
  pranavAntalBonus = false;
  /**
   * Data value counts exploration data sold at a fleet carrier, which keeps 25 % (owner, 2026-10-03:
   * his carrier sales came in 25 % under the system map). Off by default; where he sells is his choice.
   */
  sellAtFleetCarrier = false;
  /** What the star predictor is used for outside the Boxels screen (shared/starPredictions.ts). */
  starPredictions: StarPredictionMode = DEFAULT_STAR_PREDICTIONS;
  /**
   * The data feeder's entries (the app menu's Data feeder, the launcher's Spansh dump import): off by default. A
   * developer tool; the profiles ship built.
   */
  feederEnabled = false;
  /**
   * The owner's build only: the [PHOTO] mark on plants that need a photograph and the Plants to photograph entry. Off
   * by default, like every developer tool.
   */
  photoMode = false;
  /**
   * The carrier is the commander's own: of the 25 % the sale keeps, 10 % goes into the carrier's bank,
   * which he can take back, so his real cost is 15 % (owner, 2026-10-04).
   */
  fleetCarrierIsOwn = false;

  /** Consumed once in `buildSnapshot` so the client can select that bio body tab. */
  pendingUiAutoSelectBodyKey: string | null = null;
  /** …he asked for that body himself (targeted it, or a notice's Show): opened even when his filter leaves it out. */
  pendingUiAutoSelectByHand = false;

  /** Web client POST — which planetary body tab is active (for Exo-Candidates overlay). */
  uiSelectedBodyKey: string | null = null;

  /**
   * The body tabs' order as the app shows them (POST /api/ui/body-order), for the HUD's body line: the sorting and the
   * orbit groups are the app's. Empty until the app has sent one.
   */
  uiBodyOrder: string[] = [];

  /**
   * Targeting a body was his last choice, over the tab picked before it (owner, 2026-12-23: "targeting a body is a
   * manual override that changes to that body, but F1 and F2 still changes it"): the HUD shows the target until the
   * app picks another body.
   */
  targetLeads = false;

  /** Last journal Touchdown on a planet (commander). */
  overlayTouchdownBodyKey: string | null = null;
  /** The body the ship is at, as `system:body` — arrival body after a jump, then approach / drop / landing. */
  currentBodyKey: string | null = null;
  /** Supercruise, normal flight, landed or docked, from the journal's events (shipInSystem.ts), and when it last moved. */
  shipFlight: ShipFlight = "unknown";
  shipEventMs = 0;

  /**
   * Where the ship is parked, from `Touchdown` (A-list: the overlay minimap).
   *
   * The journal gives this one for free: every `Touchdown` carries `Latitude` and `Longitude` —
   * 32 of 32 in the owner's recent logs — so unlike a plant, the ship's position needs no live
   * `Status.json` capture and survives a restart of the app.
   *
   * Cleared on `Liftoff`, because the owner's rule is that the mark means "your ship is there", and
   * once it leaves, it is not.
   */
  surfaceShipMark: SurfaceMark | null = null;

  /**
   * Where each plant was sampled on the body currently under foot.
   *
   * **This cannot be recovered from history.** `ScanOrganic` does not carry coordinates — 0 of 38
   * in the owner's recent journals — so the only way to know where a plant was is to read
   * `Status.json` at the moment the scan lands, which means only scans taken while this app is
   * running can ever be placed. A replay of four years of logs yields nothing here, by construction.
   *
   * Kept for one body at a time: the map is "where have I walked on this rock", and marks from the
   * last one would be somewhere else entirely.
   */
  surfaceSampleMarks: SurfaceMark[] = [];

  /** Composition-scan waypoints (surfaceMarksFile.ts `codex`): live `CodexEntry` lines only, kept on disk. */
  surfaceCodexMarks: SurfaceMark[] = [];

  /** Where the commander left the SRV (exoOrganicTracker.ts `srvMarkLine`): live lines only, kept on disk. */
  surfaceSrvMark: SurfaceMark | null = null;

  /**
   * Live and sold scan records grouped by system (code review B2, 2026-09-28). Six places walked every
   * record in the store — over 100k after a long history — to find one system's, several of them on
   * every snapshot. Rebuilt only when {@link explorationScansRevision} moves, which every change to
   * either map does. Built and patched in gameStateScanIndex.ts.
   */
  scanIndexMemo: {
    key: string;
    live: Map<number, ExplorationScanRecord[]>;
    sold: Map<number, ExplorationScanRecord[]>;
  } | null = null;

  /**
   * `orbitParentPlanetByBody` by system (plan F, 2026-10-01): the sibling-moon lookup walked every
   * body in the store for each moon `Scan`. Same scheme as the scan index: a revision plus the size,
   * patched on the `Scan` path, rebuilt after anything else.
   */
  orbitParentRevision = 0;
  orbitParentMemo: { key: string; bySystem: Map<number, Map<number, number>> } | null = null;

  /**
   * The commander's own position in light years, from `FSDJump` / `CarrierJump` / `Location`.
   *
   * The app has always known *which* system the commander is in; it never kept **where that is**,
   * because nothing needed a coordinate until the sector map (§10.3). `StarPos` rides on all three
   * of those events, so this is a capture rather than a lookup — no EDSM call, no join.
   *
   * Null until the first such event. A journal replay fills it from the last one in the logs, which
   * is the right answer for a commander who has just started the app.
   */
  commanderPos: { x: number; y: number; z: number } | null = null;

  /**
   * Where each system the commander has been is, in light years.
   *
   * `commanderPos` above answers "where am I"; this answers "where was that". Nothing needed the
   * second question until the galaxy map had to plot the backlog: a list of systems worth flying to
   * is useless on a map that cannot place them. The coordinate rides on the same events, so this is
   * still a capture rather than a lookup — no EDSM call, no join.
   *
   * Only systems actually visited appear. A system known only from a Spansh export or an EDSM
   * hydration has no `StarPos` in this commander's journals and is simply absent, which the map
   * draws as "not placeable" rather than as the origin.
   */
  readonly systemPositions = new Map<number, { x: number; y: number; z: number }>();

  /** The bodies of each Spansh lookup, built once per fetch (gameStateBodyViews.ts). */
  remoteBodyCache = new Map<number, { fetchedAt: string; bodies: BodyExoState[] }>();

  /*
    Body keys per system, so the refresh looks at one system's bodies instead of filtering every bio
    body ever seen (~2 ms a snapshot on his journals, profiled 2026-10-01). Bodies are only ever
    added, or all cleared: the index is rebuilt when the count moves and dropped on clear/load.
    Keys, not objects, so a body replaced in the map is still read fresh.
  */
  bodyKeysBySystem: Map<number, string[]> | null = null;
  /**
   * Bumped whenever a body gains a confirmed colour variant, or the bodies are cleared or loaded:
   * the colour-outlier sweep (snapshot.ts) skips its pass over every body when this has not moved.
   */
  confirmedVariantsRevision = 0;
  bodyKeysIndexedAt = -1;
}
