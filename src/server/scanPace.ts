/**
 * The scan route's work times, measured from the commander's own journals (owner 2026-12-19: minutes on the route and
 * a live pace; shared/scanRouteTime.ts holds the model). Read only, nothing sent anywhere.
 *
 * Measured, each the median of the quickest 80 % of its cases (a walk-away makes a gap longer, never shorter, so the
 * slow tail is noise and the quick end is real), from the last {@link SAMPLES} cases of the last {@link DAYS} days:
 * - mapping a body: the gap between two SAAScanComplete in one planetary system (a planet and its moons, by name), the
 *   supercruise between the two taken out; such neighbours sit light-seconds apart, so the gap is almost all mapping;
 * - a species: its ScanOrganic Log to its Analyse on the same body;
 * - landing: ApproachBody to Touchdown on the same body; lifting off: Liftoff (flown by him) to SupercruiseEntry.
 * A kind with fewer than {@link MIN_CASES} cases keeps the default. A jump, a game start or a shutdown between two
 * events ends the case.
 *
 * The live part: what the newest journal says was done in the current system since arriving (bodies mapped, species
 * analysed), for his pace (scanRouteTime.ts paceOf).
 *
 * The model is worked out in the background and the last one served (a year of journals is a few seconds the first
 * time; each file is read again only when it changed).
 */
import fs from "node:fs";
import { DEFAULT_WORK, planetarySystemOf, sortedMedian, travelSeconds, type ScanDone, type ScanWorkModel } from "../shared/scanRouteTime.js";
import { shortBodyName } from "./noticesCore.js";
import { listJournalFilesChronological } from "./journalWatcher.js";

const DAYS = 180;
const SAMPLES = 400;
const MIN_CASES = 5;

const EVENTS = ["SAAScanComplete", "ScanOrganic", "ApproachBody", "Touchdown", "Liftoff", "SupercruiseEntry", "FSDJump", "Location", "CarrierJump", "LoadGame", "Shutdown", "Scan"];
const LINE = new RegExp(`"event":"(${EVENTS.join("|")})"`);

/** One journal line, the fields the measurements read. */
export interface PaceLine {
  event: string;
  ms: number;
  addr?: number;
  bodyId?: number;
  bodyName?: string;
  system?: string;
  scanType?: string;
  species?: string;
  distLs?: number;
  player?: boolean;
}

function lineOf(o: Record<string, unknown>): PaceLine | null {
  const ms = Date.parse(String(o.timestamp ?? ""));
  if (!Number.isFinite(ms)) return null;
  const event = String(o.event);
  const out: PaceLine = { event, ms };
  if (typeof o.SystemAddress === "number") out.addr = o.SystemAddress;
  const id = event === "ScanOrganic" ? o.Body : o.BodyID;
  if (typeof id === "number") out.bodyId = id;
  if (typeof o.BodyName === "string") out.bodyName = o.BodyName;
  if (typeof o.StarSystem === "string") out.system = o.StarSystem;
  if (typeof o.ScanType === "string") out.scanType = o.ScanType;
  if (typeof o.Species === "string") out.species = o.Species;
  if (typeof o.DistanceFromArrivalLS === "number") out.distLs = o.DistanceFromArrivalLS;
  if (typeof o.PlayerControlled === "boolean") out.player = o.PlayerControlled;
  return out;
}

/**
 * Each journal's lines read so far: `done` = the bytes parsed (up to a whole line). A file that grew (the newest, as he
 * plays) is read on from there; one that shrank or was rewritten is read again from the start. Files no longer in the
 * window are dropped at each refresh (pruneFileCache).
 */
const fileCache = new Map<string, { size: number; mtimeMs: number; done: number; lines: PaceLine[] }>();

function parseInto(lines: PaceLine[], text: string): void {
  for (const raw of text.split("\n")) {
    if (!LINE.test(raw)) continue;
    try {
      const l = lineOf(JSON.parse(raw) as Record<string, unknown>);
      if (l) lines.push(l);
    } catch {
      /* a line cut off while the game writes it */
    }
  }
}

/** Files being read: a second reader waits for the first (both would add the same new lines to the kept list). */
const reading = new Map<string, Promise<PaceLine[]>>();

function linesOf(file: string): Promise<PaceLine[]> {
  const now = reading.get(file);
  if (now) return now;
  const p = readLines(file).finally(() => reading.delete(file));
  reading.set(file, p);
  return p;
}

async function readLines(file: string): Promise<PaceLine[]> {
  let st: fs.Stats;
  try {
    st = await fs.promises.stat(file);
  } catch {
    return [];
  }
  const had = fileCache.get(file);
  if (had && had.size === st.size && had.mtimeMs === st.mtimeMs) return had.lines;
  const from = had && st.size > had.size ? had.done : 0;
  let buf: Buffer;
  try {
    const fh = await fs.promises.open(file, "r");
    try {
      buf = Buffer.alloc(st.size - from);
      const { bytesRead } = await fh.read(buf, 0, buf.length, from);
      buf = buf.subarray(0, bytesRead);
    } finally {
      await fh.close();
    }
  } catch {
    return had?.lines ?? [];
  }
  // Whole lines only; a last line without its line end yet is read again next time.
  const end = buf.lastIndexOf(10) + 1;
  const lines = from ? had!.lines : [];
  parseInto(lines, buf.subarray(0, end).toString("utf8"));
  parsed++;
  fileCache.set(file, { size: from + buf.length, mtimeMs: st.mtimeMs, done: from + end, lines });
  return lines;
}

/** Counts the reads that parsed something: the model is worked out again only when it moved (refresh). */
let parsed = 0;

/** Forgets the files not in `keep` (aged out of the window, rotated away). */
function pruneFileCache(keep: readonly string[]): void {
  const k = new Set(keep);
  for (const f of fileCache.keys()) if (!k.has(f)) fileCache.delete(f);
}

/** The median of the quickest 80 %: the slow tail is someone away from the keys. */
export function quickMedian(xs: readonly number[]): number | null {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  return sortedMedian(s.slice(0, Math.max(1, Math.ceil(s.length * 0.8))));
}

const BREAKS = new Set(["FSDJump", "Location", "CarrierJump", "LoadGame", "Shutdown"]);

/** The work model from journal lines in time order (pure, for tests). */
export function workModelOf(lines: readonly PaceLine[]): ScanWorkModel {
  const dss: number[] = [];
  const species: number[] = [];
  const land: number[] = [];
  const lift: number[] = [];
  const dist = new Map<string, number>();
  let system = "";
  let lastMap: { addr: number; group: string; bodyId: number; ms: number } | null = null;
  const logs = new Map<string, number>();
  let approach: { bodyId: number; ms: number } | null = null;
  let liftoff: number | null = null;
  for (const l of lines) {
    if (BREAKS.has(l.event)) {
      if (l.system) system = l.system;
      lastMap = null;
      logs.clear();
      approach = null;
      liftoff = null;
      continue;
    }
    switch (l.event) {
      case "Scan":
        if (l.addr != null && l.bodyId != null && l.distLs != null) dist.set(`${l.addr}:${l.bodyId}`, l.distLs);
        break;
      case "SAAScanComplete": {
        if (l.addr == null || l.bodyId == null || !l.bodyName) break;
        const group = planetarySystemOf(shortBodyName(l.bodyName, system));
        if (lastMap && lastMap.addr === l.addr && lastMap.group === group && lastMap.bodyId !== l.bodyId) {
          const gap = (l.ms - lastMap.ms) / 1000;
          const a = dist.get(`${l.addr}:${lastMap.bodyId}`);
          const b = dist.get(`${l.addr}:${l.bodyId}`);
          const between = a != null && b != null ? Math.abs(a - b) : 5;
          const work = gap - travelSeconds(between);
          if (gap >= 20 && gap <= 900 && work > 10) dss.push(work);
        }
        lastMap = { addr: l.addr, group, bodyId: l.bodyId, ms: l.ms };
        break;
      }
      case "ScanOrganic": {
        if (l.addr == null || l.bodyId == null || !l.species) break;
        const key = `${l.addr}:${l.bodyId}:${l.species}`;
        if (l.scanType === "Log") logs.set(key, l.ms);
        else if (l.scanType === "Analyse") {
          const t0 = logs.get(key);
          logs.delete(key);
          if (t0 != null) {
            const s = (l.ms - t0) / 1000;
            if (s >= 30 && s <= 2700) species.push(s);
          }
        }
        // Biology between two maps is no mapping time.
        lastMap = null;
        break;
      }
      case "ApproachBody":
        if (l.bodyId != null) approach = { bodyId: l.bodyId, ms: l.ms };
        break;
      case "Touchdown":
        if (approach && l.bodyId === approach.bodyId && l.player !== false) {
          const s = (l.ms - approach.ms) / 1000;
          if (s >= 20 && s <= 900) land.push(s);
        }
        approach = null;
        lastMap = null;
        break;
      case "Liftoff":
        liftoff = l.player !== false ? l.ms : null;
        break;
      case "SupercruiseEntry":
        if (liftoff != null) {
          const s = (l.ms - liftoff) / 1000;
          if (s >= 10 && s <= 600) lift.push(s);
        }
        liftoff = null;
        break;
    }
  }
  const pick = (xs: number[], dflt: number) => {
    const recent = xs.slice(-SAMPLES);
    const m = recent.length >= MIN_CASES ? quickMedian(recent) : null;
    return { s: m != null ? Math.round(m) : dflt, n: m != null ? recent.length : 0 };
  };
  const d = pick(dss, DEFAULT_WORK.dssS);
  const sp = pick(species, DEFAULT_WORK.speciesS);
  const la = pick(land, DEFAULT_WORK.landS);
  const li = pick(lift, DEFAULT_WORK.liftS);
  return { dssS: d.s, speciesS: sp.s, landS: la.s, liftS: li.s, n: { dss: d.n, species: sp.n, land: la.n, lift: li.n } };
}

/** What was done in system `addr` since the last arrival there (or game start), from lines in time order (pure). */
export function doneSinceArrival(lines: readonly PaceLine[], addr: number): ScanDone[] {
  let from = -1;
  for (let i = lines.length - 1; i >= 0; i--) {
    const l = lines[i]!;
    if (l.event === "LoadGame" || l.event === "Shutdown" || ((l.event === "FSDJump" || l.event === "CarrierJump" || l.event === "Location") && l.addr === addr)) {
      from = i;
      break;
    }
    // Arrived elsewhere since: nothing done here in this visit.
    if ((l.event === "FSDJump" || l.event === "CarrierJump") && l.addr !== addr) return [];
  }
  const out: ScanDone[] = [];
  for (let i = from + 1; i < lines.length; i++) {
    const l = lines[i]!;
    if (l.addr !== addr || l.bodyId == null) continue;
    if (l.event === "SAAScanComplete") out.push({ bodyId: l.bodyId, atMs: l.ms, kind: "dss" });
    else if (l.event === "ScanOrganic" && l.scanType === "Analyse") out.push({ bodyId: l.bodyId, atMs: l.ms, kind: "species" });
  }
  return out;
}

let model: ScanWorkModel = DEFAULT_WORK;
let modelDir = "";
let modelAt = 0;
let working: Promise<void> | null = null;
/** The model is looked at again at most this often (the newest file grows as he plays). */
const REFRESH_MS = 60_000;

/** The files the last model was worked out from, and the parse count then: unchanged means the same model. */
let modelFiles = "";
let modelParsed = -1;
/** Journals looked at side by side (each stat'ed, and read when it changed); a handful keeps open files few. */
const READ_AT_ONCE = 8;

async function refresh(dir: string): Promise<void> {
  const files = await listJournalFilesChronological(dir, { minFileStartUtcMs: Date.now() - DAYS * 86_400_000 });
  pruneFileCache(files);
  const per: PaceLine[][] = new Array(files.length);
  let next = 0;
  const worker = async () => {
    while (next < files.length) {
      const i = next++;
      per[i] = await linesOf(files[i]!);
    }
  };
  await Promise.all(Array.from({ length: Math.min(READ_AT_ONCE, files.length) }, worker));
  const key = files.join("\n");
  if (dir !== modelDir || key !== modelFiles || parsed !== modelParsed) {
    model = workModelOf(per.flat());
    modelFiles = key;
    modelParsed = parsed;
  }
  modelDir = dir;
  modelAt = Date.now();
}

/** The last work model worked out (the defaults until the first is), starting a new one in the background when due. */
export function scanWorkModel(dir: string): ScanWorkModel {
  if (!dir) return DEFAULT_WORK;
  if (!working && (dir !== modelDir || Date.now() - modelAt > REFRESH_MS)) {
    working = refresh(dir)
      .catch(() => undefined)
      .finally(() => {
        working = null;
      });
  }
  return dir === modelDir ? model : DEFAULT_WORK;
}

/** What the newest journals say was done in system `addr` since arriving (the current system's visit). */
export async function scanDoneHere(dir: string, addr: number): Promise<ScanDone[]> {
  if (!dir) return [];
  const files = await listJournalFilesChronological(dir, { minFileStartUtcMs: Date.now() - 2 * 86_400_000 });
  const lines: PaceLine[] = [];
  for (const f of files.slice(-2)) for (const l of await linesOf(f)) lines.push(l);
  return doneSinceArrival(lines, addr);
}
