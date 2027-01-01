/**
 * Look up a boxel: EDEXO-API first, Spansh behind it (owner, 2026-10-05, plan Q1: "blank until Look up — a Look up button per
 * boxel fetches the rest from Spansh, spaced like Check EDSM").
 *
 * The systems not flown are blank in the table unless the galaxy index has them, and the index never
 * has Class I–V or Helium gas giants (it keeps only bodies that matter for biology). Spansh's system
 * search does: `POST /api/systems/search` with the boxel's prefix as the name lists the boxel's
 * systems first, 100 a page, each with every body's type, its terraforming state and the species
 * commanders logged there (`landmarks`). A boxel is a few pages, five seconds apart.
 *
 * The answer is kept per boxel for 30 days in `edexo-boxel-lookups.json` beside the user settings:
 * its own file, never the journal merge, the discoveries or the visited list. A system of the boxel
 * Spansh does not list is "not on Spansh" — undiscovered as far as anyone uploaded.
 */
import { existsSync, readFileSync } from "node:fs";
import { boxelIndexOf, parseBoxel, type BoxelLookupStatus, type BoxelNotableDTO } from "../shared/boxel.js";
import {
  BODY_TRAITS,
  isGiantStar,
  planetClassIndex,
  STAR_CLASSES,
  starClassIndex,
} from "../shared/galaxyTraits.js";
import { hasNumberGap } from "../shared/bodyNumbers.js";
import { NOTABLE_KINDS, notableKindFor, type NotableKind } from "../shared/notices.js";
import { toJournalPlanetClass } from "../shared/normalise/planetClass.js";
import { isTerraformableState } from "../shared/terraformState.js";
import { classifyGreenGiant } from "../shared/greenGasGiant.js";
import { APP_USER_AGENT } from "./appVersion.js";
import { BOXEL_MAX_ROWS } from "./boxel.js";
import { writeFileAtomic } from "./atomicWrite.js";
import { errorText } from "./errorText.js";
import { edexoApiSystemAsSpansh, type EdexoApiBoxelPage, type EdexoApiBoxelSystem, type EdexoApiClient } from "./edexoApiClient.js";
import { edexoApiLoggedAsSpanshRecord } from "./edexoApiRemoteSystem.js";
import { edexoApiFirst, edsmAllowed, lookupMode, otherLookupsAllowed } from "./lookupPolicy.js";
import { frontState } from "./edexoApiFronts.js";

const SEARCH_URL = "https://spansh.co.uk/api/systems/search";
/** EDSM's system list by name prefix: the fallback when Spansh cannot be read (owner 2026-11-24). */
const EDSM_SYSTEMS_URL = "https://www.edsm.net/api-v1/systems";
/** Check EDSM's spacing (navRouteLog.ts): one request every five seconds. */
export const LOOKUP_GAP_MS = 5_000;
const PAGE = 100;
/** As far as a boxel can list (it was 30 pages, 3,000 systems: core boxels go to -17,719; T-MVS9JTOP-A782). */
const MAX_PAGES = Math.ceil(BOXEL_MAX_ROWS / PAGE);
export const LOOKUP_CACHE_DAYS = 30;
/** A boxel kept by `since=` pages is read whole again after this long (see BoxelLookupRecord.wholeAt). */
export const WHOLE_EVERY_MS = 7 * 86_400_000;
/** EDEXO-API serves up to 1,000 systems a page; the deepest boxel (-17,719) is 18 pages. */
const EDEXO_API_PAGE = 1000;
const EDEXO_API_MAX_PAGES = Math.ceil(BOXEL_MAX_ROWS / EDEXO_API_PAGE) + 1;
/** The highest-system ask: one page sorted by address, so the highest numbers first; a short wait (it runs on Add). */
const HIGHEST_PAGE = 25;
const HIGHEST_TIMEOUT_MS = 10_000;

/** What Spansh says about one system of the boxel. */
export interface LookupSystemFacts {
  /** Spansh's id64 (= the journal's SystemAddress), so Spansh opens it without a name search. */
  id64?: number;
  mainStar: string | null;
  otherStars: string[];
  starClasses: string[];
  bodyCount: number;
  /** The count is a honk's for certain: higher than the bodies listed. Else it may be only the bodies found so far. */
  honked?: true;
  /** With `honked`: how many bodies are listed. Records before 1.4.11 have none. */
  listed?: number;
  /** The game's own count was reported, so a count not above the listed bodies is all of them (EDEXO-API only). */
  counted?: true;
  /** The bodies' numbers have a hole (shared/bodyNumbers.ts): one is still to be found, counted or not. */
  gaps?: true;
  notables: BoxelNotableDTO[];
  bodyTypes: string[];
  /** Species commanders logged there (Spansh landmarks of the exobiology genera). */
  species: string[];
  /** Where it is, light years (the shortest boxel order, shared/boxelOrder.ts). Look-ups before 1.3.8 have none. */
  pos?: [number, number, number];
}

export interface BoxelLookupRecord {
  prefix: string;
  fetchedAt: string;
  /** Every page was read: a system missing from `systems` is not on Spansh. */
  complete: boolean;
  systems: Record<string, LookupSystemFacts>;
  /**
   * Absent: Spansh. "edsm": read from EDSM because Spansh could not be (names, main stars and places only, no bodies).
   * "edexo-api": EDEXO's own service (owner 2026-12-06), asked first: the Spansh dump plus EDDN since, the whole
   * boxel in a few asks instead of a page every five seconds.
   */
  source?: "edsm" | "edexo-api";
  /**
   * The systems EDSM lists and Spansh does not (Spansh lags: owner 2026-12-04, systems he flew were missing), by
   * number: known systems for the hunt and its card, not rows of Spansh's list.
   */
  edsmExtra?: Record<string, LookupSystemFacts>;
  /**
   * The query the record was made with: 2 = the prefix search (`<prefix>*`). Older records came from Spansh's word
   * search, which stopped at the first other name (an AA-A h boxel saved "complete" with 0 of its 27 systems) and
   * count as not looked up.
   */
  q?: number;
  /**
   * When EDEXO-API last gave the whole boxel (not a `since=` page). A `since=` page misses what the service took in
   * late with an old date (a Spansh delta, the month file, an archive day read by hand; Fable review 2026-12-15 L1),
   * so a boxel kept this way is read whole again once a week (WHOLE_EVERY_MS). Absent (older records): read whole.
   */
  wholeAt?: string;
}

/** The record format of a look-up made with the prefix search. */
export const LOOKUP_QUERY = 2;

/**
 * Spansh's name filter is a word search ("Eephaim AA-A h" lists Eephaim AA-A f systems first); a trailing `*` makes
 * it a prefix search ("Eephaim AA-A h*": only the boxel's own; owner 2026-12-04).
 */
export const spanshPrefixQuery = (prefix: string): string => `${prefix}*`;

const obj = (v: unknown): Record<string, unknown> | null =>
  v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
const str = (v: unknown): string => (typeof v === "string" ? v.trim() : "");

/** "F (White) Star" → "F"; a giant counts under its class and under SG, as in the galaxy index. */
function starKeys(subtype: string): string[] {
  const i = starClassIndex(subtype);
  const out = i >= 0 ? [STAR_CLASSES[i]!.key] : [];
  if (isGiantStar(subtype)) out.push("SG");
  return out;
}

/**
 * EDEXO-API's species seen per body on a boxel page (review 2026-12-11 A5: a first look-up had none) as the Spansh
 * search result's landmarks, so spanshSearchSystemFacts reads them like Spansh's.
 */
function withLoggedSpecies(spanshLike: Record<string, unknown>, s: EdexoApiBoxelSystem, bio: unknown): Record<string, unknown> {
  if (!bio || !s.name) return spanshLike;
  const logged = edexoApiLoggedAsSpanshRecord(s.name, s.bodyList as unknown as Record<string, unknown>[], bio);
  const byName = new Map(((logged?.bodies as { name: string; landmarks: unknown[] }[] | undefined) ?? []).map((b) => [b.name, b.landmarks]));
  if (!byName.size) return spanshLike;
  const bodies = (spanshLike.bodies as Record<string, unknown>[]).map((b) => {
    const lm = byName.get(String(b.name));
    return lm ? { ...b, landmarks: lm } : b;
  });
  return { ...spanshLike, bodies };
}

/** "F (White) Star" → "F", "Neutron Star" → "Neutron Star", "M (Red giant) Star" → "M giant". */
export function starLabel(subtype: string): string {
  const m = /^([OBAFGKMLTY]) \(([^)]*)\) Star$/.exec(subtype);
  if (m)
    return /giant/i.test(m[2]!)
      ? `${m[1]} ${m[2]!.toLowerCase().includes("super") ? "supergiant" : "giant"}`
      : m[1]!;
  return subtype.replace(/ Star$/, "") || subtype;
}

/**
 * One EDSM system (api-v1/systems with showPrimaryStar, showCoordinates, showId) → its facts: the main star and the
 * place; EDSM's list carries no bodies. Exported for tests.
 */
export function edsmSystemFacts(sys: unknown): LookupSystemFacts | null {
  const s = obj(sys);
  if (!s) return null;
  const type = str(obj(s.primaryStar)?.type);
  const c = obj(s.coords);
  return {
    ...(typeof s.id64 === "number" && Number.isSafeInteger(s.id64) ? { id64: s.id64 } : {}),
    mainStar: type ? starLabel(type) : null,
    otherStars: [],
    starClasses: type ? starKeys(type) : [],
    bodyCount: 0,
    notables: [],
    bodyTypes: [],
    species: [],
    ...(c && [c.x, c.y, c.z].every((v) => typeof v === "number" && Number.isFinite(v))
      ? { pos: [c.x, c.y, c.z] as [number, number, number] }
      : {}),
  };
}

/**
 * One Spansh search result → its facts. Exported for tests. `isPlant` says which landmark types are
 * exobiology genera (Spansh lists geology and space life as landmarks too).
 */
export function spanshSearchSystemFacts(
  sys: unknown,
  isPlant: (genus: string) => boolean,
): LookupSystemFacts | null {
  const s = obj(sys);
  if (!s) return null;
  const bodies = Array.isArray(s.bodies)
    ? s.bodies.map(obj).filter((b): b is Record<string, unknown> => !!b)
    : [];
  const stars = bodies.filter((b) => str(b.type) === "Star");
  const main =
    stars.find((b) => b.is_main_star === true) ??
    stars.find((b) => Number(b.distance_to_arrival) === 0) ??
    null;
  const others = stars.filter((b) => b !== main);
  const starClasses = [...new Set([main, ...others].flatMap((b) => (b ? starKeys(str(b.subtype)) : [])))];
  const count = new Map<NotableKind, number>();
  const bodyTypes = new Set<string>();
  const species = new Set<string>();
  for (const b of bodies) {
    for (const l of Array.isArray(b.landmarks) ? b.landmarks : []) {
      const lm = obj(l);
      if (lm && isPlant(str(lm.type)) && str(lm.subtype)) species.add(str(lm.subtype));
    }
    if (str(b.type) !== "Planet") continue;
    const pc = toJournalPlanetClass(str(b.subtype)) ?? str(b.subtype);
    // Exact class only (owner): "Helium-rich gas giant" normalises to "Helium rich gas giant", never this.
    const kind = notableKindFor(pc, str(b.terraforming_state));
    if (kind) count.set(kind, (count.get(kind) ?? 0) + 1);
    if (classifyGreenGiant({ planetClass: pc, surfaceTemperatureK: null, bodyName: str(b.name) }))
      count.set("green", (count.get("green") ?? 0) + 1);
    const ti = planetClassIndex(str(b.subtype));
    if (ti >= 0) bodyTypes.add(BODY_TRAITS[ti]!.key);
    if (isTerraformableState(str(b.terraforming_state))) bodyTypes.add("terraformable");
  }
  const sysName = str(s.name);
  const gaps = hasNumberGap(bodies.map((b) => (sysName && str(b.name).startsWith(`${sysName} `) ? str(b.name).slice(sysName.length) : null)));
  return {
    ...(typeof s.id64 === "number" && Number.isSafeInteger(s.id64) ? { id64: s.id64 } : {}),
    mainStar: main ? starLabel(str(main.subtype)) : null,
    otherStars: others.map((b) => starLabel(str(b.subtype))),
    starClasses,
    bodyCount: typeof s.body_count === "number" ? Math.max(s.body_count, bodies.length) : bodies.length,
    ...(typeof s.body_count === "number" && s.body_count > bodies.length ? { honked: true as const, listed: bodies.length } : {}),
    ...(typeof s.fss_count === "number" ? { counted: true as const } : {}),
    ...(gaps ? { gaps: true as const } : {}),
    notables: NOTABLE_KINDS.filter((k) => count.has(k.key)).map((k) => ({
      kind: k.key,
      n: count.get(k.key)!,
    })),
    bodyTypes: [...bodyTypes],
    species: [...species].sort(),
    ...([s.x, s.y, s.z].every((v) => typeof v === "number" && Number.isFinite(v))
      ? { pos: [s.x, s.y, s.z] as [number, number, number] }
      : {}),
  };
}

export interface BoxelLookupService {
  /** The kept answer for a boxel (by prefix), or null when never looked up or older than 30 days. */
  get(prefix: string): BoxelLookupRecord | null;
  status(): BoxelLookupStatus | null;
  /** Starts looking a boxel up (one at a time). False when another is running or the name is no boxel. */
  start(prefix: string): boolean;
  stop(): void;
  /**
   * The highest system number Spansh knows in the boxel, from one search sorted by address (the system number sits in
   * the address's top bits, so within a boxel address order is number order): what a boxel added by any of its
   * systems reaches (owner 2026-12-04: Screakao UT-Z d13-0 added as one row; Spansh knows d13-7450). Null when Spansh
   * cannot be read or knows none of it.
   */
  highest(prefix: string): Promise<number | null>;
}

type FetchLike = typeof fetch;

export function createBoxelLookups(opts: {
  filePath: string | null;
  isPlant: (genus: string) => boolean;
  fetchImpl?: FetchLike;
  gapMs?: number;
  now?: () => number;
  /** Asked before Spansh; null / absent: Spansh only. */
  edexoApi?: EdexoApiClient | null;
}): BoxelLookupService {
  const now = opts.now ?? Date.now;
  const gapMs = opts.gapMs ?? LOOKUP_GAP_MS;
  let records = load(opts.filePath);
  let state: BoxelLookupStatus | null = null;
  let stopAsked = false;

  const fresh = (r: BoxelLookupRecord) => now() - Date.parse(r.fetchedAt) < LOOKUP_CACHE_DAYS * 86_400_000;

  function persist(): void {
    if (!opts.filePath) return;
    records = records.filter(fresh);
    try {
      writeFileAtomic(opts.filePath, `${JSON.stringify({ formatVersion: 1, boxels: records })}\n`, "utf8");
    } catch {
      /* kept in memory */
    }
  }

  async function run(prefix: string): Promise<void> {
    const systems: Record<string, LookupSystemFacts> = {};
    let complete = false;
    const same = (r: BoxelLookupRecord) => r.prefix.toLowerCase() === prefix.toLowerCase();
    const before = records.find(same) ?? null;
    let extra: Record<string, LookupSystemFacts> | null = null;
    // Kept page by page, so the table fills while it runs.
    const keep = () => {
      records = [
        { prefix, fetchedAt: new Date(now()).toISOString(), complete, systems: { ...systems }, ...(extra ? { edsmExtra: extra } : {}), q: LOOKUP_QUERY },
        ...records.filter((r) => !same(r)),
      ];
    };
    try {
      // EDEXO-API first: the whole boxel in a page per 1,000 systems. Not reached / not known: Spansh as before. A whole
      // earlier EDEXO-API look-up asks only for what changed since (Fable review 2026-12-13 P4: `since=`), its systems
      // kept and the changed ones replaced. The page's `count` is the boxel's whole number of systems: when the kept
      // ones and the changed ones do not add up to it, the service took in systems with an old date (review 2026-12-15
      // L1) and the boxel is read whole; so it is once a week whatever the count says (a body added to a known system).
      const kept = before && before.source === "edexo-api" && before.complete && before.q === LOOKUP_QUERY ? before : null;
      const wholeDue = !kept?.wholeAt || !(now() - Date.parse(kept.wholeAt) < WHOLE_EVERY_MS);
      const sinceOf = kept && !wholeDue ? sinceFor(kept.fetchedAt) : null;
      const sincePage = sinceOf ? await fromEdexoApi(prefix, sinceOf) : null;
      let changed = sincePage ? sincePage.systems : null;
      if (sincePage && kept && sincePage.count != null && sincePage.count !== Object.keys({ ...kept.systems, ...sincePage.systems }).length)
        changed = null;
      const whole = changed || stopAsked ? null : await fromEdexoApi(prefix);
      const own = changed ? { ...kept!.systems, ...changed } : (whole?.systems ?? null);
      const wholeAt = changed ? kept!.wholeAt : new Date(now()).toISOString();
      if (stopAsked) {
        // Stopped while EDEXO-API was asked: nothing new read, so the last look-up stays (an empty one never replaces it).
        records = [...(before ? [before] : []), ...records.filter((r) => !same(r))];
        state = { ...state!, running: false, note: "Stopped before anything was read; the last look-up is kept." };
        return;
      }
      // It knows none of the boxel's systems and an earlier look-up does: that one stays (its answer replaces nothing).
      if (own && !Object.keys(own).length && before && Object.keys(before.systems).length) {
        records = [before, ...records.filter((r) => !same(r))];
        state = { ...state!, running: false, pages: 1, systems: 0, note: "EDEXO-API knows none of this boxel's systems; the last look-up is kept." };
        return;
      }
      if (own) {
        Object.assign(systems, own);
        // EDEXO-API's species can be fewer: an earlier Spansh look-up's species stay with their systems.
        if (before && !before.source) {
          for (const [n, f] of Object.entries(systems)) {
            const old = before.systems[n];
            if (old?.species.length && !f.species.length) systems[n] = { ...f, species: old.species };
          }
        }
        complete = true;
        // Its answer is the whole of it (owner 2026-12-10: "no record" counts): EDSM is not asked for what it lacks.
        records = [
          { prefix, fetchedAt: new Date(now()).toISOString(), complete, systems: { ...systems }, ...(extra ? { edsmExtra: extra } : {}), source: "edexo-api" as const, q: LOOKUP_QUERY, ...(wholeAt ? { wholeAt } : {}) },
          ...records.filter((r) => !same(r)),
        ];
        persist();
        const nSys = Object.keys(systems).length;
        state = {
          ...state!,
          running: false,
          pages: 1,
          systems: nSys,
          note: changed
            ? `${nSys} systems known (EDEXO-API); ${Object.keys(changed).length} changed since the last look-up.`
            : nSys
              ? `${nSys} systems known (EDEXO-API); the rest are not there.`
              : "EDEXO-API knows none of this boxel's systems.",
        };
        return;
      }
      // EDEXO-API could not answer and Spansh is off as its backup (Options): EDSM's list, or the last look-up stays.
      if (!otherLookupsAllowed("boxels") && edsmAllowed()) throw new Error("switched off in Options");
      if (!otherLookupsAllowed("boxels")) {
        records = [...(before ? [before] : []), ...records.filter((r) => !same(r))];
        state = { ...state!, running: false, note: "EDEXO-API could not answer; Spansh and EDSM are switched off (Options). The last look-up is kept." };
        return;
      }
      for (let page = 0; page < MAX_PAGES && !stopAsked; page++) {
        if (page > 0) await new Promise((r) => setTimeout(r, gapMs));
        if (stopAsked) break;
        const res = await (opts.fetchImpl ?? fetch)(SEARCH_URL, {
          method: "POST",
          headers: { "Content-Type": "application/json", "User-Agent": APP_USER_AGENT },
          body: JSON.stringify({ filters: { name: { value: spanshPrefixQuery(prefix) } }, size: PAGE, page }),
          signal: AbortSignal.timeout(60_000),
        });
        if (!res.ok) throw new Error(`Spansh answered HTTP ${res.status}`);
        const j = obj(await res.json());
        const results = Array.isArray(j?.results) ? j.results : [];
        for (const r of results) {
          // The prefix search lists only the boxel's own; a near name ("d130-…" for "d13-") is skipped, not the end.
          const n = boxelIndexOf(str(obj(r)?.name), prefix);
          if (n == null) continue;
          const f = spanshSearchSystemFacts(r, opts.isPlant);
          if (f) systems[String(n)] = f;
        }
        state = { ...state!, pages: page + 1, systems: Object.keys(systems).length };
        keep();
        const total = typeof j?.count === "number" ? j.count : 0;
        if (results.length < PAGE || (page + 1) * PAGE >= total) {
          complete = true;
          break;
        }
      }
      // Stopped part-way: a whole earlier look-up knows more than the pages read so far.
      if (stopAsked && !complete && before?.complete && before.q === LOOKUP_QUERY) {
        records = [before, ...records.filter((r) => !same(r))];
        persist();
        state = {
          ...state!,
          running: false,
          systems: Object.keys(before.systems).length,
          note: `Stopped; the last whole look-up (${before.fetchedAt.slice(0, 10)}) is kept.`,
        };
        return;
      }
      // EDSM's names too, one request: what Spansh has not taken in yet is known all the same.
      if (complete && !stopAsked) {
        const edsm = await fromEdsm(prefix).catch(() => null);
        if (edsm) {
          extra = {};
          for (const [n, f] of Object.entries(edsm)) if (!systems[n]) extra[n] = f;
          if (!Object.keys(extra).length) extra = null;
        }
      }
      keep();
      persist();
      state = {
        ...state!,
        running: false,
        note: stopAsked
          ? `Stopped: ${Object.keys(systems).length} systems so far.`
          : !complete
            ? `${Object.keys(systems).length} systems read; Spansh has more past the last page read.`
            : Object.keys(systems).length
            ? `${Object.keys(systems).length} systems on Spansh${extra ? `, ${Object.keys(extra).length} more on EDSM` : ""}; the rest are not there.`
            : "Spansh lists none of its systems (none uploaded yet, or its search missed them).",
      };
    } catch (e) {
      // A whole earlier Spansh look-up is worth more than EDSM's main stars: keep it (review R1).
      if (before?.complete && before.source !== "edsm" && before.q === LOOKUP_QUERY) {
        records = [before, ...records.filter((r) => !same(r))];
        persist();
        state = {
          ...state!,
          running: false,
          systems: Object.keys(before.systems).length,
          note: `Spansh could not be read (${errorText(e)}); the last whole look-up (${before.fetchedAt.slice(0, 10)}) is kept.`,
        };
        return;
      }
      // Spansh down: EDSM's list of the boxel's names, main stars and places, one request.
      const edsm = stopAsked ? null : await fromEdsm(prefix).catch(() => null);
      if (edsm) {
        records = [
          // Not `complete`: a system EDSM does not list says nothing about Spansh (the Boxels table's "not on Spansh").
          { prefix, fetchedAt: new Date(now()).toISOString(), complete: false, systems: edsm, source: "edsm" as const, q: LOOKUP_QUERY },
          ...records.filter((r) => !same(r)),
        ];
        persist();
        state = {
          ...state!,
          running: false,
          systems: Object.keys(edsm).length,
          note: `Spansh could not be read (${errorText(e)}); EDSM lists ${Object.keys(edsm).length} of its systems (main stars only, no bodies).`,
        };
        return;
      }
      // A failed look-up leaves the last whole one in place.
      records = [...(before ? [before] : []), ...records.filter((r) => !same(r))];
      state = {
        ...state!,
        running: false,
        note: `Spansh could not be read: ${errorText(e)}`,
      };
    }
  }

  /**
   * The boxel's systems from EDEXO-API, by number (none when it doesn't know the boxel: its "no record" is the answer,
   * owner 2026-12-10), with the boxel's whole number of systems as the service counts it (also on a `since=` page);
   * null when it can't be asked or failed midway.
   */
  async function fromEdexoApi(
    prefix: string,
    since?: string,
  ): Promise<{ systems: Record<string, LookupSystemFacts>; count: number | null } | null> {
    const api = opts.edexoApi;
    // Options' "Spansh and EDSM only", or the service has boxels off (review 2026-12-11 §1.5): not asked.
    if (!api?.usable || lookupMode() === "others-only" || frontState("boxels") === "off") return null;
    const out: Record<string, LookupSystemFacts> = {};
    let count: number | null = null;
    let from = 0;
    for (let i = 0; i < EDEXO_API_MAX_PAGES && !stopAsked; i++) {
      const page = await api.getJson<EdexoApiBoxelPage>(
        `/v1/boxel?prefix=${encodeURIComponent(prefix)}&from=${from}&limit=${EDEXO_API_PAGE}${since ? `&since=${encodeURIComponent(since)}` : ""}`,
      );
      if (page === null && i === 0) return { systems: out, count: 0 };
      if (!page || !Array.isArray(page.systems)) return null;
      if (i === 0 && typeof page.count === "number" && Number.isFinite(page.count)) count = page.count;
      for (const s of page.systems) {
        const f = spanshSearchSystemFacts(withLoggedSpecies(edexoApiSystemAsSpansh(s), s, page.bio?.[s.id64]), opts.isPlant);
        if (f && Number.isInteger(s.n)) out[String(s.n)] = f;
      }
      if (state) state = { ...state, pages: i + 1, systems: Object.keys(out).length };
      if (page.next == null) return { systems: out, count };
      from = page.next;
    }
    return null;
  }

  /** The boxel's systems on EDSM, by system number; null when EDSM cannot be read either. */
  async function fromEdsm(prefix: string): Promise<Record<string, LookupSystemFacts> | null> {
    if (!edsmAllowed()) return null;
    const url = `${EDSM_SYSTEMS_URL}?systemName=${encodeURIComponent(prefix)}&showPrimaryStar=1&showCoordinates=1&showId=1`;
    const res = await (opts.fetchImpl ?? fetch)(url, {
      headers: { "User-Agent": APP_USER_AGENT },
      signal: AbortSignal.timeout(60_000),
    });
    if (!res.ok) return null;
    const list = (await res.json()) as unknown;
    if (!Array.isArray(list)) return null;
    const out: Record<string, LookupSystemFacts> = {};
    for (const r of list) {
      const n = boxelIndexOf(str(obj(r)?.name), prefix);
      const f = n == null ? null : edsmSystemFacts(r);
      if (f) out[String(n)] = f;
    }
    return out;
  }

  return {
    get(prefix) {
      const r = records.find((x) => x.prefix.toLowerCase() === prefix.toLowerCase());
      // A record from the old word search is not a look-up of the boxel (see `q`): looked up again.
      return r && fresh(r) && r.q === LOOKUP_QUERY ? r : null;
    },
    status: () => state,
    start(prefix) {
      if (state?.running) return false;
      const b = parseBoxel(prefix);
      if (!b) return false;
      stopAsked = false;
      state = { prefix: b.prefix, boxel: b.boxel, running: true, pages: 0, systems: 0, note: null, asking: opts.edexoApi?.usable && edexoApiFirst("boxels") ? "edexo-api" : "spansh" };
      void run(b.prefix);
      return true;
    },
    stop() {
      stopAsked = true;
    },
    async highest(prefix) {
      const b = parseBoxel(prefix);
      if (!b) return null;
      if (opts.edexoApi?.usable && frontState("boxels") !== "off") {
        const page = await opts.edexoApi.getJson<EdexoApiBoxelPage>(`/v1/boxel?prefix=${encodeURIComponent(b.prefix)}&limit=1`);
        if (page && typeof page.top === "number") return Math.min(BOXEL_MAX_ROWS - 1, page.top);
        // It answered and knows no system there: final (owner 2026-12-10); Spansh only when it could not be asked.
        if (page !== undefined) return null;
      }
      if (!otherLookupsAllowed("boxels")) return null;
      try {
        const res = await (opts.fetchImpl ?? fetch)(SEARCH_URL, {
          method: "POST",
          headers: { "Content-Type": "application/json", "User-Agent": APP_USER_AGENT },
          body: JSON.stringify({
            filters: { name: { value: spanshPrefixQuery(b.prefix) } },
            sort: [{ id64: { direction: "desc" } }],
            size: HIGHEST_PAGE,
            page: 0,
          }),
          signal: AbortSignal.timeout(HIGHEST_TIMEOUT_MS),
        });
        if (!res.ok) return null;
        const j = obj(await res.json());
        let top = -1;
        // The name filter also lists near names: only the boxel's own systems count.
        for (const r of Array.isArray(j?.results) ? j.results : []) {
          const n = boxelIndexOf(str(obj(r)?.name), b.prefix);
          if (n != null && n > top) top = n;
        }
        return top >= 0 ? Math.min(BOXEL_MAX_ROWS - 1, top) : null;
      } catch {
        return null;
      }
    },
  };
}

/**
 * The `since=` for a boxel asked again: the last look-up's time, a week and a day earlier. EDEXO-API up to 0.1.9 dates a
 * system by the newest observation in it, and the archive top-ups bring a day's (the weekly run: a week's) observations
 * late: anything that arrived after the last look-up is newer than this. What arrives with an older date still is
 * caught by the count check and the weekly whole read in `run` (review 2026-12-15 L1); 0.1.10 answers `since=` by the
 * time it wrote a system, which needs no slack at all.
 */
export function sinceFor(fetchedAt: string): string | null {
  const t = Date.parse(fetchedAt);
  return Number.isFinite(t) ? new Date(t - 8 * 86_400_000).toISOString() : null;
}

function load(filePath: string | null): BoxelLookupRecord[] {
  if (!filePath || !existsSync(filePath)) return [];
  try {
    const j = JSON.parse(readFileSync(filePath, "utf8")) as { boxels?: BoxelLookupRecord[] };
    return (j.boxels ?? []).filter(
      (r) => r && typeof r.prefix === "string" && typeof r.fetchedAt === "string" && obj(r.systems),
    );
  } catch {
    return [];
  }
}
