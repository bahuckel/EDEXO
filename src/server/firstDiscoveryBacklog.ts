/**
 * What is still worth flying to: biology found and never collected, with the 5x still to be had.
 *
 * The prize is **first footfall**, which multiplies organic payouts by five and belongs to whoever
 * steps on the body first. A row here means the game says there is biology on this landable body,
 * the commander never sampled it, and nothing in the journal says anyone else walked it first. A body
 * they were first to walk on themselves stays until its plants are sampled: its 5x is theirs.
 *
 * This began as first-discovery systems only, on the reasoning that a system nobody had scanned on
 * arrival had bodies nobody had walked. True, but far too narrow: footfall is claimed per *body*,
 * and 538 of this commander's 831 qualifying bodies sit in systems already carrying someone else's
 * name. Gating on the system hid two thirds of the backlog.
 *
 * So both facts ride on every row instead of deciding membership:
 *
 *   - `firstDiscovery` — this commander scanned the main star before anyone. 293 bodies.
 *   - `footfallObserved` — the journal has actually reported this body unwalked, rather than simply
 *     never mentioning it. 608 of 831. The remaining 223 are unknowable rather than unclaimed, since
 *     `WasFootfalled` did not exist before 2025-09-29.
 *
 * The distinction matters because the panel cannot afford to promise a 5x it has no evidence for:
 * the commander finds out after flying there.
 *
 * `scripts/probes/first-discovery-probe.ts` derives the first-discovery subset straight from the merge
 * cache and is the reference this module is checked against.
 *
 * **Why this is not part of the snapshot.** Matching one body costs a few ms, so the whole set costs seconds.
 * `buildSnapshot` runs on every journal line; putting this inside it would stall the app on each
 * one. It is computed on demand behind an endpoint; each body's answer is kept until something it reads changes.
 */
import type {
  BacklogMapDTO,
  BacklogSystemDTO,
  FirstDiscoveryBacklogDTO,
  FirstDiscoveryBacklogRowDTO,
} from "../shared/types.js";
import { readFileSync } from "node:fs";
import type { GameStateStore } from "./gameState.js";
import { writeFileAtomicAsync } from "./atomicWrite.js";
import { shownSpeciesMatches } from "./matchSpecies.js";
import { runCandidatePipeline } from "./candidatePipeline.js";
import { runSliced, runSync } from "./sliced.js";
import { computeExoPayoutRangeFromMatches, payoutCandidates, resolveOrganicSlotCount } from "./exoPayoutRange.js";
import { matchCacheEpoch } from "./matchCacheEpoch.js";
import { getCachedPrices, getCachedSpeciesDatabase } from "./speciesDb.js";
import { footOrganicLocks } from "./organicLocks.js";
import { perfTime } from "./perf.js";
import { getProjectRoot } from "./paths.js";
import { regionForSystem } from "./regionMapData.js";
import { ownCodexBackupKeys } from "./sharedExomastery.js";
import { systemAddressOfBodyKey } from "../shared/bodyKey.js";
import { codexNewColoursInRegion } from "../shared/codexLog.js";

/**
 * Is the 5x still there, as far as anything has ever told us?
 *
 * `bodyFootfallFlag` is an ObservedFlag, so it has three states and only one of them disqualifies a
 * body. `true` means someone has walked it and the bonus is gone. `false` means nobody had, *as of*
 * whenever that was seen. `null` means nothing has ever reported either way — the normal case for a
 * body seen only through an FSS honk, and emphatically not the same as "walked".
 *
 * Treating null as disqualifying would empty the list; treating true as unknown would send the
 * commander across the galaxy for a bonus somebody already took. Only `true` excludes.
 *
 * The commander's own step sets it to `true` as well, so a body they were first on is asked for first.
 */
function footfallLost(store: GameStateStore, key: string): boolean {
  if (store.firstFootfallBodies.has(key)) return false;
  if (store.bodyFootfallFlag.get(key)?.value === true) return true;
  return store.bodyDetailedFootfallState.get(key) === true;
}

/**
 * Has anything ever actually reported that this body was unwalked?
 *
 * `WasFootfalled` did not exist in the journal until 2025-09-29, so for anything scanned before then
 * the field is not false, it is absent — and absent is not evidence. 203 of the 538 bodies outside
 * this commander's own discoveries are in exactly that state: plausibly untouched, but nothing has
 * ever said so.
 *
 * Both kinds are worth showing, because a body nobody has reported on is still probably unclaimed
 * out in the black. They must not look the same, though: a row that promises a 5x on no evidence
 * is the one failure this panel cannot afford, since the commander only finds out after the trip.
 *
 * The commander's own first footfall counts: it was read from just such a report.
 */
function footfallObserved(store: GameStateStore, key: string): boolean {
  return (
    store.firstFootfallBodies.has(key) ||
    store.bodyFootfallFlag.get(key)?.value === false || store.bodyDetailedFootfallState.get(key) === false
  );
}

/**
 * Every body that still has unclaimed biology and an unclaimed first footfall.
 *
 * First discovery is **not** a gate here, though it was at first. The 5x belongs to whoever steps on
 * a *body* first, and that is decided body by body: 538 qualifying bodies sit in systems somebody
 * else's name is on, and excluding them hid two thirds of the commander's own backlog. It is carried
 * as a label instead, because it is still the strongest evidence available — see `firstDiscovery`
 * and `footfallObserved` on the row.
 *
 * Sold systems stay in. A cartographic sale moves the physics to `soldExplorationScans` and never
 * touches `bodies`, so the signal count and the genus list survive it. Selling the *data* is not
 * the same as having collected the plants, and a system cashed in at a station is still full of
 * biology nobody has sampled. See tests/sellKeepsBiology.test.ts.
 */
function candidates(store: GameStateStore, withLost = false): string[] {
  const out: string[] = [];
  for (const b of store.bodies.withLife()) {
    if (!b.biologicalSignals || b.biologicalSignals <= 0) continue;
    // A foot lock means a ScanOrganic named something here — the body has been worked. Locks
    // survive SellOrganicData on purpose, so cashing in does not re-offer a stripped body.
    //
    // A composition scan is not that. It names the species from the ship, pays nothing, and leaves
    // the footfall unclaimed, so a body he comp-scanned is still worth the trip and stays in.
    if (footOrganicLocks(b.organicGenusLocks).length > 0) continue;
    if (!withLost && footfallLost(store, b.key)) continue;
    if (!b.landable) continue;
    out.push(b.key);
  }
  return out;
}

/**
 * The codex entries a body is worth a trip for: species never logged in the region (any colour) that
 * are the **only** likely candidate of their genus on the body, after the FSS or the DSS.
 *
 * Owner, 2026-10-01 (guild report): every candidate used to count, so a genus with two possible
 * species — one of them rare, with a low chance to spawn — sent commanders across the bubble for a
 * plant that is probably not there, and a body whose real plants were all sampled stayed on the list
 * for its leftover guesses. With one candidate per genus the species follows from the genus; with
 * two or more it is a guess, and a guess is not a reason to fly.
 */
export function codexWorthATrip(
  matches: readonly { unlikely?: boolean; entry: { displayName: string; genus: string } }[],
  logged: ReadonlySet<string>,
  region: string,
): string[] {
  const likely = matches.filter((m) => !m.unlikely);
  const perGenus = new Map<string, number>();
  for (const m of likely) {
    const g = m.entry.genus.trim().toLowerCase();
    perGenus.set(g, (perGenus.get(g) ?? 0) + 1);
  }
  return [
    ...new Set(
      likely
        .filter((m) => perGenus.get(m.entry.genus.trim().toLowerCase()) === 1)
        .filter((m) => codexNewColoursInRegion(logged, region, m.entry.displayName, null))
        .map((m) => m.entry.displayName),
    ),
  ];
}

/** One unworked bio body's payout range from the last pass: x5 unless somebody else walked it first, then x1. */
export interface BacklogBodyRange {
  minCr: number;
  maxCr: number;
}

/**
 * Every unworked bio body's range from the last finished pass, the ones the list leaves out (walked by others, no
 * codex entry) included: My discoveries prices bodies with it (GitHub issue 3). Null before the first pass.
 */
let bodyRanges: ReadonlyMap<string, BacklogBodyRange> | null = null;

export function computeFirstDiscoveryBacklog(store: GameStateStore): FirstDiscoveryBacklogDTO {
  return runSync(backlogSteps(store)).value;
}

interface BacklogPass {
  value: FirstDiscoveryBacklogDTO;
  /** A body's answer is not what the pass before said. */
  changed: boolean;
}

/**
 * What the last pass found out about each body, and from what: a pass takes a body again only when something it reads
 * has changed. One pass over 3,284 bodies is 12 s of work on a slow core, and a scan changes one system.
 */
interface BodyResult {
  from: string;
  row: FirstDiscoveryBacklogRowDTO | null;
  range: BacklogBodyRange | null;
}
/** Null before the first pass. */
let bodyResults: ReadonlyMap<string, BodyResult> | null = null;

/** A number for each record: they are replaced, never changed in place (speciesMatchContext.ts). */
const recordNumbers = new WeakMap<object, number>();
let lastRecordNumber = 0;
function numberOf(record: object | undefined): number {
  if (!record) return 0;
  let n = recordNumbers.get(record);
  if (!n) recordNumbers.set(record, (n = ++lastRecordNumber));
  return n;
}

/** Everything the matcher, the ranking and the row read of the body's system (speciesMatchContext.ts). */
function systemState(store: GameStateStore, addr: number): string {
  const at = addr === store.currentSystemAddress ? store.commanderPos : null;
  const p = store.systemPositions.get(addr);
  return [
    store.bodies.versionOf(addr),
    store.soldExplorationScans.versionOf(addr),
    store.liveScansInSystem(addr).map(numberOf).join(","),
    numberOf(store.remoteSystems.get(addr)),
    p ? `${p.x},${p.y},${p.z}` : "",
    at ? `${at.x},${at.y},${at.z}` : "",
    store.fssAllBodiesCompleteSystems.has(addr),
    store.commanderDiscoveredSystem(addr),
  ].join("|");
}

/** What the row reads of the body beside its own record. */
const bodyState = (store: GameStateStore, key: string): string => {
  const f = store.bodyFootfallFlag.get(key);
  const m = store.bodyMappedFlag.get(key);
  return `${store.firstFootfallBodies.has(key)}|${store.bodyDetailedFootfallState.get(key)}|${f?.value},${f?.seenAt}|${m?.value},${m?.seenAt}`;
};

/** The pass as steps, one body each, so `runSliced` can hand the event loop back between them. */
function* backlogSteps(store: GameStateStore): Generator<void, BacklogPass> {
  const db = getCachedSpeciesDatabase();
  const prices = getCachedPrices();

  const root = getProjectRoot();
  const backup = ownCodexBackupKeys();
  const logged = backup.size ? new Set([...store.codexRegionLogged, ...backup]) : store.codexRegionLogged;
  const regionOf = new Map<number, string | null>();
  const regionFor = (addr: number): string | null => {
    if (!regionOf.has(addr)) {
      const p = store.systemPositions.get(addr);
      regionOf.set(addr, p ? regionForSystem(root, p.x, p.y, p.z) : null);
    }
    return regionOf.get(addr)!;
  };

  /** One body's row and range; nulls where it has none. */
  const lookAt = (key: string): Omit<BodyResult, "from"> => {
    const none = { row: null, range: null };
    const b = store.bodies.get(key);
    if (!b?.scan) return none;
    const lost = footfallLost(store, b.key);
    const region = regionFor(b.systemAddress);
    /*
      The body tab's own chain (code review 2026-10-10, B1): the context from the whole system, the
      matcher, the ranking, the 1 % floors, the genus prior and the veto. It used a context of its own
      with four fields, so the position rules could not fire and Crystalline Shards, which need a
      companion body, were dropped from every row; and it never applied the floors the tab does.
    */
    const run = runCandidatePipeline(b, store, db, root);
    if (!run) return none;
    const { count: slots, source } = resolveOrganicSlotCount(b);
    if (slots <= 0 || source === "none") return none;

    const seen = store.bodyDetailedFootfallState.get(b.key);
    const payout = payoutCandidates(run.matches, b, db);
    const range = computeExoPayoutRangeFromMatches(
      payout.rows,
      prices,
      slots,
      source,
      lost ? 1 : 5,
      seen ?? null,
      true,
      store.bodyFootfallFlag.get(b.key),
      store.bodyMappedFlag.get(b.key),
      payout.found,
    );
    if (!range) return none;
    const bodyRange = { minCr: range.minCr, maxCr: range.maxCr };

    const codexNew = region && logged.size ? codexWorthATrip(shownSpeciesMatches(run.matches), logged, region) : [];
    if (lost && !codexNew.length) return { row: null, range: bodyRange };

    const row: FirstDiscoveryBacklogRowDTO = {
      bodyKey: b.key,
      systemAddress: b.systemAddress,
      starSystem: b.starSystem,
      bodyName: b.bodyName,
      biologicalSignals: b.biologicalSignals ?? 0,
      minCr: range.minCr,
      maxCr: range.maxCr,
      candidateCount: range.pricedCandidateCount,
      genusKnown: (b.genusHints?.length ?? 0) > 0,
      dssComplete: b.dssComplete,
      // Filled in per request by `withDistances`; see the field's own note.
      distanceLy: null,
      firstDiscovery: store.commanderDiscoveredSystem(b.systemAddress) === true,
      footfallObserved: footfallObserved(store, b.key),
      ...(codexNew.length ? { codexNew } : {}),
      ...(lost ? { footfallLost: true } : {}),
    };
    return { row, range: bodyRange };
  };

  const results = new Map<string, BodyResult>();
  // What every body's answer reads: the species files, how rare each is by now, and the codex.
  const all = [matchCacheEpoch(), store.codexRegionLogged.size, backup.size].join("|");
  let changed = false;
  let system = { addr: NaN, state: "" };
  // Bodies someone else walked are matched too, for their codex entries alone (see `footfallLost`).
  for (const key of candidates(store, true)) {
    yield;
    const addr = systemAddressOfBodyKey(key);
    if (addr !== system.addr) system = { addr, state: systemState(store, addr) };
    const from = `${all}#${system.state}#${bodyState(store, key)}`;
    const had = bodyResults?.get(key);
    if (had?.from === from) results.set(key, had);
    else {
      results.set(key, { from, ...lookAt(key) });
      changed = true;
    }
  }
  if (results.size !== bodyResults?.size) changed = true;
  bodyResults = results;

  const rows = [...results.values()].flatMap((r) => r.row ?? []);
  bodyRanges = new Map([...results].flatMap(([key, r]) => (r.range ? [[key, r.range] as const] : [])));

  // Floor first: the guaranteed number is the one a route should be planned on, and sorting by the
  // ceiling would put a body with one wild outlier candidate above a body that always pays well.
  rows.sort((a, b) => b.minCr - a.minCr || b.maxCr - a.maxCr || a.bodyKey.localeCompare(b.bodyKey));

  // The count is of the 5x backlog: the codex-only rows are not worth a trip for their money.
  const open = rows.filter((r) => !r.footfallLost);
  return {
    changed,
    value: {
      rows,
      systemCount: new Set(open.map((r) => r.systemAddress)).size,
      computedAt: new Date().toISOString(),
    },
  };
}

/**
 * Memoised across requests, because 15 s is far too long to spend on a panel the commander may
 * simply be re-opening.
 *
 * The key is the store's own change counters rather than a timer: the exploration revision moves
 * when a scan or a sale lands, and the body count moves when a new one is seen. A journal line that
 * changes none of them cannot change this list, so the cached answer is still correct.
 */
let cache: { key: string; inputs: string; who: string; at: number; value: FirstDiscoveryBacklogDTO } | null = null;

const whoOf = (store: GameStateStore): string => store.commanderFid ?? store.commanderName ?? "";

const cacheKey = (store: GameStateStore): string =>
  [
    store.bodies.size,
    store.explorationScansRevision,
    store.mainStarWasDiscoveredBySystem.size,
    store.firstFootfallBodies.size,
    store.lastEventIso ?? "",
  ].join("|");

/**
 * What the rows are made of, without the clock of the last journal line in {@link cacheKey}: while the game writes, that
 * one is new at every look, so a pass nobody waits for started again as soon as the last had ended.
 */
const inputsKey = (store: GameStateStore): string =>
  [
    store.bodies.size,
    store.explorationScansRevision,
    store.mainStarWasDiscoveredBySystem.size,
    store.firstFootfallBodies.size,
    store.bodyFootfallFlag.size,
    store.dssMappedBodyKeys.size,
    store.codexRegionLogged.size,
    store.organicAnalyseByKey.size,
  ].join("|");
/** The least time between two background passes when only the clock moved, for a change no counter above shows. */
const BACKGROUND_PASS_MS = 5 * 60_000;

/*
  The last finished list, kept on disk as well: a pass takes most of a minute, and after a start there was nothing to
  show until the first one had ended. One commander's list is never shown to another.
*/
let savedFile: string | null = null;
/** The commander the file was looked at for: once each. */
let savedReadFor: string | null = null;
let journalsBeingRead = (): boolean => false;

/**
 * Where the last list is kept between two runs of the app (set at start; nothing is written without it), and whether
 * the journals are being read: the store is empty or half full then, and a list made from it would be too.
 */
export function keepBacklogIn(file: string | null, beingRead: () => boolean = () => false): void {
  savedFile = file;
  savedReadFor = null;
  journalsBeingRead = beingRead;
}

const JOURNALS_LOOK_MS = 200;
async function journalsRead(): Promise<void> {
  while (journalsBeingRead()) await new Promise((r) => setTimeout(r, JOURNALS_LOOK_MS));
}

/** The list is about a megabyte, and while he scans it changes with every body. */
const SAVE_EVERY_MS = 5 * 60_000;
let savedAt = -Infinity;
let saveLater: ReturnType<typeof setTimeout> | undefined;

function saveLast(): void {
  if (!savedFile || !cache?.who) return;
  clearTimeout(saveLater);
  const wait = savedAt + SAVE_EVERY_MS - Date.now();
  if (wait > 0) {
    saveLater = setTimeout(saveLast, wait);
    saveLater.unref();
    return;
  }
  savedAt = Date.now();
  void writeFileAtomicAsync(savedFile, JSON.stringify({ formatVersion: 1, who: cache.who, value: cache.value })).catch((e: unknown) =>
    console.warn(`ED Exo Compare — the first-discovery backlog could not be saved: ${String(e)}`),
  );
}

function readSaved(who: string): void {
  if (!savedFile || !who || savedReadFor === who || cache?.who === who) return;
  savedReadFor = who;
  try {
    const j = JSON.parse(readFileSync(savedFile, "utf8")) as { formatVersion?: number; who?: unknown; value?: FirstDiscoveryBacklogDTO };
    if (j.formatVersion !== 1 || j.who !== who || !Array.isArray(j.value?.rows)) return;
    cache = { key: "", inputs: "", who, at: 0, value: j.value };
  } catch {
    /* none yet, or unreadable: the first pass makes it */
  }
}

/** The last finished list of this commander, however old; null before the first. */
function lastFinished(store: GameStateStore): FirstDiscoveryBacklogDTO | null {
  const who = whoOf(store);
  readSaved(who);
  return cache?.who === who ? cache.value : null;
}

export function firstDiscoveryBacklog(store: GameStateStore): FirstDiscoveryBacklogDTO {
  const key = cacheKey(store);
  if (cache && cache.key === key) return cache.value;
  const inputs = inputsKey(store);
  const value = perfTime("backlog.firstDiscovery", () => computeFirstDiscoveryBacklog(store));
  cache = { key, inputs, who: whoOf(store), at: Date.now(), value };
  return value;
}

/*
  The pass in slices (owner, 2026-10-09: the app went "Not Responding" for 20 s at start; the CPU
  profile had this pass, asked for by the galaxy map's "my systems", and the garbage collector it
  kept busy, on the main process's thread, which the windows share). Requests made while a pass runs
  wait for that one; a pass started for an older key is followed by a fresh one.
*/
let running: { key: string; done: Promise<FirstDiscoveryBacklogDTO> } | null = null;
/** Moves each time a sliced pass has found something new, so the galaxy map's `mineRev` asks for its systems again. */
let finishedPasses = 0;
export const backlogPassesFinished = (): number => finishedPasses;

export function firstDiscoveryBacklogSliced(store: GameStateStore): Promise<FirstDiscoveryBacklogDTO> {
  if (journalsBeingRead()) return journalsRead().then(() => firstDiscoveryBacklogSliced(store));
  const key = cacheKey(store);
  if (cache && cache.key === key) return Promise.resolve(cache.value);
  if (running?.key === key) return running.done;
  const inputs = inputsKey(store);
  const who = whoOf(store);
  const emptied = store.timesEmptied;
  const done = runSliced(backlogSteps(store)).then(({ value, changed }): FirstDiscoveryBacklogDTO | Promise<FirstDiscoveryBacklogDTO> => {
    // The store was emptied and filled again meanwhile (the game began a new journal, another folder): once more.
    if (journalsBeingRead() || store.timesEmptied !== emptied) {
      if (running?.done === done) running = null;
      bodyResults = null;
      return firstDiscoveryBacklogSliced(store);
    }
    cache = { key, inputs, who, at: Date.now(), value };
    if (changed) {
      finishedPasses++;
      saveLast();
    }
    if (running?.done === done) running = null;
    return value;
  });
  done.catch(() => {
    if (running?.done === done) running = null;
  });
  running = { key, done };
  return done;
}

/**
 * The last finished backlog at once (empty before the first), with a fresh pass started in the background when what the
 * rows are made of has changed — for "my systems", which must answer without waiting. One pass at a time: the map asks
 * again when a pass has finished, and gets what changed meanwhile then.
 */
export function firstDiscoveryBacklogNow(store: GameStateStore): FirstDiscoveryBacklogDTO {
  const last = lastFinished(store);
  const due =
    !last || cache!.inputs !== inputsKey(store) || (cache!.key !== cacheKey(store) && Date.now() - cache!.at > BACKGROUND_PASS_MS);
  if (due && !running && !journalsBeingRead()) void firstDiscoveryBacklogSliced(store).catch(() => {});
  return last ?? EMPTY_BACKLOG;
}

/**
 * The ranges of the last finished pass at once, a fresh pass started in the background when the store has moved on
 * (a journal line moves the key, so waiting would cost a pass per open while he plays); before the first pass, wait
 * for it.
 */
export async function backlogBodyRanges(store: GameStateStore): Promise<ReadonlyMap<string, BacklogBodyRange>> {
  if (!bodyRanges) await firstDiscoveryBacklogSliced(store);
  else firstDiscoveryBacklogNow(store);
  return bodyRanges ?? new Map();
}

const EMPTY_BACKLOG: FirstDiscoveryBacklogDTO = {
  rows: [],
  systemCount: 0,
  computedAt: new Date(0).toISOString(),
};

/**
 * Attach "how far is that" to a memoised answer.
 *
 * Distance is the one part of a row that changes without the store changing: the commander jumps,
 * the backlog does not. It is therefore computed on the way out rather than inside the memo, which
 * is keyed on the corpus and would otherwise pin every distance to wherever they happened to be when
 * the panel was first opened — a routing list quietly measured from the wrong place.
 *
 * Straight-line, not jump count. The commander's own jump range and route planner decide the second,
 * and a number this list invented would be a worse guess than the one they can already make.
 */
function distanceFrom(
  from: { x: number; y: number; z: number } | null,
  to: { x: number; y: number; z: number } | undefined,
): number | null {
  if (!from || !to) return null;
  const dx = from.x - to.x;
  const dy = from.y - to.y;
  const dz = from.z - to.z;
  return Math.sqrt(dx * dx + dy * dy + dz * dz);
}

/**
 * The backlog as the endpoint serves it: memoised rows, distances measured now.
 *
 * The last finished list comes at once, `refreshing` while a newer one is being made (the window asks again until it is
 * there); only before the very first is the pass waited for. `have`, the time of the list the asker holds, looks for a
 * newer one: none is started (while the game writes there is always something newer, and the window would never see the
 * end), and the rows stay out while it is still the same list.
 */
export async function firstDiscoveryBacklogWithDistance(store: GameStateStore, have?: string): Promise<FirstDiscoveryBacklogDTO> {
  // Whose list it is and where its systems are, the store only knows when the journals are in.
  await journalsRead();
  let base = lastFinished(store);
  if (!base) base = await firstDiscoveryBacklogSliced(store);
  else if (have === base.computedAt) return { ...base, rows: [], refreshing: running != null };
  else if (have === undefined && cache!.key !== cacheKey(store) && !running) void firstDiscoveryBacklogSliced(store).catch(() => {});
  const pos = store.commanderPos;
  return {
    ...base,
    refreshing: running != null,
    rows: base.rows.map((r) => {
      const at = store.systemPositions.get(r.systemAddress);
      return { ...r, ...(at ? { x: at.x, y: at.y, z: at.z } : {}), distanceLy: distanceFrom(pos, at) };
    }),
  };
}

/** Test seam — the module-level memo would otherwise leak between cases. */
export function clearFirstDiscoveryBacklogCache(): void {
  cache = null;
  running = null;
  bodyRanges = null;
  bodyResults = null;
  savedReadFor = null;
  clearTimeout(saveLater);
  savedAt = -Infinity;
}

/**
 * The same backlog, rolled up to systems and placed in the galaxy.
 *
 * The map plots places, so a system holding four unfinished bodies is one dot carrying their summed
 * floor — that sum is what the minimum-value filter tests, because "is this system worth a detour"
 * is the question a route is planned on, not "is this body".
 *
 * A system with no `StarPos` in the journals cannot be placed and is counted rather than dropped
 * silently. Placing it at the origin would put a false marker on Sol; omitting it without saying so
 * would quietly shrink the backlog every time the map is consulted.
 */
export function backlogMap(store: GameStateStore, backlog = firstDiscoveryBacklog(store)): BacklogMapDTO {
  // Waiting systems only: a body someone else walked is listed for its codex entries, not a 5x.
  const rows = backlog.rows.filter((r) => !r.footfallLost);
  const bySystem = new Map<number, BacklogSystemDTO>();
  // A set, not a counter: an unplaceable system never reaches `bySystem`, so testing that map to
  // dedupe counted every *body* instead of every system and reported three where one was meant.
  const unplaceable = new Set<number>();

  for (const r of rows) {
    const pos = store.systemPositions.get(r.systemAddress);
    if (!pos) {
      unplaceable.add(r.systemAddress);
      continue;
    }
    const cur = bySystem.get(r.systemAddress);
    if (cur) {
      cur.bodies += 1;
      cur.floorCr += r.minCr;
      cur.allVerified &&= r.footfallObserved;
    } else {
      bySystem.set(r.systemAddress, {
        systemAddress: r.systemAddress,
        starSystem: r.starSystem,
        x: pos.x,
        y: pos.y,
        z: pos.z,
        bodies: 1,
        floorCr: r.minCr,
        firstDiscovery: r.firstDiscovery,
        allVerified: r.footfallObserved,
        distanceLy: null,
      });
    }
  }

  const pos = store.commanderPos;
  for (const sys of bySystem.values()) {
    sys.distanceLy = distanceFrom(pos, { x: sys.x, y: sys.y, z: sys.z });
  }

  return {
    systems: [...bySystem.values()].sort((a, b) => b.floorCr - a.floorCr),
    unplaceable: unplaceable.size,
  };
}
