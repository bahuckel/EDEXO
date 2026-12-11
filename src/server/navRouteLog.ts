/**
 * The NavRoute star finder (owner, 2026-10-04): every route the commander plots is a free survey of the
 * star classes along it — `NavRoute.json` names each system's `StarClass`. Plot a long route in the
 * galaxy map, and every neutron star, Wolf-Rayet or black hole on the way is listed, whether or not
 * the commander flies it.
 *
 * Each new route is kept (system, address, position, star class, when seen), merged into one list of
 * systems, and saved beside the settings. "Check EDSM" asks whether EDSM knows a system — the ones it
 * does not are candidates nobody has reported — politely: forty names a request, five seconds apart,
 * a minute's pause after a rate limit, and only the systems the commander asked about. The answers
 * are kept: a system does not stop being known.
 */
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { EDSM_USER_AGENT } from "./edsmSystemHydration.js";
import { edexoApiKnownNames } from "./edexoApiReads.js";
import { edexoApiFirst, otherLookupsAllowed } from "./lookupPolicy.js";
import type { NavRouteWaypointDTO } from "./navRouteFuel.js";
import { resolveCommanderDataDir } from "./paths.js";
import { writeFileAtomic } from "./atomicWrite.js";
import { errorText } from "./errorText.js";

export interface NavRouteSystem {
  address: number;
  name: string;
  /** NavRoute `StarClass` as the game writes it ("N", "DA", "K", "W", "H"...). */
  starClass: string;
  pos: [number, number, number];
  firstSeen: string;
  lastSeen: string;
  /** How many plotted routes passed through it (every plot, the routes no longer kept too). */
  routes: number;
  /** The answer: true the system is known, false it is not, absent not asked (named `edsm` from when EDSM alone was asked). */
  edsm?: boolean;
  edsmAt?: string;
  /** Who answered: EDEXO-API (owner 2026-12-10, lookupPolicy.ts); absent = EDSM. */
  knownBy?: "edexo-api";
}

export interface NavRouteRecord {
  at: string;
  from: string;
  to: string;
  /** Addresses in route order. */
  systems: number[];
}

interface FileShape {
  /** 2 (2026-12-10): EDEXO-API's answers count a system known only when somebody has been there (edexoApiReads.ts). */
  formatVersion: 1 | 2;
  routes: NavRouteRecord[];
  systems: NavRouteSystem[];
}

/** Routes kept; the oldest go first. Systems seen only on dropped routes go with them. */
export const MAX_ROUTES = 200;
/**
 * Systems kept past their routes (plan 1.3.3 R-2, owner 2026-10-30: "plotted route systems get added to the db as not
 * visited … if someone plots 500 routes, he will get those entries in his searches"): a route record leaves after
 * MAX_ROUTES, its systems stay, the least recently plotted leaving past this many.
 */
export const MAX_SYSTEMS = 200_000;
/** EDSM politeness, the same as the route strip's first-footfall lookup. */
const NAMES_PER_REQUEST = 40;
const REQUEST_GAP_MS = 5_000;
const RATE_LIMIT_PAUSE_MS = 60_000;
const EDSM_SYSTEMS_URL = "https://www.edsm.net/api-v1/systems";

let routes: NavRouteRecord[] = [];
const systems = new Map<number, NavRouteSystem>();
let loadedFrom: string | null = null;
let lastKey = "";
/**
 * Moves on every change to the kept systems (each change is followed by a save) and on loading another commander's
 * file: the map asks with the revision it holds and gets the list again only when it moved (review 2026-11-10 F3).
 */
let revision = 0;

function filePath(): string {
  return path.join(resolveCommanderDataDir(), "edexo-navroutes.json");
}

function ensureLoaded(): void {
  const f = filePath();
  if (loadedFrom === f) return;
  loadedFrom = f;
  revision++;
  routes = [];
  systems.clear();
  if (!existsSync(f)) return;
  try {
    const j = JSON.parse(readFileSync(f, "utf8")) as FileShape;
    routes = Array.isArray(j.routes) ? j.routes : [];
    for (const s of j.systems ?? []) if (typeof s?.address === "number") systems.set(s.address, s);
    // A version 1 file's EDEXO-API answers counted a system known from anybody's plotted route ("Discovered" for a
    // system the owner reached first, 2026-12-10): asked again. EDSM's answers stay.
    if (j.formatVersion !== 2) {
      for (const s of systems.values()) {
        if (s.knownBy !== "edexo-api") continue;
        delete s.edsm;
        delete s.edsmAt;
        delete s.knownBy;
      }
    }
    lastKey = routes.length ? routes[routes.length - 1]!.systems.join(":") : "";
  } catch {
    /* unreadable: start a new list */
  }
}

let saveTimer: ReturnType<typeof setTimeout> | null = null;
function saveSoon(): void {
  revision++;
  if (saveTimer) return;
  saveTimer = setTimeout(() => {
    saveTimer = null;
    saveNow();
  }, 1500);
  if (typeof saveTimer.unref === "function") saveTimer.unref();
}
/** Write a pending save now, at shutdown (code review 2026-10-10, A4). */
export function flushNavRouteLog(): void {
  if (!saveTimer) return;
  clearTimeout(saveTimer);
  saveTimer = null;
  saveNow();
}
function saveNow(): void {
  revision++;
  try {
    const f = filePath();
    const body: FileShape = { formatVersion: 2, routes, systems: [...systems.values()] };
    writeFileAtomic(f, JSON.stringify(body), "utf8");
  } catch {
    /* a later save tries again */
  }
}

/**
 * Keep a route the game just wrote. The same route seen again (a re-read, a replot to the same place)
 * is not a new one. Returns true when something was added.
 */
export function recordNavRoute(waypoints: NavRouteWaypointDTO[] | null, nowIso = new Date().toISOString()): boolean {
  if (!waypoints || waypoints.length < 2) return false;
  ensureLoaded();
  const key = waypoints.map((w) => w.systemAddress).join(":");
  if (key === lastKey) return false;
  lastKey = key;
  routes.push({
    at: nowIso,
    from: waypoints[0]!.starSystem,
    to: waypoints[waypoints.length - 1]!.starSystem,
    systems: waypoints.map((w) => w.systemAddress),
  });
  for (const w of waypoints) {
    const s = systems.get(w.systemAddress);
    if (s) {
      s.lastSeen = nowIso;
      s.routes += 1;
      // Last in the map's order: the most recently plotted are the ones the map marks when it marks only some.
      systems.delete(w.systemAddress);
      systems.set(w.systemAddress, s);
      if (w.starClass) s.starClass = w.starClass;
    } else {
      systems.set(w.systemAddress, {
        address: w.systemAddress,
        name: w.starSystem,
        starClass: w.starClass ?? "",
        pos: w.starPos,
        firstSeen: nowIso,
        lastSeen: nowIso,
        routes: 1,
      });
    }
  }
  while (routes.length > MAX_ROUTES) routes.shift();
  if (systems.size > MAX_SYSTEMS) {
    const oldest = [...systems.values()].sort((a, b) => a.lastSeen.localeCompare(b.lastSeen));
    for (const s of oldest.slice(0, systems.size - MAX_SYSTEMS)) systems.delete(s.address);
  }
  saveSoon();
  return true;
}

export interface EdsmCheckProgress {
  done: number;
  total: number;
  /** Set while paused by EDSM's rate limit, or after a failure. */
  note: string | null;
}
let checking: EdsmCheckProgress | null = null;

export function navRouteLog(): {
  routes: (Omit<NavRouteRecord, "systems"> & { count: number })[];
  systems: NavRouteSystem[];
  checking: EdsmCheckProgress | null;
} {
  ensureLoaded();
  return {
    routes: routes.map((r) => ({ at: r.at, from: r.from, to: r.to, count: r.systems.length })),
    systems: [...systems.values()].sort((a, b) => b.lastSeen.localeCompare(a.lastSeen)),
    checking,
  };
}

/** One kept system, by address. */
export function plottedSystem(address: number): NavRouteSystem | null {
  ensureLoaded();
  return systems.get(address) ?? null;
}

/**
 * Every kept system, compact for the map's layer and the search: [address, name, star class, x, y, z, EDSM (0 not
 * asked, 1 knows it, 2 does not), routes].
 */
/** The answer as one number: 0 not asked, 1 / 2 known / not by EDSM, 3 / 4 known / not by EDEXO-API (owner 2026-12-10). */
export function plottedSystemsCompact(): [number, string, string, number, number, number, 0 | 1 | 2 | 3 | 4, number][] {
  ensureLoaded();
  return [...systems.values()].map((s) => [
    s.address,
    s.name,
    s.starClass,
    s.pos[0],
    s.pos[1],
    s.pos[2],
    s.edsm === undefined ? 0 : ((s.edsm ? 1 : 2) + (s.knownBy === "edexo-api" ? 2 : 0)) as 1 | 2 | 3 | 4,
    s.routes,
  ]);
}

let plottedCache: { revision: number; list: readonly NavRouteSystem[] } | null = null;

/**
 * Every kept system, in no particular order: for the boxel and procgen look-ups, which walk it several times per
 * table request (navRouteLog() copies and sorts all of them, up to 200,000, on each call; review R3). One array per
 * revision.
 */
export function plottedSystems(): readonly NavRouteSystem[] {
  ensureLoaded();
  if (plottedCache?.revision !== revision) plottedCache = { revision, list: [...systems.values()] };
  return plottedCache.list;
}

/** The kept systems' revision (see {@link revision}). */
export function plottedRevision(): number {
  ensureLoaded();
  return revision;
}

/** Kept systems whose name holds `q` (at least 3 letters), most recently plotted first. */
export function findPlottedSystems(q: string, max = 20): NavRouteSystem[] {
  ensureLoaded();
  const needle = q.trim().toLowerCase();
  if (needle.length < 3) return [];
  const out: NavRouteSystem[] = [];
  for (const s of systems.values()) if (s.name.toLowerCase().includes(needle)) out.push(s);
  return out.sort((a, b) => b.lastSeen.localeCompare(a.lastSeen)).slice(0, max);
}

/** The last route kept, in order, for drawing on the map. */
export function lastNavRoute(): NavRouteSystem[] {
  ensureLoaded();
  const r = routes[routes.length - 1];
  return r ? r.systems.map((a) => systems.get(a)).filter((s): s is NavRouteSystem => !!s) : [];
}

export function clearNavRouteLog(): void {
  ensureLoaded();
  routes = [];
  systems.clear();
  lastKey = "";
  saveNow();
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Ask whether these systems are known, in the background: EDEXO-API while it is online (owner 2026-12-10: "the
 * Planned route using EDEXO-API, instead of the EDSM lookup"), EDSM behind it as Options allows (lookupPolicy.ts),
 * EDSM alone otherwise. Systems already answered are skipped. One check at a time: a second call while one runs is
 * ignored. `edexoApiKnown` stands in for EDEXO-API in tests.
 */
export async function checkNavRouteSystemsOnEdsm(
  addresses: number[],
  fetchImpl: typeof fetch = fetch,
  gapMs = REQUEST_GAP_MS,
  edexoApiKnown: (names: string[]) => Promise<Map<string, boolean> | undefined> = edexoApiKnownNames,
): Promise<void> {
  ensureLoaded();
  if (checking) return;
  const todo = [...new Set(addresses)]
    .map((a) => systems.get(a))
    .filter((s): s is NavRouteSystem => !!s && s.edsm === undefined);
  checking = { done: 0, total: todo.length, note: null };
  if (edexoApiFirst("known") && todo.length) {
    const known = await edexoApiKnown(todo.map((s) => s.name)).catch(() => undefined);
    if (known) {
      const at = new Date().toISOString();
      for (const s of todo) {
        s.edsm = known.get(s.name.trim()) === true;
        s.edsmAt = at;
        s.knownBy = "edexo-api";
      }
      checking = null;
      saveSoon();
      return;
    }
    if (!otherLookupsAllowed("known")) {
      checking = { done: 0, total: todo.length, note: "EDEXO-API could not be asked; Spansh and EDSM are off as its backup (Options)" };
      setTimeout(() => {
        checking = null;
      }, 15_000).unref?.();
      return;
    }
  }
  try {
    for (let i = 0; i < todo.length; i += NAMES_PER_REQUEST) {
      const batch = todo.slice(i, i + NAMES_PER_REQUEST);
      const qs = batch.map((s) => `systemName[]=${encodeURIComponent(s.name)}`).join("&");
      let r: Response | null = null;
      for (let attempt = 0; attempt < 3; attempt++) {
        r = await fetchImpl(`${EDSM_SYSTEMS_URL}?${qs}&showId=1`, {
          headers: { Accept: "application/json", "User-Agent": EDSM_USER_AGENT },
          // 20 s (review 2026-11-10 C9: none, so the check said "running" for five minutes on a dead connection).
          signal: AbortSignal.timeout(20_000),
        });
        if (r.status !== 429) break;
        checking = { ...checking, note: "EDSM rate limit — waiting a minute" };
        await sleep(RATE_LIMIT_PAUSE_MS);
        checking = { ...checking, note: null };
      }
      if (!r || !r.ok) throw new Error(`EDSM answered HTTP ${r?.status ?? "?"}`);
      const j = (await r.json().catch(() => [])) as unknown;
      const known = new Set(
        (Array.isArray(j) ? j : [])
          .map((x) => (x && typeof x === "object" ? String((x as { name?: unknown }).name ?? "") : ""))
          .map((n) => n.trim().toLowerCase()),
      );
      const at = new Date().toISOString();
      for (const s of batch) {
        s.edsm = known.has(s.name.trim().toLowerCase());
        s.edsmAt = at;
        delete s.knownBy;
      }
      checking = { ...checking, done: Math.min(todo.length, i + batch.length) };
      saveSoon();
      if (i + NAMES_PER_REQUEST < todo.length) await sleep(gapMs);
    }
    checking = null;
  } catch (e) {
    checking = { ...(checking ?? { done: 0, total: 0 }), note: errorText(e) };
    // Leave the note up a moment for the panel, then clear so the next check can start.
    setTimeout(() => {
      checking = null;
    }, 15_000).unref?.();
  }
}

/** Test seam. */
export function resetNavRouteLogForTests(): void {
  loadedFrom = null;
  revision++;
  routes = [];
  systems.clear();
  lastKey = "";
  checking = null;
}
