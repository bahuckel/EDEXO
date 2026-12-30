/**
 * The EDDN watch tab's collector (shared/eddnCollect.ts; owner, 2026-12-04: "not to save everything scanned, only
 * specific things with filters ... very similar to [his EDDN bio collector] in a tab"). What the watch hears
 * (eddnWatch.ts: bodies joined across messages in its window, codex entries, and every envelope for the scoreboard)
 * comes in here:
 *
 * - each body that changed is flattened into the rule fields and run through his keep / drop rules; a kept body is
 *   stored and updated by later news of it; the rest stays in the watch's window until it runs out (that is the
 *   collector's "pending" pool);
 * - every codex entry goes to the **codex ledger** (one row per entry, system and body; the first heard per entry and
 *   region marks "new in region"), whatever the rules say;
 * - every envelope is tallied (what the relay carries, by event and by app) and scored (collectScoreboard.ts).
 *
 * Kept in `edexo-eddn-collector.json` in the profile, written at most once a minute and on shutdown.
 */
import { existsSync, readFileSync } from "node:fs";
import {
  defaultEddnRules,
  eddnDecide,
  EDDN_FIELDS,
  EDDN_RULES_MAX,
  validateEddnRule,
  type EddnBodyRowDTO,
  type EddnCodexRowDTO,
  type EddnCollectRecentDTO,
  type EddnCollectRule,
  type EddnCollectStatusDTO,
  type EddnFieldValues,
} from "../../shared/eddnCollect.js";
import { classifyGreenGiant, greenCodexFits, greenCodexId } from "../../shared/greenGasGiant.js";
import { writeFileAtomic } from "../atomicWrite.js";
import { EddnScorer } from "./collectScoreboard.js";
import type { EddnEnvelope } from "./eddnMessage.js";
import type { WatchBody } from "./watchBodies.js";
import type { StarPos, WatchEvent } from "./watchEvents.js";
import { EARTH_G_MS2 } from "../../shared/journalPhysics.js";

type CodexEvent = Extract<WatchEvent, { kind: "codex" }>;

/** A codex entry heard on a body. */
export interface BodyCodexHit {
  token: string;
  name: string;
  biology: boolean;
  region: string | null;
  newInRegion: boolean;
  at: string;
}

export interface KeptBody {
  body: WatchBody;
  codex: BodyCodexHit[];
  rules: string[];
  keptAt: string;
  updates: number;
  /** Distance from him when it was kept (ly); null when not known. */
  distanceLy: number | null;
  software: string[];
}

interface CodexRow {
  token: string;
  name: string;
  category: string | null;
  region: string | null;
  systemId64: string;
  system: string | null;
  body: string | null;
  firstAt: string;
  lastAt: string;
  count: number;
  newInRegion: boolean;
}

export interface CollectorDeps {
  /** A species or variant codex token's species name ("Stratum Tectonicas"), else null. */
  speciesName(token: string): string | null;
  /** A genus token's name ("Stratum"), else null. */
  genusName(token: string): string | null;
  /** A species' list price (credits), else null. */
  priceOf(species: string): number | null;
  /** A codex token's English name, else null. */
  codexName(token: string): string | null;
  /** A codex region token ("$Codex_RegionName_18;") as its name ("Inner Orion Spur"), else null. */
  regionName(token: string): string | null;
  /** A plant (species, colour) nobody has reported in this region by EDEXO's codex data (EDSM's dump). */
  plantNewInRegion(region: string, species: string, colour: string | null): boolean;
  /** Where he is; null when not known. */
  here(): StarPos | null;
  /** The systems Frontier populated (SystemAddress digits). */
  bubble: ReadonlySet<string>;
  /** A keep rule with "ring the bell" kept a body. */
  notify?(rule: EddnCollectRule, kept: KeptBody, why: string): void;
  filePath?: string | null;
  now?: () => number;
}

export const KEPT_MAX = 20_000;
export const CODEX_ROWS_MAX = 30_000;
const RECENT_MAX = 60;
/** The most rows of a list one request gives (the CSV export reads them all, this many at a time). */
const PAGE_MAX = 5000;
const TALLY_KEYS_MAX = 200;
const SYSTEMS_MAX = 50_000;
const SCORE_DAYS = 90;
const SAVE_EVERY_MS = 60_000;
const NEAREST_FIRST = new Set(["distanceFromYouLy", "distanceFromSolLy", "distanceLs"]);
const G = EARTH_G_MS2;
const ATM = 101325;

export interface EddnCollector {
  onBody(b: WatchBody): void;
  onCodex(e: CodexEvent): void;
  onEnvelope(env: EddnEnvelope): void;
  status(): EddnCollectStatusDTO;
  rules(): EddnCollectRule[];
  putRule(input: unknown): { rule: EddnCollectRule } | { error: string };
  deleteRule(id: string): boolean;
  moveRule(id: string, by: -1 | 1): boolean;
  /** What a draft rule would keep among the bodies in the watch's window and the kept ones. */
  testRule(input: unknown): { error: string } | { pending: number; kept: number; sample: EddnBodyRowDTO[] };
  /**
   * The kept bodies, filtered and sorted: by a rule field, "keptAt", "lastAt", "body" (its name), "what" (the one-line
   * summary) or "rules"; `dir` 1 up, -1 down (default: newest, biggest, nearest first, names A to Z).
   * `total`: rows the filter keeps; `all`: the whole list (what "Empty list" removes).
   */
  bodies(q: { text?: string; rule?: string; sort?: string; dir?: 1 | -1; page?: number; size?: number }): { total: number; all: number; rows: EddnBodyRowDTO[] };
  body(key: string): (EddnBodyRowDTO & { codex: BodyCodexHit[]; scan: WatchBody["scan"] }) | null;
  deleteBody(key: string): boolean;
  /** Empties the kept list (owner 2026-12-08: a way to clear it); returns how many were dropped. */
  clearBodies(): number;
  /**
   * The codex ledger, sorted by "firstAt" (default, newest first), "lastAt", "name", "region", "place", "count" or "newInRegion".
   * `total`: rows the filter keeps; `all`: the whole ledger (what "Empty list" removes).
   */
  codex(q: { newOnly?: boolean; text?: string; sort?: string; dir?: 1 | -1; page?: number; size?: number }): { total: number; all: number; rows: EddnCodexRowDTO[] };
  /**
   * Empties the codex ledger (owner 2026-12-08: "needs an Empty list"); returns how many rows went. What was first
   * heard where (codexFirsts) stays: without it every entry heard again would count as new in its region.
   */
  clearCodex(): number;
  scoreboard(days: number): ReturnType<EddnScorer["table"]>;
  /** Writes the file now if anything changed (shutdown). */
  flush(): void;
  /** Once a minute: the scoreboard's honk window, the save. */
  tick(): void;
}

type SortValue = number | string | boolean | string[] | null | undefined;

/** One sort step: numbers and flags by value, text A to Z, lists by their text; unknown or empty last either way. */
export function compareSort(x: SortValue, y: SortValue, dir: 1 | -1): number {
  const blank = (v: SortValue) => v == null || v === "" || (Array.isArray(v) && v.length === 0);
  if (blank(x) || blank(y)) return blank(x) === blank(y) ? 0 : blank(x) ? 1 : -1;
  const n = (v: SortValue) => (typeof v === "boolean" ? (v ? 1 : 0) : v);
  const a = n(x);
  const b = n(y);
  const d = typeof a === "number" && typeof b === "number" ? a - b : String(Array.isArray(a) ? a.join(", ") : a).localeCompare(String(Array.isArray(b) ? b.join(", ") : b));
  return d * dir;
}

const dist = (a: StarPos | null, b: StarPos | null): number | null =>
  a && b ? Math.round(Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z) * 10) / 10 : null;

function tally(map: Record<string, number>, key: string): void {
  if (map[key] === undefined && Object.keys(map).length >= TALLY_KEYS_MAX) return;
  map[key] = (map[key] ?? 0) + 1;
}

export function createEddnCollector(deps: CollectorDeps): EddnCollector {
  const now = deps.now ?? Date.now;
  let rules: EddnCollectRule[] = defaultEddnRules();
  const kept = new Map<string, KeptBody>();
  // Bodies still waiting (the watch's window holds them; this keeps the latest copy and their codex entries).
  const pending = new Map<string, { body: WatchBody; codex: BodyCodexHit[] }>();
  const systems = new Map<string, { stars: Map<number, string> }>();
  const codexRows = new Map<string, CodexRow>();
  const codexFirsts = new Set<string>();
  /*
    Bodies he removed from Kept (one, or the whole list): not kept again when another commander's scan of them comes
    in, and no new notice (review 2026-12-10). Insertion order, the oldest dropped past REMOVED_MAX.
  */
  const removed = new Set<string>();
  const REMOVED_MAX = 20_000;
  const forget = (key: string) => {
    removed.delete(key);
    removed.add(key);
    if (removed.size > REMOVED_MAX) removed.delete(removed.values().next().value!);
  };
  const scorer = new EddnScorer(deps.bubble, now);
  const recent: EddnCollectRecentDTO[] = [];
  const byEvent: Record<string, number> = {};
  const bySoftware: Record<string, number> = {};
  let droppedByRule = 0;
  let dirty = false;
  let lastSave = now();

  load();

  function load(): void {
    if (!deps.filePath || !existsSync(deps.filePath)) return;
    try {
      const j = JSON.parse(readFileSync(deps.filePath, "utf8")) as Record<string, unknown>;
      if (Array.isArray(j.rules)) {
        const ok = (j.rules as unknown[]).flatMap((r) => {
          const v = validateEddnRule(r);
          if (!("rule" in v)) return [];
          const hits = typeof (r as { hits?: unknown }).hits === "number" ? (r as { hits: number }).hits : 0;
          return [{ ...v.rule, id: String((r as { id?: unknown }).id ?? v.rule.id), hits }];
        });
        rules = ok.slice(0, EDDN_RULES_MAX);
      }
      for (const k of Array.isArray(j.kept) ? (j.kept as KeptBody[]) : [])
        if (k?.body?.key) kept.set(k.body.key, { ...k, software: Array.isArray(k.software) ? k.software : [], codex: Array.isArray(k.codex) ? k.codex : [] });
      // The file says the same few thousand names over and over: each is kept once.
      const texts = new Map<string, string>();
      const once = <T extends string | null>(s: T): T => {
        if (typeof s !== "string") return s;
        const had = texts.get(s);
        if (had === undefined) texts.set(s, s);
        return (had ?? s) as T;
      };
      for (const r of Array.isArray(j.codexRows) ? (j.codexRows as CodexRow[]) : [])
        if (r?.token)
          codexRows.set(`${r.token}|${r.systemId64}|${r.body ?? ""}`, {
            ...r,
            token: once(r.token),
            name: once(r.name),
            category: once(r.category),
            region: once(r.region),
            systemId64: once(r.systemId64),
            system: once(r.system),
            body: once(r.body),
            lastAt: r.lastAt === r.firstAt ? r.firstAt : r.lastAt,
          });
      for (const f of Array.isArray(j.codexFirsts) ? (j.codexFirsts as unknown[]) : []) if (typeof f === "string") codexFirsts.add(f);
      for (const r of Array.isArray(j.removed) ? (j.removed as unknown[]) : []) if (typeof r === "string") forget(r);
      scorer.restore(j.score as { daily?: unknown; ids?: unknown; uploaders?: unknown });
      clearNonPlantNew();
    } catch {
      /* a broken file: start again, it is written over at the next save */
    }
  }

  /**
   * Files written before 2026-12-04 marked star and planet types "new in region" once the ledger's oldest row was a
   * week old, and EDDN rows carry their upload's own timestamp, so a replayed old upload made that true on day one:
   * an F star in Colonia came up "new". The marks are cleared and a body kept only for them is dropped.
   */
  function clearNonPlantNew(): void {
    for (const r of codexRows.values()) if (r.newInRegion && !/biology/i.test(r.category ?? "") && deps.speciesName(r.token) == null) r.newInRegion = false;
    for (const [key, k] of kept) {
      let cleared = false;
      for (const c of k.codex)
        if (c.newInRegion && !c.biology) {
          c.newInRegion = false;
          cleared = true;
        }
      if (!cleared || k.codex.some((c) => c.newInRegion)) continue;
      k.rules = k.rules.filter((id) => id !== "codex-new");
      if (k.rules.length === 0) kept.delete(key);
      dirty = true;
    }
  }

  function save(): void {
    lastSave = now();
    if (!dirty || !deps.filePath) return;
    dirty = false;
    scorer.prune(SCORE_DAYS);
    const body = {
      formatVersion: 1,
      rules,
      kept: [...kept.values()],
      codexRows: [...codexRows.values()],
      codexFirsts: [...codexFirsts],
      removed: [...removed],
      score: scorer.rollups(),
    };
    try {
      writeFileAtomic(deps.filePath, `${JSON.stringify(body)}\n`, "utf8");
    } catch {
      dirty = true;
    }
  }

  const changed = () => {
    dirty = true;
    if (now() - lastSave > SAVE_EVERY_MS) save();
  };

  /* ---- fields ---- */

  const speciesOf = (b: WatchBody, codex: readonly BodyCodexHit[]): string[] => {
    const out: string[] = [];
    for (const t of b.species) {
      const n = deps.speciesName(t);
      if (n && !out.includes(n)) out.push(n);
    }
    for (const c of codex) {
      if (!c.biology) continue;
      const n = deps.speciesName(c.token);
      if (n && !out.includes(n)) out.push(n);
    }
    return out;
  };

  function values(b: WatchBody, codex: readonly BodyCodexHit[], at: StarPos | null = deps.here()): EddnFieldValues {
    const s = b.scan ?? {};
    const sys = systems.get(b.systemId64);
    const starClasses = sys ? [...new Set(sys.stars.values())] : [];
    const species = speciesOf(b, codex);
    const prices = species.map((n) => deps.priceOf(n) ?? 0);
    const inBubble = deps.bubble.has(b.systemId64);
    const unwalked = b.footfall === false && !inBubble;
    const base = prices.reduce((a, p) => a + p, 0);
    const ggg = s.planetClass
      ? classifyGreenGiant({
          planetClass: s.planetClass,
          surfaceTemperatureK: s.surfaceTemperature,
          massEM: s.massEM,
          radiusM: s.radius,
          bodyName: b.body,
          codex: codex.some((c) => /green/i.test(c.name) && /giant/i.test(c.name)),
        })
      : null;
    const genera = b.genuses.flatMap((t) => {
      const n = deps.genusName(t);
      return n ? [n] : [];
    });
    return {
      systemName: b.system,
      bodyName: b.body,
      region: codex.find((c) => c.region)?.region ?? null,
      distanceFromYouLy: dist(b.pos, at),
      distanceFromSolLy: b.pos ? Math.round(Math.hypot(b.pos.x, b.pos.y, b.pos.z) * 10) / 10 : null,
      inBubble,
      planetClass: s.planetClass ?? null,
      landable: s.landable ?? null,
      gravityG: s.surfaceGravity != null ? s.surfaceGravity / G : null,
      surfaceTempK: s.surfaceTemperature ?? null,
      surfacePressureAtm: s.surfacePressure != null ? s.surfacePressure / ATM : null,
      volcanism: s.volcanism ?? (b.scan ? "" : null),
      terraformState: s.terraformState ?? (b.scan ? "" : null),
      distanceLs: s.distanceFromArrivalLs ?? null,
      radiusKm: s.radius != null ? s.radius / 1000 : null,
      massEM: s.massEM ?? null,
      ringed: b.scan ? (s.rings?.length ?? 0) > 0 : null,
      atmosphere: s.atmosphere ?? (b.scan ? "" : null),
      heliumPct: s.heliumPct ?? null,
      bioSignals: b.bio,
      geoSignals: b.geo,
      dssMapped: b.genuses.length > 0,
      genera,
      species,
      speciesCount: species.length,
      bioValue: species.length ? (unwalked ? base * 5 : base) : null,
      bioValueTop: species.length ? Math.max(...prices) : null,
      firstFootfallFree: b.footfall == null ? null : b.footfall === false,
      greenGasGiant: ggg ? ggg.level === "confirmed" || ggg.level === "catalogued" : b.scan ? false : null,
      greenGasGiantLikely: ggg ? ggg.level === "likely" : b.scan ? false : null,
      heliumGasGiant: s.planetClass ? s.planetClass.toLowerCase() === "helium gas giant" : null,
      codexEntries: codex.map((c) => c.name),
      codexNewInRegion: codex.some((c) => c.newInRegion),
      starType: s.starType ?? null,
      hostStarClass: (s.parentStar != null ? sys?.stars.get(s.parentStar) : undefined) ?? sys?.stars.get(0) ?? null,
      mainStarClass: sys?.stars.get(0) ?? null,
      starClasses,
      wasDiscovered: b.discovered,
      wasMapped: b.mapped,
      software: b.software ? [b.software] : [],
    };
  }

  /** "Helium gas giant · 3 species, 41.2 M cr", for the feed. */
  function what(v: EddnFieldValues): string {
    const parts: string[] = [];
    if (v.starType) parts.push(`${String(v.starType)} star`);
    else if (v.planetClass) parts.push(String(v.planetClass));
    if (v.greenGasGiant) parts.push("green gas giant");
    if (typeof v.bioSignals === "number" && v.bioSignals > 0) parts.push(`${v.bioSignals} bio`);
    if (typeof v.speciesCount === "number" && v.speciesCount > 0)
      parts.push(`${v.speciesCount} species${typeof v.bioValue === "number" ? `, ${(v.bioValue / 1e6).toFixed(1)} M cr` : ""}`);
    if (v.codexNewInRegion) parts.push("codex entry new in region");
    return parts.join(" · ") || "body";
  }

  const pushRecent = (e: EddnCollectRecentDTO) => {
    recent.unshift(e);
    if (recent.length > RECENT_MAX) recent.length = RECENT_MAX;
  };

  const ruleNames = (ids: readonly string[]) => ids.map((id) => rules.find((r) => r.id === id)?.name ?? id);

  const rowOf = (k: KeptBody): EddnBodyRowDTO => {
    const v = values(k.body, k.codex);
    // From where the commander is now; from where they were when it was heard while either place is unknown.
    v.distanceFromYouLy = v.distanceFromYouLy ?? k.distanceLy ?? null;
    v.software = k.software;
    return { key: k.body.key, system: k.body.system, body: k.body.body, pos: k.body.pos, values: v, rules: ruleNames(k.rules), keptAt: k.keptAt, lastAt: k.body.lastAt };
  };

  /* ---- the pipeline ---- */

  function consider(b: WatchBody, codex: BodyCodexHit[], trigger: string): void {
    const have = kept.get(b.key);
    if (have) {
      have.body = b;
      have.codex = codex.length ? mergeCodex(have.codex, codex) : have.codex;
      have.updates++;
      if (b.software && !have.software.includes(b.software)) have.software = [...have.software, b.software].slice(-6);
      const v = values(have.body, have.codex);
      const d = eddnDecide(rules, v);
      for (const id of d.kept) if (!have.rules.includes(id)) have.rules.push(id);
      pushRecent({ at: new Date(now()).toISOString(), kind: "updated", key: b.key, system: b.system, body: b.body, what: `${trigger}: ${what(v)}`, rules: ruleNames(have.rules), distanceLy: have.distanceLy, pos: b.pos });
      changed();
      return;
    }
    if (removed.has(b.key)) return;
    pending.set(b.key, { body: b, codex });
    if (pending.size > 60_000) pending.delete(pending.keys().next().value!);
    const here = deps.here();
    const v = values(b, codex, here);
    const d = eddnDecide(rules, v);
    if (d.dropped.length) {
      droppedByRule++;
      for (const id of d.dropped) bump(id);
      return;
    }
    if (!d.keep) return;
    const k: KeptBody = {
      body: b,
      codex,
      rules: d.kept,
      keptAt: new Date(now()).toISOString(),
      updates: 1,
      distanceLy: dist(b.pos, here),
      software: b.software ? [b.software] : [],
    };
    kept.set(b.key, k);
    pending.delete(b.key);
    while (kept.size > KEPT_MAX) kept.delete(kept.keys().next().value!);
    for (const id of d.kept) bump(id);
    pushRecent({ at: k.keptAt, kind: "kept", key: b.key, system: b.system, body: b.body, what: what(v), rules: ruleNames(d.kept), distanceLy: k.distanceLy, pos: b.pos });
    for (const id of d.kept) {
      const r = rules.find((x) => x.id === id);
      if (r?.notify) deps.notify?.(r, k, what(v));
    }
    changed();
  }

  const bump = (id: string) => {
    const r = rules.find((x) => x.id === id);
    if (r) r.hits++;
  };

  function mergeCodex(a: readonly BodyCodexHit[], b: readonly BodyCodexHit[]): BodyCodexHit[] {
    const out = [...a];
    for (const c of b) if (!out.some((x) => x.token === c.token)) out.push(c);
    return out.slice(-50);
  }

  function noteStar(b: WatchBody): void {
    const t = b.scan?.starType;
    if (!t) return;
    let s = systems.get(b.systemId64);
    if (!s) {
      s = { stars: new Map() };
      systems.set(b.systemId64, s);
      if (systems.size > SYSTEMS_MAX) systems.delete(systems.keys().next().value!);
    }
    s.stars.set(b.bodyId, t);
  }

  /*
    A green gas giant's codex entry names the body the SHIP is at (its BodyID: the arrival star in 1,382 of the EDDN
    year's 1,770 green giant entries, the giant itself in 8), so on its own it never reached the giant and a rule
    "Green gas giant is true" missed every nudged GGG. The giant is the one of the entry's class scanned in that
    system within GREEN_JOIN_MS of the entry: one second apart or less in 1,600 of 1,602 entries (plan-1.4.5
    §4n). Either may arrive first; an entry waits GREEN_WAIT_MS for its scan. Two such giants as close: left unjoined.
    The choice is made GREEN_SETTLE_MS after the entry arrives (settleGreen), not at the first fitting scan.
    Replayed over the year (docs/perf/1.4.5/green_join_replay.ts): all 59 green systems joined, against 0 by BodyID;
    one sibling of the right class also got an entry, on a visit where only it was scanned in that second.
  */
  const GREEN_JOIN_MS = 1000;
  const GREEN_WAIT_MS = 10 * 60_000;
  const greenWaiting = new Map<string, { hit: BodyCodexHit; codexId: string; atMs: number; heard: number; dirty: boolean }[]>();
  const scanGap = (b: WatchBody, atMs: number): number | null => {
    let best: number | null = null;
    for (const s of b.scanAts ?? []) {
      const d = Math.abs(Date.parse(s) - atMs);
      if (Number.isFinite(d) && (best == null || d < best)) best = d;
    }
    return best != null && best <= GREEN_JOIN_MS ? best : null;
  };
  const greenGiantFor = (systemId64: string, codexId: string, atMs: number): { body: WatchBody; codex: BodyCodexHit[] } | null => {
    let best: { body: WatchBody; codex: BodyCodexHit[] } | null = null;
    let bestGap = Infinity;
    let tie = false;
    for (const src of [kept, pending] as const) {
      for (const x of src.values()) {
        if (x.body.systemId64 !== systemId64 || !greenCodexFits(codexId, x.body.scan?.planetClass)) continue;
        const gap = scanGap(x.body, atMs);
        if (gap == null) continue;
        if (gap < bestGap) {
          best = { body: x.body, codex: x.codex };
          bestGap = gap;
          tie = false;
        } else if (gap === bestGap && best && best.body.key !== x.body.key) tie = true;
      }
    }
    return tie ? null : best;
  };
  /*
    The decision waits GREEN_SETTLE_MS after the entry is heard (server clock), so the giant scanned in the very same
    second wins over a sibling a second off that happened to arrive first, and two giants as close are seen as a tie
    whatever order they came in (review 2026-12-05 night). It is taken again when a body of that system comes in, on
    any message after the wait, and on the minute tick; an entry with no giant after GREEN_WAIT_MS is dropped.
  */
  const GREEN_SETTLE_MS = 10_000;
  const settleGreen = (): void => {
    const t = now();
    for (const [sys, list] of [...greenWaiting]) {
      const left = list.filter((w) => {
        if (t - w.heard > GREEN_WAIT_MS) return false;
        if (t - w.heard < GREEN_SETTLE_MS || !w.dirty) return true;
        w.dirty = false;
        const g = greenGiantFor(sys, w.codexId, w.atMs);
        if (!g) return true;
        if (!g.codex.some((c) => c.token === w.hit.token)) consider(g.body, mergeCodex(g.codex, [w.hit]), "codex");
        return false;
      });
      if (left.length) greenWaiting.set(sys, left);
      else greenWaiting.delete(sys);
    }
  };
  /** A green giant entry: waits for its giant (see settleGreen). */
  const joinGreen = (e: CodexEvent, hit: BodyCodexHit): void => {
    const codexId = greenCodexId(e.token);
    const atMs = Date.parse(e.at);
    if (!codexId || !Number.isFinite(atMs)) return;
    const list = greenWaiting.get(e.systemId64) ?? [];
    if (list.some((w) => w.hit.token === hit.token && w.atMs === atMs)) return;
    list.push({ hit, codexId, atMs, heard: now(), dirty: true });
    greenWaiting.set(e.systemId64, list.slice(-8));
    while (greenWaiting.size > 500) greenWaiting.delete(greenWaiting.keys().next().value!);
  };

  const onBody = (b: WatchBody): void => {
    noteStar(b);
    // A star is a body too: kept when a rule asks for its type.
    const codex = kept.get(b.key)?.codex ?? pending.get(b.key)?.codex ?? [];
    consider(structuredCloneBody(b), codex, "news");
    const waiting = greenWaiting.get(b.systemId64);
    if (waiting) {
      for (const w of waiting) w.dirty = true;
      settleGreen();
    }
  };

  const onCodex = (e: CodexEvent): void => {
    const english = deps.codexName(e.token);
    const biology = /biology/i.test(e.category ?? "") || deps.speciesName(e.token) != null;
    // EDSM's table lacks a few entries (Guardian ruins, Thargoid sites): the token made readable, capitalised.
    const name = english ?? (biology ? deps.speciesName(e.token) : null) ?? e.name.charAt(0).toUpperCase() + e.name.slice(1);
    const region = e.region ? (deps.regionName(e.region) ?? e.region) : null;
    const firstKey = `${e.token}|${region ?? ""}`;
    const heardFirst = !!region && !codexFirsts.has(firstKey);
    if (region) codexFirsts.add(firstKey);
    // Only a plant can be new in its region: EDSM's and EDAstro's codex data say where each one has been found. Star
    // and planet types have no such reference, and "the ledger never heard it" only means the watch was not listening
    // (owner 2026-12-04: an F star in Colonia came up new).
    let newInRegion = false;
    if (heardFirst && region && biology) {
      const sp = deps.speciesName(e.token);
      const colour = english && / - /.test(english) ? english.split(" - ").pop()!.trim() : null;
      newInRegion = !!sp && deps.plantNewInRegion(region, sp, colour);
    }
    const rowKey = `${e.token}|${e.systemId64}|${e.body ?? ""}`;
    const row = codexRows.get(rowKey);
    if (row) {
      row.count++;
      if (e.at > row.lastAt) row.lastAt = e.at;
      if (e.at < row.firstAt) row.firstAt = e.at;
    } else {
      codexRows.set(rowKey, {
        token: e.token,
        name,
        category: e.category,
        region,
        systemId64: e.systemId64,
        system: e.system,
        body: e.body,
        firstAt: e.at,
        lastAt: e.at,
        count: 1,
        newInRegion,
      });
      while (codexRows.size > CODEX_ROWS_MAX) codexRows.delete(codexRows.keys().next().value!);
    }
    changed();
    const hit: BodyCodexHit = { token: e.token, name, biology, region, newInRegion, at: e.at };
    if (greenCodexId(e.token)) joinGreen(e, hit);
    if (e.bodyId == null) return;
    const key = `${e.systemId64}:${e.bodyId}`;
    const have = kept.get(key);
    if (have) {
      consider(have.body, [hit], "codex");
      return;
    }
    const p = pending.get(key);
    const body: WatchBody = p?.body ?? {
      key,
      systemId64: e.systemId64,
      bodyId: e.bodyId,
      system: e.system,
      body: e.body,
      pos: e.pos,
      scan: null,
      discovered: null,
      mapped: null,
      footfall: null,
      bio: null,
      geo: null,
      genuses: [],
      species: [],
      firstAt: e.at,
      lastAt: e.at,
      software: e.software,
      heardAt: now(),
    };
    consider(body, mergeCodex(p?.codex ?? [], [hit]), "codex");
  };

  const onEnvelope = (env: EddnEnvelope): void => {
    if (greenWaiting.size) settleGreen();
    const schema = String(env.$schemaRef ?? "").replace(/^https?:\/\/eddn\.edcd\.io\/schemas\//, "");
    const m = env.message as Record<string, unknown> | undefined;
    tally(byEvent, `${schema} ${String(m?.event ?? "-")}`);
    const sw = (env as { header?: { softwareName?: unknown } }).header?.softwareName;
    if (typeof sw === "string") tally(bySoftware, sw);
    scorer.ingest(env);
  };

  const today = () => new Date(now()).toISOString().slice(0, 10);

  return {
    onBody,
    onCodex,
    onEnvelope,
    status: () => ({
      pending: pending.size,
      kept: kept.size,
      keptToday: [...kept.values()].filter((k) => k.keptAt.startsWith(today())).length,
      droppedByRule,
      recent: recent.slice(),
      byEvent: { ...byEvent },
      bySoftware: { ...bySoftware },
      rules: rules.map(({ id, name, enabled, action, hits, notify }) => ({ id, name, enabled, action, hits, notify })),
      codexRows: codexRows.size,
    }),
    rules: () => rules.map((r) => ({ ...r, conditions: r.conditions.map((c) => ({ ...c })) })),
    putRule(input) {
      const id = (input as { id?: unknown } | null)?.id;
      const existing = typeof id === "string" ? rules.find((r) => r.id === id) : undefined;
      if (!existing && rules.length >= EDDN_RULES_MAX) return { error: `At most ${EDDN_RULES_MAX} rules.` };
      const v = validateEddnRule(input, existing);
      if (!("rule" in v)) return v;
      rules = existing ? rules.map((r) => (r.id === existing.id ? v.rule : r)) : [...rules, v.rule];
      // The bodies waiting are asked again: a new rule keeps what is already heard (the collector's "re-run").
      for (const p of [...pending.values()]) consider(p.body, p.codex, "rules changed");
      dirty = true;
      save();
      return v;
    },
    deleteRule(id) {
      const before = rules.length;
      rules = rules.filter((r) => r.id !== id);
      if (rules.length === before) return false;
      dirty = true;
      save();
      return true;
    },
    moveRule(id, by) {
      const i = rules.findIndex((r) => r.id === id);
      const j = i + by;
      if (i < 0 || j < 0 || j >= rules.length) return false;
      const next = rules.slice();
      [next[i], next[j]] = [next[j]!, next[i]!];
      rules = next;
      dirty = true;
      save();
      return true;
    },
    testRule(input) {
      const v = validateEddnRule(input);
      if (!("rule" in v)) return v;
      const one = [{ ...v.rule, enabled: true }];
      const hit = (b: WatchBody, c: BodyCodexHit[]) => {
        const d = eddnDecide(one, values(b, c));
        return v.rule.action === "drop" ? d.dropped.length > 0 : d.keep;
      };
      let p = 0;
      let k = 0;
      const sample: EddnBodyRowDTO[] = [];
      for (const x of pending.values())
        if (hit(x.body, x.codex)) {
          p++;
          if (sample.length < 20)
            sample.push({ key: x.body.key, system: x.body.system, body: x.body.body, values: values(x.body, x.codex), rules: [], keptAt: "", lastAt: x.body.lastAt });
        }
      for (const x of kept.values())
        if (hit(x.body, x.codex)) {
          k++;
          if (sample.length < 20) sample.push(rowOf(x));
        }
      return { pending: p, kept: k, sample };
    },
    bodies(q) {
      const text = (q.text ?? "").trim().toLowerCase();
      let list = [...kept.values()];
      if (q.rule) list = list.filter((k) => k.rules.includes(q.rule!));
      if (text) list = list.filter((k) => `${k.body.system ?? ""} ${k.body.body ?? ""}`.toLowerCase().includes(text));
      let rows = list.map(rowOf);
      const sort = q.sort ?? "keptAt";
      const field = EDDN_FIELDS.find((f) => f.key === sort);
      const key = (r: EddnBodyRowDTO): SortValue =>
        field
          ? (r.values[field.key] ?? null)
          : sort === "lastAt"
            ? r.lastAt
            : sort === "body"
              ? (r.body ?? r.system)
              : sort === "what"
                ? what(r.values)
                : sort === "rules"
                  ? r.rules.join(", ")
                  : r.keptAt;
      // Default: times newest first, distances nearest first, other numbers biggest first, names A to Z.
      const dir =
        q.dir ??
        (sort === "keptAt" || sort === "lastAt" ? -1 : field?.type === "number" || field?.type === "boolean" ? (NEAREST_FIRST.has(sort) ? 1 : -1) : 1);
      rows.sort((a, b) => compareSort(key(a), key(b), dir));
      const size = Math.min(PAGE_MAX, Math.max(1, q.size ?? 100));
      const page = Math.max(0, q.page ?? 0);
      const total = rows.length;
      rows = rows.slice(page * size, page * size + size);
      return { total, all: kept.size, rows };
    },
    body(key) {
      const k = kept.get(key);
      if (!k) return null;
      return { ...rowOf(k), codex: k.codex, scan: k.body.scan };
    },
    deleteBody(key) {
      const ok = kept.delete(key);
      if (ok) {
        forget(key);
        // Saved at once, as rule edits are (review 2026-12-11 B7: a crash inside the minute brought it back).
        dirty = true;
        save();
      }
      return ok;
    },
    clearBodies() {
      const n = kept.size;
      for (const key of kept.keys()) forget(key);
      kept.clear();
      if (n) {
        dirty = true;
        save();
      }
      return n;
    },
    clearCodex() {
      const n = codexRows.size;
      codexRows.clear();
      if (n) {
        dirty = true;
        save();
      }
      return n;
    },
    codex(q) {
      const text = (q.text ?? "").trim().toLowerCase();
      let rows = [...codexRows.values()];
      if (q.newOnly) rows = rows.filter((r) => r.newInRegion);
      if (text) rows = rows.filter((r) => `${r.name} ${r.region ?? ""} ${r.system ?? ""}`.toLowerCase().includes(text));
      const sort = q.sort ?? "firstAt";
      const key = (r: CodexRow): SortValue =>
        sort === "lastAt"
          ? r.lastAt
          : sort === "name"
            ? r.name
            : sort === "region"
              ? r.region
              : sort === "place"
                ? (r.body ?? r.system)
                : sort === "count"
                  ? r.count
                  : sort === "newInRegion"
                    ? r.newInRegion
                    : r.firstAt;
      const dir = q.dir ?? (sort === "name" || sort === "region" || sort === "place" ? 1 : -1);
      rows.sort((a, b) => compareSort(key(a), key(b), dir));
      const size = Math.min(PAGE_MAX, Math.max(1, q.size ?? 100));
      const page = Math.max(0, q.page ?? 0);
      return {
        total: rows.length,
        all: codexRows.size,
        rows: rows.slice(page * size, page * size + size).map((r) => ({
          token: r.token,
          name: r.name,
          category: r.category,
          region: r.region,
          system: r.system,
          body: r.body,
          firstAt: r.firstAt,
          lastAt: r.lastAt,
          count: r.count,
          newInRegion: r.newInRegion,
        })),
      };
    },
    scoreboard: (days) => scorer.table(days),
    flush() {
      save();
    },
    tick() {
      settleGreen();
      scorer.sweep();
      for (const [key, p] of pending) if (now() - p.body.heardAt > 6 * 60 * 60_000) pending.delete(key);
      if (dirty && now() - lastSave > SAVE_EVERY_MS) save();
    },
  };
}

/** The watch's window mutates its bodies in place: a kept body takes its own copy. */
function structuredCloneBody(b: WatchBody): WatchBody {
  return {
    ...b,
    pos: b.pos ? { ...b.pos } : null,
    scan: b.scan ? { ...b.scan } : null,
    genuses: b.genuses.slice(),
    species: b.species.slice(),
    ...(b.scanAts ? { scanAts: b.scanAts.slice() } : {}),
  };
}
