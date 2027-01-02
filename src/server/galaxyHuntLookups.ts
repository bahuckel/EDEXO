/*
  Spansh for a whole-galaxy hunt's nearest boxels (plan-1.4.0 §6.2; owner 2026-11-24: "nearest 20, cached", a boxel
  where the target is already known "rank lower, show"). The local tables rank every g and h boxel of the galaxy on
  estimates; the nearest 20 the hunt lists are then looked up one at a time with the Boxels screen's own Spansh look-up
  (server/boxelLookup.ts: a page every five seconds, kept 30 days in edexo-boxel-lookups.json), which gives how many of
  the boxel's systems are known and what they hold. A newer hunt replaces the queue; nothing blocks a request.
*/
import type { BoxelLookupRecord, BoxelLookupService, LookupSystemFacts } from "./boxelLookup.js";
import { LOOKUP_GAP_MS, starLabel } from "./boxelLookup.js";
import type { ExpeditionTarget } from "./expeditionTargets.js";
import type { KnownBodiesDTO, KnownSystemStateDTO } from "../shared/dto/expedition.js";
import { inStarGroup, starGroupOfTarget } from "../shared/starGroups.js";

/**
 * The last whole-galaxy hunt the galaxy map's drawer ran for bodies or stars (its target and the codes asked for),
 * for the HUD's line (owner 2026-11-24: "HUD your way"). This session only.
 */
let lastHunt: GalaxyHunt | null = null;

/**
 * The HUD's hunt: a whole-galaxy boxel hunt (its target), or the drawer's last "Known bodies" answer (target "known",
 * 2026-12-13: "the HUD's hunt line from the top row"), ranked again from the ship on each ask, so the HUD costs
 * EDEXO-API nothing. `visitedBefore`: the answer's systems the commander had already flown to when it came, so only the
 * ones flown since drop off the line.
 */
export interface GalaxyHunt {
  target: string;
  codes: string | null;
  visitShare: number;
  /** The search's name ("Gludge GG-"), what it leaves out and its order, as the drawer sent them. */
  more?: HuntMore;
  known?: { dto: KnownBodiesDTO; genus: string | null; visitedBefore: ReadonlySet<string> };
}

export interface HuntMore {
  name?: string;
  open?: boolean;
  first?: "near" | "high";
  known?: boolean;
  systemsFrom?: number;
  systemsTo?: number;
}

/** Moves when a hunt starts, changes or stops: in the snapshot, so the HUD asks again at once (owner 2026-12-04). */
let huntRevisionN = 0;
/** Pushes the snapshot (set where the routes are made). */
let onHuntChange: (() => void) | null = null;

export function setHuntChangeListener(fn: (() => void) | null): void {
  onHuntChange = fn;
}

export function huntRevision(): number {
  return huntRevisionN;
}

export function rememberHunt(target: string, codes: string | null, visitShare = 0, more: HuntMore = {}): void {
  const same = (a: HuntMore = {}): boolean =>
    (a.name ?? "") === (more.name ?? "") &&
    !a.open === !more.open &&
    (a.first ?? "near") === (more.first ?? "near") &&
    !a.known === !more.known &&
    a.systemsFrom === more.systemsFrom &&
    a.systemsTo === more.systemsTo;
  if (lastHunt?.target === target && lastHunt.codes === codes && lastHunt.visitShare === visitShare && same(lastHunt.more)) return;
  lastHunt = { target, codes, visitShare, ...(Object.keys(more).length ? { more } : {}) };
  huntRevisionN++;
  onHuntChange?.();
}

export function lastGalaxyHunt(): GalaxyHunt | null {
  return lastHunt;
}

/** The drawer's "Known bodies" answer becomes the HUD's hunt (a new answer or genus moves the revision). */
export function rememberKnownHunt(dto: KnownBodiesDTO, genus: string | null, visitedBefore: ReadonlySet<string>): void {
  const k = lastHunt?.known;
  if (lastHunt?.target === "known" && k?.dto === dto && k.genus === genus) return;
  lastHunt = { target: "known", codes: null, visitShare: 0, known: { dto, genus, visitedBefore } };
  huntRevisionN++;
  onHuntChange?.();
}

/** The hunt is over (owner 2026-12-04: the HUD's Hunt line stayed after the plan was cleared): the HUD drops its line. */
export function forgetHunt(): void {
  if (!lastHunt) return;
  lastHunt = null;
  huntRevisionN++;
  onHuntChange?.();
}

/** Boxels looked up per hunt: the nearest of the listed ones not looked up in the last 30 days. */
export const HUNT_LOOKUPS = 20;
/** How often the runner checks whether the look-up it started has finished. */
const POLL_MS = 1_000;

let service: BoxelLookupService | null = null;
let queue: string[] = [];
let running = false;
let revision = 0;
let done = 0;
/** The hunt the queue was made for: the same one asked again (the drawer polls while it runs) leaves it be. */
let queuedFor = "";
/** The boxel being looked up now. */
let current = "";

/** The Boxels screen's look-up service, set where it is made (routes/boxelRoutes.ts). */
export function setGalaxyHuntLookupService(s: BoxelLookupService | null): void {
  service = s;
}

/** A finished look-up of the boxel — every Spansh page read, or EDSM's list when Spansh was down — or null. */
export function huntLookupFor(prefix: string): BoxelLookupRecord | null {
  const r = service?.get(prefix) ?? null;
  return r?.complete || r?.source === "edsm" ? r : null;
}

/**
 * Any kept look-up of the boxel, finished or not: the systems it lists are known whatever it missed, so the list of
 * names nobody has recorded leaves them out (owner 2026-12-04: the hunt showed systems Spansh and EDSM know).
 */
export function lookupRecordFor(prefix: string): BoxelLookupRecord | null {
  return service?.get(prefix) ?? null;
}

/** Where one boxel's look-up stands: kept (with its date), waiting in the queue, being read, or none. */
export function lookupStateOf(prefix: string): { state: "done" | "queued" | "running" | "none"; fetchedAt?: string; source?: "edexo-api" | "edsm" } {
  const r = service?.get(prefix) ?? null;
  if (r?.complete || r?.source === "edsm") return { state: "done", fetchedAt: r.fetchedAt, ...(r.source ? { source: r.source } : {}) };
  if (service?.status()?.running && current === prefix) return { state: "running" };
  if (queue.includes(prefix) || current === prefix) return { state: "queued" };
  return { state: "none" };
}

/**
 * Looks one boxel up, first in the queue (the HUD's hunt boxel, the galaxy map card's button), unless it was looked up
 * in the last 30 days or is already waiting. No Spansh service: false.
 */
export function queueHuntLookup(prefix: string): boolean {
  if (!service || !prefix) return false;
  const r = service.get(prefix);
  if (r?.complete || r?.source === "edsm") return true;
  if (current !== prefix && !queue.includes(prefix)) queue.unshift(prefix);
  if (!running) void run();
  return true;
}

/** Every system a look-up knows: Spansh's list and what EDSM has that Spansh has not taken in yet, by number. */
export function lookupSystems(record: BoxelLookupRecord): Record<string, LookupSystemFacts> {
  return record.edsmExtra ? { ...record.edsmExtra, ...record.systems } : record.systems;
}

/** How far a known system has been explored: see {@link KnownSystemStateDTO}. */
export function systemStateOf(f: LookupSystemFacts): KnownSystemStateDTO {
  if (!(f.bodyCount > 0)) return "none";
  if (f.honked || f.gaps) return "open";
  return f.counted ? "whole" : "unsure";
}

/**
 * Nothing left to explore in the boxel as far as a finished look-up can tell: every number up to the highest known one
 * is known, each of them whole, and enough of them (5, as for the boxel's size) that a higher one would have shown.
 */
export function boxelFinished(record: BoxelLookupRecord | null): boolean {
  if (!record) return false;
  const systems = Object.entries(lookupSystems(record));
  if (systems.length < 5) return false;
  let highest = 0;
  for (const [n, f] of systems) {
    if (systemStateOf(f) !== "whole") return false;
    highest = Math.max(highest, Number(n));
  }
  return highest + 1 <= systems.length;
}

/** Moves each time a look-up finishes, so a cached hunt is scored again with it. */
export function huntLookupRevision(): number {
  return revision;
}

export function huntLookupState(): { queued: number; done: number } {
  return { queued: queue.length + (running ? 1 : 0), done };
}

/** The boxels the last list put in the queue, which the next one takes out again. */
let listed = new Set<string>();

/** Looks up these boxels (nearest first), the ones without a fresh look-up, in place of any still waiting. */
export function queueHuntLookups(prefixes: readonly string[]): void {
  if (!service) return;
  const nearest = prefixes.slice(0, HUNT_LOOKUPS);
  const key = nearest.join("|");
  if (key === queuedFor) return;
  queuedFor = key;
  // A boxel asked for on its own (queueHuntLookup) keeps its place in front; the last list's go.
  const asked = queue.filter((p) => !listed.has(p) && !nearest.includes(p));
  queue = [...asked, ...nearest.filter((p) => !service!.get(p))];
  listed = new Set(nearest);
  done = 0;
  if (!running) void run();
}

const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

async function run(): Promise<void> {
  running = true;
  try {
    while (queue.length && service) {
      // The Boxels screen may be looking one up: its turn first.
      while (service.status()?.running) await wait(POLL_MS);
      const prefix = queue.shift()!;
      const kept = service.get(prefix);
      if (kept?.complete || kept?.source === "edsm" || !service.start(prefix)) continue;
      current = prefix;
      await wait(POLL_MS);
      while (service.status()?.running) await wait(POLL_MS);
      current = "";
      done++;
      revision++;
      if (queue.length) await wait(LOOKUP_GAP_MS);
    }
  } finally {
    running = false;
    current = "";
  }
}

/**
 * How many of a look-up's systems already hold the target: its main star for a star (the whole kind when the name
 * is a family, "Wolf-Rayet"), the planet for an Earth-like, water or ammonia world or a helium-rich gas giant. Null
 * for what a look-up cannot tell (gas giants counted, system worth).
 */
export function knownTargetsIn(record: BoxelLookupRecord, target: ExpeditionTarget): number | null {
  const systems = Object.values(lookupSystems(record));
  if (target.kind === "star") {
    const group = starGroupOfTarget(target.star);
    if (group) return systems.filter((s) => !!s.mainStar && inStarGroup(group, s.mainStar)).length;
    const want = starLabel(target.star).toLowerCase();
    const family = !/^[obafgkmlty]$/.test(want);
    return systems.filter((s) => {
      const m = (s.mainStar ?? "").toLowerCase();
      return m === want || (family && m.startsWith(want));
    }).length;
  }
  if (target.kind === "body") {
    if (target.body === "gg") return null;
    if (target.body === "hrgg") return systems.filter((s) => s.notables.some((n) => n.kind === "helium")).length;
    return systems.filter((s) => s.bodyTypes.includes(target.body)).length;
  }
  return null;
}
