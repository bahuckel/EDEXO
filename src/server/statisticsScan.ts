/**
 * Three years of journals, reduced to the handful of rows a statistics panel needs.
 *
 * The owner's journal folder is **303 MB across 277 files, 352,820 lines**, and only **14.3 %** of
 * those lines mention an event this cares about. So the scan tests each raw line against a short
 * list of event names before `JSON.parse` — the same trick that made the Spansh dump pass tractable
 * — and what comes out is small enough to cache whole.
 *
 * The cache lives beside the user's settings and holds one part per journal, keyed on the file's
 * size and mtime (UI review P7, 2026-09-29: it used to be one manifest for the whole folder, so any
 * line written while playing meant rescanning all 300 MB — three seconds on every open). A finished
 * journal never changes, so a re-open re-reads only the file being written to, whole. The parts are
 * merged in file order, which gives exactly the scan a single pass would (everything is a sum, an
 * append, or "newest wins", and the sorts at the end are stable). There is still no
 * incremental-offset cleverness on purpose: §3 of session-notes-19092026-opus is
 * what happens when this app gets clever about partial journal reads.
 *
 * ### What it keeps, and what it deliberately drops
 *
 * Income rows carry a timestamp, a category and a signed credit figure — see
 * `shared/incomeCategories.ts` for the three counting rules, each of which is wrong in a plausible
 * way if taken naively. Activity is counted by the quarter of an hour, not listed. Balances are sampled where the journal
 * states one outright.
 *
 * Nothing here retains the name of a system, a body, a faction or a commander: the panel shows totals.
 * Bodies are kept as the game's numbers, only where two journals have to be joined on one.
 */
import { existsSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { createReadStream } from "node:fs";
import { createInterface } from "node:readline";
import { join } from "node:path";
import { incomeFromJournalLine, INCOME_EVENT_NAMES, type IncomeEvent } from "../shared/incomeCategories.js";
import { COUNT_KEYS, QUARTER_MS, type CountKey } from "../shared/statisticsWindows.js";
import type { CarrierLedgerBreak } from "../shared/carrierUpkeep.js";
import type { RankLine } from "../shared/rankProgress.js";
import { resolveCommanderDataDir } from "./paths.js";
import { writeFileAtomic } from "./atomicWrite.js";

/** One quarter of an hour: its counts in the order of `COUNT_KEYS`, and its bodies by the game's own class. */
export interface QuarterTally {
  n: number[];
  /** `PlanetClass`, or "*" before a star's `StarType`. */
  w?: Record<string, number>;
}

/** A balance the journal stated outright, rather than one inferred from movements. */
export interface BalanceSample {
  at: string;
  /** The commander's credits, from `LoadGame` or a carrier transfer. */
  commander: number | null;
  /** What the carrier holds. */
  carrier: number | null;
  /** Set aside for upkeep and services. */
  carrierReserve: number | null;
  /** `carrier - carrierReserve`. Negative means the reserve is not covered. */
  carrierAvailable: number | null;
  /**
   * Which carrier this reading is about, from the event's `CarrierID`.
   *
   * A commander can own a fleet carrier and a squadron carrier at once, and every carrier event
   * names its own. Without this the two accounts interleave into one series and the weekly upkeep is
   * measured across the gap between them — a confident, wrong number.
   */
  carrierId: number | null;
}

/** What the journals know about a carrier besides its money. */
export interface CarrierIdentity {
  carrierId: number;
  /** As the commander named it. Empty when no event has said. */
  name: string;
  callsign: string;
  /** Raw `CarrierType`, e.g. `FleetCarrier`. Kept verbatim rather than mapped to an enum here. */
  type: string;
}

export interface JournalScan {
  income: IncomeEvent[];
  /**
   * Activity by quarter of an hour since 1970, the finest the day view shows. Counts only: nothing here says where the
   * commander was.
   */
  quarters: Record<string, QuarterTally>;
  /** Species finished: the quarter, the game's symbol for it, its name as the journal wrote it, the body's key. */
  species: [number, string, string, string][];
  /**
   * Each one sold: how many of `species` were finished before the sale, the symbol, and 1 when Vista Genomics paid the
   * first-footfall bonus. A sale names the species and not the body, so statistics.ts pairs the two lists.
   */
  bioSold: [number, string, 0 | 1][];
  /**
   * One journal's own, empty in the joined scan: its first step on each body, with what its scans had said by then
   * (1 nobody had walked there, 0 somebody had, -1 nothing). `footfalls` counts the 1s; {@link mergePart} puts right
   * what the journals before it knew.
   */
  steps: [number, string, 1 | 0 | -1][];
  /** One journal's own: what its scans last said of the bodies it did not walk on. */
  unwalked: string[];
  walkedOn: string[];
  /** Exobiology sold: the quarter, base value, bonus. */
  bioSales: [number, number, number][];
  balances: BalanceSample[];
  /** Session spans, for the credits-per-hour denominator. */
  sessions: { from: string; to: string }[];
  /**
   * Moments the carrier account moved for a reason that is not upkeep.
   *
   * `estimateCarrierUpkeep` measures the weekly charge from the gap between two balance readings,
   * which only works when nothing else touched the account in between. A transfer spoils the pair;
   * a service change spoils every pair before it, because it changes what the charge *is*.
   */
  carrierBreaks: CarrierLedgerBreak[];
  /** Name, callsign and type per `CarrierID`, newest wins. */
  carrierIdentities: Record<string, CarrierIdentity>;
  /** `Rank`, `Progress` and `Promotion`, Exploration and Exobiology only (shared/rankProgress.ts). */
  ranks: RankLine[];
  filesRead: number;
  linesRead: number;
}

const ACTIVITY_EVENTS = ["Scan", "FSDJump", "FSSDiscoveryScan", "SAAScanComplete", "ScanOrganic", "Touchdown", "Disembark"];
const BALANCE_EVENTS = ["LoadGame", "CarrierStats", "CarrierFinance", "CarrierBankTransfer"];
/** Names a carrier the moment it is bought, before any stats event has been opened. */
const CARRIER_ID_EVENTS = ["CarrierBuy"];
/** Not balances themselves — they say when a balance moved for a reason other than upkeep. */
const CARRIER_BREAK_EVENTS = ["CarrierCrewServices"];
const RANK_EVENTS = ["Rank", "Progress", "Promotion"];
/** Every event name worth parsing. Tested as a substring against the raw line first. */
const WANTED = [
  ...INCOME_EVENT_NAMES,
  ...ACTIVITY_EVENTS,
  ...BALANCE_EVENTS,
  ...CARRIER_BREAK_EVENTS,
  ...CARRIER_ID_EVENTS,
  ...RANK_EVENTS,
].map((e) => `"${e}"`);

/**
 * Remember what a carrier is called, from any event that says.
 *
 * `CarrierStats` carries the name and callsign; `CarrierBuy` names it at purchase; the rest carry
 * only the id. Newest wins, because a carrier can be renamed.
 */
function noteCarrierIdentity(scan: JournalScan, line: Record<string, unknown>, id: number | null): void {
  if (id == null) return;
  const key = String(id);
  const prev = scan.carrierIdentities[key];
  const name = typeof line.Name === "string" ? line.Name : (prev?.name ?? "");
  const callsign = typeof line.Callsign === "string" ? line.Callsign : (prev?.callsign ?? "");
  const type = typeof line.CarrierType === "string" ? line.CarrierType : (prev?.type ?? "");
  scan.carrierIdentities[key] = { carrierId: id, name, callsign, type };
}

function emptyScan(): JournalScan {
  return {
    income: [],
    quarters: {},
    species: [],
    bioSold: [],
    steps: [],
    unwalked: [],
    walkedOn: [],
    bioSales: [],
    balances: [],
    sessions: [],
    carrierBreaks: [],
    carrierIdentities: {},
    ranks: [],
    filesRead: 0,
    linesRead: 0,
  };
}

function num(v: unknown): number | null {
  return typeof v === "number" && Number.isFinite(v) ? v : null;
}

/**
 * Bodies this journal already counted, kept only while it is read: the game writes a body's scan up to three times.
 * `unwalked`: what the newest of them said, since the first may be one that says nothing.
 */
const seenIn = new WeakMap<JournalScan, { scanned: Set<string>; unwalked: Map<string, boolean>; walked: Set<string>; mapped: Set<string> }>();

const bodyOf = (line: Record<string, unknown>): string | null =>
  num(line.BodyID) != null ? `${num(line.SystemAddress) ?? ""}:${num(line.BodyID)}` : typeof line.BodyName === "string" ? line.BodyName : null;

/** Fold one parsed journal line into the scan. Exported so a test can drive it without a file. */
export function applyScanLine(scan: JournalScan, line: Record<string, unknown>): void {
  const event = typeof line.event === "string" ? line.event : "";
  const at = typeof line.timestamp === "string" ? line.timestamp : "";

  for (const row of incomeFromJournalLine(line)) scan.income.push(row);

  const quarter = Math.floor(Date.parse(at) / QUARTER_MS);
  const tally = (): QuarterTally => (scan.quarters[quarter] ??= { n: COUNT_KEYS.map(() => 0) });
  const bump = (key: CountKey, by = 1): void => {
    if (Number.isFinite(quarter)) tally().n[COUNT_KEYS.indexOf(key)]! += by;
  };
  let seen = seenIn.get(scan);
  if (!seen) seenIn.set(scan, (seen = { scanned: new Set(), unwalked: new Map(), walked: new Set(), mapped: new Set() }));

  switch (event) {
    case "Scan": {
      // A belt cluster or a ring has neither class.
      const cls = typeof line.PlanetClass === "string" && line.PlanetClass ? line.PlanetClass : typeof line.StarType === "string" ? `*${line.StarType}` : null;
      const body = bodyOf(line);
      // Whatever `Landable` says: in Horizons it is false for a body Odyssey lets you walk on.
      if (body && typeof line.WasFootfalled === "boolean" && line.PlanetClass) seen.unwalked.set(body, !line.WasFootfalled);
      if (!cls || !Number.isFinite(quarter) || (body && seen.scanned.has(body))) return;
      if (body) seen.scanned.add(body);
      bump("bodies");
      if (line.WasDiscovered === false) bump("firsts");
      const w = (tally().w ??= {});
      w[cls] = (w[cls] ?? 0) + 1;
      return;
    }
    case "FSDJump":
      bump("jumps");
      bump("ly", Math.round((num(line.JumpDist) ?? 0) * 100) / 100);
      return;
    case "FSSDiscoveryScan":
      bump("honks");
      return;
    case "SAAScanComplete": {
      const body = bodyOf(line);
      if (body && seen.mapped.has(body)) return;
      if (body) seen.mapped.add(body);
      bump("mapped");
      return;
    }
    case "Touchdown":
      // Not the ship landing itself after a recall.
      if (line.PlayerControlled !== false && line.OnPlanet !== false) bump("landings");
      return;
    case "Disembark": {
      const body = bodyOf(line);
      if (line.OnPlanet !== true || !body || !Number.isFinite(quarter) || seen.walked.has(body)) return;
      seen.walked.add(body);
      const unwalked = seen.unwalked.get(body);
      scan.steps.push([quarter, body, unwalked == null ? -1 : unwalked ? 1 : 0]);
      if (unwalked) bump("footfalls");
      return;
    }
    case "ScanOrganic":
      // A plant writes three or four lines; the third sample's Analyse finishes it.
      if (line.ScanType !== "Analyse" || !Number.isFinite(quarter)) return;
      bump("exobio");
      if (typeof line.Species === "string")
        scan.species.push([
          quarter,
          line.Species,
          typeof line.Species_Localised === "string" ? line.Species_Localised : "",
          num(line.SystemAddress) != null && num(line.Body) != null ? `${line.SystemAddress}:${line.Body}` : "",
        ]);
      return;
    case "SellOrganicData": {
      let base = 0;
      let bonus = 0;
      for (const b of Array.isArray(line.BioData) ? (line.BioData as Record<string, unknown>[]) : []) {
        base += num(b?.Value) ?? 0;
        bonus += num(b?.Bonus) ?? 0;
        if (typeof b?.Species === "string") scan.bioSold.push([scan.species.length, b.Species, (num(b.Bonus) ?? 0) > 0 ? 1 : 0]);
      }
      if (base + bonus > 0 && Number.isFinite(quarter)) scan.bioSales.push([quarter, base, bonus]);
      return;
    }
    case "LoadGame":
      if (at && num(line.Credits) != null) {
        scan.balances.push({
          at,
          commander: num(line.Credits),
          carrier: null,
          carrierReserve: null,
          carrierAvailable: null,
          carrierId: null,
        });
      }
      return;
    case "CarrierStats":
    case "CarrierFinance": {
      const f = (event === "CarrierStats" ? line.Finance : line) as Record<string, unknown> | undefined;
      if (!at || !f) return;
      const carrier = num(f.CarrierBalance);
      const carrierId = num(line.CarrierID);
      noteCarrierIdentity(scan, line, carrierId);
      if (carrier == null) return;
      scan.balances.push({
        at,
        commander: null,
        carrier,
        carrierReserve: num(f.ReserveBalance),
        carrierAvailable: num(f.AvailableBalance),
        carrierId,
      });
      return;
    }
    case "CarrierBuy":
      noteCarrierIdentity(scan, line, num(line.CarrierID));
      return;
    case "Rank":
    case "Progress":
    case "Promotion": {
      const explore = num(line.Explore);
      const exobio = num(line.Exobiologist);
      if (!at || (explore == null && exobio == null)) return;
      scan.ranks.push({
        at,
        event,
        ...(explore != null ? { explore } : {}),
        ...(exobio != null ? { exobio } : {}),
      });
      return;
    }
    case "CarrierCrewServices": {
      // Activating, pausing or dismissing a service changes the weekly charge from here on.
      if (at) scan.carrierBreaks.push({ at, kind: "service", carrierId: num(line.CarrierID) });
      return;
    }
    case "CarrierBankTransfer": {
      // States both sides at once, so it samples two series from one line.
      if (!at) return;
      const transferId = num(line.CarrierID);
      noteCarrierIdentity(scan, line, transferId);
      scan.carrierBreaks.push({ at, kind: "transfer", carrierId: transferId });
      scan.balances.push({
        at,
        commander: num(line.PlayerBalance),
        carrier: num(line.CarrierBalance),
        carrierReserve: null,
        carrierAvailable: null,
        carrierId: transferId,
      });
      return;
    }
    default:
      return;
  }
}

async function scanOneFile(path: string, scan: JournalScan): Promise<void> {
  const stream = createReadStream(path, { encoding: "utf8" });
  const rl = createInterface({ input: stream, crlfDelay: Infinity });
  let first = "";
  let last = "";
  for await (const raw of rl) {
    scan.linesRead += 1;
    const i = raw.indexOf('"timestamp":"');
    if (i >= 0) {
      const ts = raw.slice(i + 13, i + 33);
      if (!first) first = ts;
      last = ts;
    }
    // The prefilter: 85.7 % of lines leave here without being parsed.
    let wanted = false;
    for (const w of WANTED) {
      if (raw.includes(w)) {
        wanted = true;
        break;
      }
    }
    if (!wanted) continue;
    try {
      applyScanLine(scan, JSON.parse(raw) as Record<string, unknown>);
    } catch {
      /* a truncated last line is normal on a journal being written to */
    }
  }
  if (first && last) scan.sessions.push({ from: first, to: last });
  const seen = seenIn.get(scan);
  for (const [body, unwalked] of seen?.unwalked ?? []) if (!seen!.walked.has(body)) (unwalked ? scan.unwalked : scan.walkedOn).push(body);
  scan.filesRead += 1;
}

/** Size and mtime of one journal, so its cached part knows when it is stale. */
function fileSig(f: string): string {
  try {
    const st = statSync(f);
    return `${st.size}:${Math.trunc(st.mtimeMs)}`;
  } catch {
    return "missing";
  }
}

function cachePath(): string {
  return join(resolveCommanderDataDir(), "edexo-compare-statistics.json");
}

interface CachedPart {
  sig: string;
  part: JournalScan;
}

interface CacheFile {
  version: number;
  /** One scan per journal path, merged in file order on every call. */
  parts: Record<string, CachedPart>;
}

/**
 * Bumped when the shape or the counting rules change, so a stale cache is discarded not trusted.
 * Bumped to 2 on 2026-09-21, when `carrierBreaks` joined the scan.
 *
 * A version 1 cache holds a scan with no break list at all, and reading it would measure the weekly
 * upkeep across transfers as if they were upkeep — a wrong number rather than a missing one. The
 * bump discards those caches and rescans, which costs three seconds.
 *
 * 4 (2026-09-29): one part per journal instead of one scan for the folder.
 * 5 (2026-09-30): `Rank` / `Progress` / `Promotion` lines, for the rank estimates.
 * 6: counts by quarter of an hour instead of by day, each body once, with its class; species finished; exobiology sales.
 * 7: the body of each species finished, and each one sold with or without the bonus.
 * 8: the steps on bodies and what the scans said of them, so a first footfall is found across journals.
 */
const CACHE_VERSION = 8;

/** The parts in memory, so a re-open does not re-read the cache file either. */
let memo: { path: string; parts: Record<string, CachedPart> } | null = null;

function readParts(path: string): Record<string, CachedPart> {
  if (memo?.path === path) return memo.parts;
  if (existsSync(path)) {
    try {
      const cached = JSON.parse(readFileSync(path, "utf8")) as CacheFile;
      if (cached.version === CACHE_VERSION && cached.parts) return cached.parts;
    } catch {
      /* a corrupt cache is a rescan, never an error */
    }
  }
  return {};
}

/** What the journals joined so far say of the bodies: walked on by the commander, and by nobody at all. */
interface Footing {
  walked: Set<string>;
  unwalked: Set<string>;
}

/** Add one file's part to the running scan, as if its lines had been applied here. */
function mergePart(into: JournalScan, part: JournalScan, footing: Footing): void {
  into.income.push(...part.income);
  for (const [q, t] of Object.entries(part.quarters)) {
    // A copy: the part stays as it was cached.
    const b = (into.quarters[q] ??= { n: COUNT_KEYS.map(() => 0) });
    t.n.forEach((v, i) => (b.n[i]! += v));
    for (const [cls, n] of Object.entries(t.w ?? {})) (b.w ??= {})[cls] = (b.w[cls] ?? 0) + n;
  }
  for (const [q, body, said] of part.steps) {
    // Scanned in one journal and walked on in the next, or walked on in both.
    const first = !footing.walked.has(body) && (said === -1 ? footing.unwalked.has(body) : said === 1);
    footing.walked.add(body);
    const by = Number(first) - Number(said === 1);
    if (by) (into.quarters[q] ??= { n: COUNT_KEYS.map(() => 0) }).n[COUNT_KEYS.indexOf("footfalls")]! += by;
  }
  for (const body of part.unwalked) footing.unwalked.add(body);
  for (const body of part.walkedOn) footing.unwalked.delete(body);
  const before = into.species.length;
  into.species.push(...part.species);
  for (const [n, symbol, bonus] of part.bioSold) into.bioSold.push([before + n, symbol, bonus]);
  into.bioSales.push(...part.bioSales);
  into.balances.push(...part.balances);
  into.sessions.push(...part.sessions);
  into.carrierBreaks.push(...part.carrierBreaks);
  into.ranks.push(...(part.ranks ?? []));
  // Newest wins per field, and a file that never named a field leaves the older value (noteCarrierIdentity).
  for (const [key, id] of Object.entries(part.carrierIdentities)) {
    const prev = into.carrierIdentities[key];
    into.carrierIdentities[key] = {
      carrierId: id.carrierId,
      name: id.name || (prev?.name ?? ""),
      callsign: id.callsign || (prev?.callsign ?? ""),
      type: id.type || (prev?.type ?? ""),
    };
  }
  into.filesRead += part.filesRead;
  into.linesRead += part.linesRead;
}

/** Journals read so far in the scan running now, for the panel's progress line (UI review F3). */
let progress: { done: number; total: number } | null = null;

export function statisticsScanProgress(): { done: number; total: number } | null {
  return progress;
}

/** One scan at a time: an open during the background warm-up waits for it, then reads the parts. */
let running: Promise<unknown> | null = null;

export async function scanJournalsForStatistics(files: readonly string[]): Promise<JournalScan> {
  while (running) await running.catch(() => {});
  const p = scanParts(files);
  running = p;
  try {
    return await p;
  } finally {
    if (running === p) running = null;
  }
}

async function scanParts(files: readonly string[]): Promise<JournalScan> {
  const path = cachePath();
  const old = readParts(path);
  const parts: Record<string, CachedPart> = {};
  let changed = Object.keys(old).length !== files.length;
  const sigs = files.map(fileSig);
  const toRead = files.filter((f, i) => !(old[f] && old[f]!.sig === sigs[i])).length;
  progress = toRead > 1 ? { done: 0, total: toRead } : null;
  try {
    for (let i = 0; i < files.length; i++) {
      const f = files[i]!;
      const sig = sigs[i]!;
      const hit = old[f];
      if (hit && hit.sig === sig) {
        parts[f] = hit;
        continue;
      }
      changed = true;
      const part = emptyScan();
      try {
        await scanOneFile(f, part);
        parts[f] = { sig, part };
      } catch {
        // A journal that cannot be read now (held by another program) loses nothing of the others. What was read of it
        // before stands in, and as that is under its old size, or missing, the next open reads it again.
        if (hit) parts[f] = hit;
      }
      if (progress) progress = { done: progress.done + 1, total: progress.total };
    }
  } finally {
    progress = null;
  }
  memo = { path, parts };

  const scan = emptyScan();
  const footing: Footing = { walked: new Set(), unwalked: new Set() };
  for (const f of files) if (parts[f]) mergePart(scan, parts[f]!.part, footing);
  scan.income.sort((a, b) => a.at.localeCompare(b.at));
  scan.balances.sort((a, b) => a.at.localeCompare(b.at));
  scan.sessions.sort((a, b) => a.from.localeCompare(b.from));
  scan.ranks.sort((a, b) => a.at.localeCompare(b.at));

  if (changed) {
    try {
      writeFileAtomic(path, JSON.stringify({ version: CACHE_VERSION, parts } satisfies CacheFile), "utf8");
    } catch {
      /* a cache that cannot be written costs seconds on the next open, not correctness */
    }
  }
  return scan;
}

/** Drop the cache. Used by tests, and by a version bump that wants a clean rescan. */
export function clearStatisticsCache(): void {
  memo = null;
  try {
    const p = cachePath();
    if (existsSync(p)) writeFileSync(p, "", "utf8");
  } catch {
    /* best effort */
  }
}
