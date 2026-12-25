/**
 * The procgen checks (owner, 2026-12-01, plan-01122026-procgen-checks): "Every visited star goes through the
 * procgen to check if it predicted it properly and why it showed the result it did, then saves it to a file, we use
 * that file to make corrections to the procgen we have, similar to how we did it with exobio. Same goes to planets per
 * system".
 *
 * Each system he leaves is checked (server/boxelStars.ts `checkBoxelArrivalStars`: the prediction from everything
 * else known of its boxel, his scan of the star and its known class left out, against what the star is) and written
 * with the hover text that explains it and what he saw of its bodies. Once after the journal boot, every system in his
 * journals not in the file yet goes through the same, in slices with the event loop free between them. Nothing runs
 * while Options → Star predictions is "None".
 *
 * `edexo-star-checks.jsonl` beside the user settings, append-only; the last line for a system wins. Private, like the
 * other evidence files: it never ships.
 */
import { appendFileSync, existsSync, readFileSync } from "node:fs";
import { parseBoxel, boxelIndexOf } from "../shared/boxel.js";
import type { ArrivalStarScan } from "../shared/stellarClass.js";
import { predictedStarKeys, predictedStarLabel } from "../shared/predictedStarWords.js";
import { checkBoxelBodies, planetOddsOf, type BodyCheckOne, type BodyCheckSystem } from "../shared/planetOdds.js";
import {
  PROCGEN_CHECK_FORMAT,
  predictionAgeUnknown,
  type ProcgenBodiesSeen,
  type ProcgenCheckRecord,
  predictedKindOf,
  type ProcgenChecksStatusDTO,
  type ProcgenKindScore,
} from "../shared/procgenChecks.js";
import type { StarPredictionMode } from "../shared/starPredictions.js";
import type { ExplorationScanRecord } from "../shared/types.js";
import { boxelStarSet, checkBoxelArrivalStars, type ArrivalStarCheck } from "./boxelStars.js";
import { PREDICT_MAX_NUMBER, prefixInBubble } from "./boxelPositions.js";
import type { PredictedStarDTO } from "../shared/boxel.js";
import { visitedEntry } from "./boxel.js";
import { explorationRecordIsStellar } from "./explorationStellar.js";
import type { GameStateStore } from "./gameState.js";
import { arrivalStarScan } from "./snapshotSystemInfo.js";
import { isDeveloperPopulatedSystem } from "./developerPopulatedSystems.js";
import { APP_VERSION } from "./appVersion.js";
import { writeFileAtomic } from "./atomicWrite.js";

/** A visited system: its name and address. */
interface Visit {
  name: string;
  addr: number;
}

export interface ProcgenChecks {
  /** He left `addr` (a jump to another system): check it and write its line. */
  departed(addr: number): void;
  /** The mode changed or the journal boot may be done: start, resume or stop the pass over his journals. */
  kick(): void;
  status(): ProcgenChecksStatusDTO;
  /** Stops the pass (shutdown). */
  stop(): void;
}

/** The file is compacted when it has at least this many lines, more than twice its systems. */
const COMPACT_FROM = 2000;

/** One slice of the pass: at most this long on the event loop, then a pause this long (≈ a third of one core). */
const SLICE_MS = 15;
const PAUSE_MS = 30;

/** What he saw of a system's bodies (plan §2.5): his scan records and the store's signal counts. */
export function bodiesSeen(store: GameStateStore, addr: number): ProcgenBodiesSeen {
  const live = store.liveScansInSystem(addr);
  const liveIds = new Set(live.map((r) => r.bodyId));
  const recs: ExplorationScanRecord[] = [
    ...live,
    ...store.soldScansInSystem(addr).filter((r) => !liveIds.has(r.bodyId)),
  ].filter((r) => !r.isSynthetic && !r.isBarycentreJournal);
  const out: ProcgenBodiesSeen = {
    honk: store.systemBodyCount(addr),
    scanned: 0,
    stars: {},
    planets: {},
    landable: 0,
    terraformable: 0,
    ringed: 0,
    bioBodies: 0,
    bio: 0,
    geo: 0,
  };
  for (const r of recs) {
    if (explorationRecordIsStellar(r) && r.starType?.trim()) {
      const t = r.starType.trim();
      out.stars[t] = (out.stars[t] ?? 0) + 1;
    } else if (r.planetClass?.trim()) {
      const c = r.planetClass.trim();
      out.planets[c] = (out.planets[c] ?? 0) + 1;
      if (r.landable) out.landable++;
      if (r.terraformState && /terraform/i.test(r.terraformState) && !/^not/i.test(r.terraformState)) out.terraformable++;
    } else continue;
    out.scanned++;
    if ((r.ringCount ?? r.rings?.length ?? 0) > 0) out.ringed++;
  }
  for (const b of store.bodiesOfSystem(addr)) {
    if ((b.biologicalSignals ?? 0) > 0) {
      out.bioBodies++;
      out.bio += b.biologicalSignals!;
    }
    out.geo += b.geologicalSignals ?? 0;
  }
  return out;
}

/** The arrival star's scan as the record keeps it. */
export function realScan(store: GameStateStore, addr: number): ProcgenCheckRecord["real"]["scan"] {
  const stars = [...store.liveScansInSystem(addr), ...store.soldScansInSystem(addr)].filter(
    (r) => !r.isSynthetic && explorationRecordIsStellar(r) && !!r.starType?.trim(),
  );
  const main = stars.find((r) => r.bodyId === 0) ?? stars.find((r) => !((r.distanceFromArrivalLs ?? 0) > 0));
  if (!main) return null;
  return {
    starType: main.starType!.trim(),
    subclass: main.subclass ?? null,
    luminosity: main.luminosity ?? null,
    stellarMass: main.stellarMass ?? null,
    ageMy: main.ageMy ?? null,
    temperature: main.surfaceTemperature ?? null,
    radius: main.radius ?? null,
  };
}

/** Main stars as plotted routes and targets named them, by boxel prefix (the "known" of the Boxels screen). */
export type KnownStars = (prefix: string) => ReadonlyMap<number, string>;

/**
 * The lines for `visits` (any boxels, any order): one placement per boxel, each system judged from the rest. A name
 * that is not a procedural one gets a line too ("name"), so the file holds every visited system.
 */
export function checkVisits(
  store: GameStateStore,
  visits: readonly Visit[],
  opts: { knownOf: KnownStars; members: (prefix: string) => readonly Visit[]; source: ProcgenCheckRecord["source"]; now?: () => Date },
): ProcgenCheckRecord[] {
  const now = opts.now ?? (() => new Date());
  const byPrefix = new Map<string, Visit[]>();
  const lines: ProcgenCheckRecord[] = [];
  const base = (v: Visit): Omit<ProcgenCheckRecord, "boxel" | "n" | "massCode" | "predicted" | "shown" | "why" | "realAs" | "realFrom" | "verdict" | "evidence"> => ({
    v: PROCGEN_CHECK_FORMAT,
    at: now().toISOString(),
    app: APP_VERSION,
    system: v.name,
    id64: String(v.addr),
    visitedAt: store.systemVisitedAt.get(v.addr) ?? null,
    real: { jumpClass: store.systemStarClass.get(v.addr) ?? null, scan: realScan(store, v.addr) },
    bodies: bodiesSeen(store, v.addr),
    source: opts.source,
  });
  for (const v of visits) {
    const p = parseBoxel(v.name);
    // A system Frontier placed and populated (the Bubble, Colonia: owner 2026-12-01) is not the generator's, even
    // with a generated name: written with its real star and bodies, judged by nothing.
    const placed = isDeveloperPopulatedSystem(v.addr);
    if (!p || p.index == null || placed) {
      lines.push({
        ...base(v),
        boxel: p && p.index != null ? p.prefix.replace(/-$/, "") : null,
        n: p?.index ?? null,
        massCode: p && p.index != null ? p.massCode : null,
        predicted: null,
        shown: null,
        why: null,
        none: !p || p.index == null ? "name" : "placed",
        realAs: null,
        realFrom: null,
        verdict: "none",
        evidence: { scans: 0, known: 0 },
        bodyCheck: null,
      });
      continue;
    }
    const list = byPrefix.get(p.prefix) ?? [];
    list.push(v);
    byPrefix.set(p.prefix, list);
  }
  for (const [prefix, list] of byPrefix) {
    // His scans of the boxel's arrival stars: every system of it he visited, not only the ones checked now.
    const scans = new Map<number, ArrivalStarScan>();
    for (const m of opts.members(prefix)) {
      const n = boxelIndexOf(m.name, prefix);
      const s = n != null ? arrivalStarScan(store, m.addr) : null;
      if (s) scans.set(n!, s);
    }
    const ns: number[] = [];
    const addrOf = new Map<number, number>();
    for (const v of list) {
      const n = boxelIndexOf(v.name, prefix);
      if (n == null) continue;
      ns.push(n);
      addrOf.set(n, v.addr);
    }
    const checks = checkBoxelArrivalStars(prefix, ns, scans, opts.knownOf(prefix), (n) => {
      const a = addrOf.get(n);
      return a != null ? (store.systemStarClass.get(a) ?? null) : null;
    });
    const massCode = parseBoxel(`${prefix}0`)?.massCode ?? null;
    const bodyChecks = massCode ? boxelBodyChecks(store, massCode, prefix, opts.members(prefix)) : new Map<number, BodyCheckOne>();
    for (const v of list) {
      const n = boxelIndexOf(v.name, prefix);
      if (n == null) continue;
      const c: ArrivalStarCheck = checks.get(n) ?? {
        predicted: null,
        none: "rule",
        realAs: null,
        realFrom: null,
        verdict: "none",
        evidence: { scans: 0, known: 0 },
      };
      const words = c.predicted ? predictedStarLabel(c.predicted) : null;
      const odds = massCode ? planetOddsOf(massCode, BigInt(v.addr)) : null;
      lines.push({
        ...base(v),
        boxel: prefix.replace(/-$/, ""),
        n,
        massCode,
        predicted: c.predicted,
        shown: words?.text ?? null,
        why: words?.title ?? null,
        ...(c.none ? { none: c.none } : {}),
        realAs: c.realAs,
        realFrom: c.realFrom,
        verdict: c.verdict,
        ...(c.diceOff ? { diceOff: true as const } : {}),
        evidence: c.evidence,
        bodyOdds: odds
          ? {
              bodies: odds.bodies,
              gasGiantShare: odds.gasGiantShare,
              landable: odds.landable,
              valuableShare: odds.valuableShare,
              path: odds.path,
              richness: odds.richness,
            }
          : null,
        bodyCheck: bodyChecks.get(n) ?? null,
      });
    }
  }
  return lines;
}

/**
 * The body count check of a boxel's systems he scanned whole (plan-1.4.5 §1): the same as the Boxels line
 * (shared/planetOdds.ts checkBoxelBodies), from his journals only. A system counts when its honk is known and every
 * body of it is scanned; its main star is his scan of it, else the jump's class.
 */
function boxelBodyChecks(store: GameStateStore, code: string, prefix: string, members: readonly Visit[]): Map<number, BodyCheckOne> {
  const systems: BodyCheckSystem[] = [];
  for (const m of members) {
    const n = boxelIndexOf(m.name, prefix);
    if (n == null) continue;
    const seen = bodiesSeen(store, m.addr);
    if (seen.honk == null || seen.scanned < seen.honk) continue;
    const odds = planetOddsOf(code, BigInt(m.addr));
    if (!odds) continue;
    systems.push({
      n,
      odds,
      bodies: seen.honk,
      hasGasGiant: Object.keys(seen.planets).some((c) => /gas giant/i.test(c)),
      star: realScan(store, m.addr)?.starType ?? store.systemStarClass.get(m.addr) ?? null,
      judged: true,
    });
  }
  return new Map(checkBoxelBodies(code, systems).map((c) => [c.n, c]));
}

export function createProcgenChecks(opts: {
  store: () => GameStateStore | null;
  filePath: string;
  mode: () => StarPredictionMode;
  /** True once the journal boot has finished (the store holds every visited system). */
  booted: () => boolean;
  knownOf: KnownStars;
  /**
   * The boxels he flies (his saved boxels' prefixes, lower case). A system he leaves is checked only when it is in one
   * of them (owner 2026-12-04: "If I am not flying a boxel, you can dismiss it from the procgen predictions": a
   * neutron route's one stop in a boxel nobody scanned says nothing about the predictor). Absent: every system.
   */
  flownBoxels?: () => readonly string[];
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (t: unknown) => void;
  now?: () => Date;
}): ProcgenChecks {
  const setTimer = opts.setTimer ?? ((fn, ms) => setTimeout(fn, ms));
  const clearTimer = opts.clearTimer ?? ((t) => clearTimeout(t as ReturnType<typeof setTimeout>));
  /** id64 → the last verdict written for it. */
  let written: Map<string, ProcgenCheckRecord["verdict"]> | null = null;
  /** Systems whose last line is from before format 3 (no `bodyCheck`): the pass checks them again, once. */
  const stale = new Set<string>();
  /** Systems whose last prediction did not know the age (plan-1.4.5 §2: scored apart). */
  const unaged = new Set<string>();
  const noteAge = (id: string, unknown: boolean) => {
    if (unknown) unaged.add(id);
    else unaged.delete(id);
  };
  /** What each system's last line predicted, for the score by kind of star. */
  const kindOf = new Map<string, { kind: string; said: number }>();
  const noteLine = (id: string, line: string) => {
    noteAge(id, predictionAgeUnknown(line));
    const k = predictedKindOf(line);
    if (k) kindOf.set(id, k);
    else kindOf.delete(id);
  };
  let pass: ProcgenChecksStatusDTO["pass"] = null;
  let todo: string[] = [];
  let groups: Map<string, Visit[]> = new Map();
  let timer: unknown = null;
  let stopped = false;

  const load = (): Map<string, ProcgenCheckRecord["verdict"]> => {
    if (written) return written;
    const m = new Map<string, ProcgenCheckRecord["verdict"]>();
    if (existsSync(opts.filePath)) {
      try {
        const lines = readFileSync(opts.filePath, "utf8")
          .split("\n")
          .filter((l) => l.trim());
        const lastLine = new Map<string, string>();
        for (const line of lines) {
          // The two fields the line is counted by, without parsing the whole record.
          const id = /"id64":"(\d+)"/.exec(line)?.[1];
          const verdict = /"verdict":"(right|wrong|unknown|none)"/.exec(line)?.[1] as ProcgenCheckRecord["verdict"] | undefined;
          if (!id || !verdict) continue;
          m.set(id, verdict);
          lastLine.set(id, line);
          if (line.includes('"bodyCheck":')) stale.delete(id);
          else stale.add(id);
          noteLine(id, line);
        }
        // A system visited again and again (a carrier's home, a route flown back) adds a line each time: once the
        // repeats are half the file, it is written again with the last line of each system (the one that counts).
        if (lines.length >= COMPACT_FROM && lines.length > lastLine.size * 2)
          writeFileAtomic(opts.filePath, `${[...lastLine.values()].join("\n")}\n`, "utf8");
      } catch {
        /* an unreadable file: start counting afresh, the appends still land */
      }
    }
    written = m;
    return m;
  };

  const write = (lines: ProcgenCheckRecord[]): void => {
    if (!lines.length) return;
    const m = load();
    try {
      appendFileSync(opts.filePath, `${lines.map((l) => JSON.stringify(l)).join("\n")}\n`, "utf8");
      for (const l of lines) {
        m.set(l.id64, l.verdict);
        stale.delete(l.id64);
        noteLine(l.id64, JSON.stringify({ predicted: l.predicted }));
      }
    } catch {
      /* the disk said no: these systems are tried again next run */
    }
  };

  /** Not in the file yet, or its line is from before the body check. */
  const needsCheck = (id: string): boolean => !load().has(id) || stale.has(id);

  /** Every visited system by boxel prefix (one pass over the list; a boxel's scans come from its own members). */
  const membersOf = (store: GameStateStore): Map<string, Visit[]> => {
    const out = new Map<string, Visit[]>();
    for (const v of store.visitedSystems.entries()) {
      const { name, addr } = visitedEntry(v);
      if (addr == null || !name) continue;
      const p = parseBoxel(name);
      const key = p && p.index != null ? p.prefix : `\u0000${name}`;
      const list = out.get(key) ?? [];
      list.push({ name, addr });
      out.set(key, list);
    }
    return out;
  };

  const step = (): void => {
    timer = null;
    const store = opts.store();
    if (stopped || !pass || pass.state !== "running" || !store) return;
    if (opts.mode() === "off") {
      pass = { ...pass, state: "stopped" };
      return;
    }
    const started = Date.now();
    const lines: ProcgenCheckRecord[] = [];
    while (todo.length && Date.now() - started < SLICE_MS) {
      const key = todo.pop()!;
      const visits = (groups.get(key) ?? []).filter((v) => needsCheck(String(v.addr)));
      if (!visits.length) continue;
      lines.push(
        ...checkVisits(store, visits, {
          knownOf: opts.knownOf,
          members: (prefix) => groups.get(prefix) ?? [],
          source: "journals",
          now: opts.now,
        }),
      );
      pass = { ...pass, done: pass.done + visits.length };
    }
    write(lines);
    if (!todo.length) {
      pass = { ...pass, state: "done" };
      groups = new Map();
      return;
    }
    timer = setTimer(step, PAUSE_MS);
  };

  const startPass = (): void => {
    const store = opts.store();
    if (!store) return;
    load();
    groups = membersOf(store);
    todo = [];
    let total = 0;
    // The boxels he flies only, as for a departure: a system skipped then is not written later by this pass.
    const flown = opts.flownBoxels ? new Set(opts.flownBoxels()) : null;
    for (const [key, list] of groups) {
      if (flown && !flown.has(key.toLowerCase())) continue;
      const left = list.filter((v) => needsCheck(String(v.addr))).length;
      if (!left) continue;
      todo.push(key);
      total += left;
    }
    pass = { state: total ? "running" : "done", done: 0, total };
    if (total) timer = setTimer(step, PAUSE_MS);
  };

  let waiting: unknown = null;
  const kick = (): void => {
    if (stopped) return;
    if (opts.mode() === "off") {
      if (timer) clearTimer(timer);
      timer = null;
      if (pass?.state === "running") pass = { ...pass, state: "stopped" };
      return;
    }
    if (pass?.state === "done") return;
    if (pass?.state === "stopped" || (pass?.state === "running" && !timer)) {
      pass = { ...pass, state: "running" };
      timer = setTimer(step, PAUSE_MS);
      return;
    }
    if (pass) return;
    if (!opts.booted() || !opts.store()) {
      // Not booted yet: look again shortly (one timer at a time).
      if (!waiting) waiting = setTimer(() => {
        waiting = null;
        kick();
      }, 10_000);
      return;
    }
    startPass();
  };

  return {
    departed(addr) {
      const store = opts.store();
      if (stopped || !store || opts.mode() === "off") return;
      // One look-up by address, and one walk with a cheap prefix test before the boxel parse (every jump: review R9).
      const name = store.visitedSystems.get(addr);
      if (!name) return;
      const v = { name, addr };
      const p = parseBoxel(v.name);
      const prefix = p && p.index != null ? p.prefix : null;
      if (opts.flownBoxels && (!prefix || !opts.flownBoxels().includes(prefix.toLowerCase()))) return;
      const members: Visit[] = [];
      if (prefix) {
        const low = prefix.toLowerCase();
        for (const [a, n] of store.visitedSystems)
          if (n.length > low.length && n.slice(0, low.length).toLowerCase() === low && boxelIndexOf(n, prefix) != null) members.push({ name: n, addr: a });
      }
      write(
        checkVisits(store, [{ name: v.name, addr }], {
          knownOf: opts.knownOf,
          members: () => members,
          source: "live",
          now: opts.now,
        }),
      );
    },
    kick,
    status() {
      const m = load();
      let judged = 0;
      let right = 0;
      const ageUnknown = { judged: 0, right: 0 };
      const kinds = new Map<string, ProcgenKindScore>();
      for (const [id, v] of m) {
        if (v !== "right" && v !== "wrong") continue;
        judged++;
        if (v === "right") right++;
        const k = kindOf.get(id);
        if (k) {
          const s = kinds.get(k.kind) ?? { kind: k.kind, judged: 0, right: 0, said: 0 };
          s.said += (k.said - s.said) / ++s.judged;
          if (v === "right") s.right++;
          kinds.set(k.kind, s);
        }
        if (unaged.has(id)) {
          ageUnknown.judged++;
          if (v === "right") ageUnknown.right++;
        }
      }
      return { mode: opts.mode(), systems: m.size, judged, right, ageUnknown, kinds: [...kinds.values()].sort((a, b) => b.judged - a.judged), pass };
    },
    stop() {
      stopped = true;
      if (timer) clearTimer(timer);
      if (waiting) clearTimer(waiting);
      timer = waiting = null;
    },
  };
}

/**
 * Main stars as plotted routes and targets named them, by boxel prefix (the Boxels screen's `sightings`), indexed once
 * and again only when either list grows: the journal pass asks for thousands of boxels.
 */
export function knownStarsIndex(
  sightings: () => Iterable<{ name: string; starClass: string }>,
  sizeKey: () => number,
): KnownStars {
  let built: { size: number; map: Map<string, Map<number, string>> } | null = null;
  const empty: ReadonlyMap<number, string> = new Map();
  return (prefix) => {
    const size = sizeKey();
    if (!built || built.size !== size) {
      const map = new Map<string, Map<number, string>>();
      for (const s of sightings()) {
        const cls = s.starClass?.trim();
        const p = cls ? parseBoxel(s.name) : null;
        if (!p || p.index == null) continue;
        const m = map.get(p.prefix) ?? new Map<number, string>();
        m.set(p.index, cls!);
        map.set(p.prefix, m);
      }
      built = { size, map };
    }
    return built.map.get(prefix) ?? empty;
  };
}

/** One system's predicted arrival star by its name, from everything known of its boxel (the galaxy map, "All stars"). */
export interface NamedStarPrediction {
  predicted: PredictedStarDTO | null;
  shown: string | null;
  why: string | null;
  /** No prediction: not a procedural name, no rule for the mass code, past the reach, or a boxel in the Bubble. */
  none?: "name" | "rule" | "far" | "bubble";
  /** The star is known (his scan, the jump's class, a plotted route): nothing to predict. */
  known?: string;
}

export function predictNamedStar(store: GameStateStore | null, name: string, knownOf: KnownStars): NamedStarPrediction {
  const p = parseBoxel(name);
  if (!p || p.index == null) return { predicted: null, shown: null, why: null, none: "name" };
  const n = p.index;
  const limit = PREDICT_MAX_NUMBER;
  if (n > limit) return { predicted: null, shown: null, why: null, none: "far" };
  const scans = new Map<number, ArrivalStarScan>();
  let jumpClass: string | null = null;
  if (store) {
    for (const v of store.visitedSystems.entries()) {
      const { name: vn, addr } = visitedEntry(v);
      const m = addr != null ? boxelIndexOf(vn, p.prefix) : null;
      if (m == null) continue;
      const s = arrivalStarScan(store, addr!);
      if (s) scans.set(m, s);
      if (m === n) jumpClass = store.systemStarClass.get(addr!) ?? null;
    }
  }
  const known = knownOf(p.prefix);
  const own = scans.get(n)?.starType ?? jumpClass ?? known.get(n) ?? null;
  if (own) return { predicted: null, shown: null, why: null, known: own };
  const upTo = Math.min(limit, Math.max(n, ...[...scans.keys(), ...known.keys()].filter((k) => k <= limit)));
  const star = boxelStarSet(p.prefix, upTo, null, scans, known)?.stars.get(n) ?? null;
  if (!star) return { predicted: null, shown: null, why: null, none: prefixInBubble(p.prefix) ? "bubble" : "rule" };
  const words = predictedStarLabel(star);
  return { predicted: star, shown: words.text, why: words.title };
}

/**
 * Systems' predicted stars by name, from their addresses and the main stars known in their boxels, without his scans
 * (the Finder's systems are other commanders' finds): the Star type keys (5 % and up, as the Boxels filter takes them)
 * and words. A name is missing when it is not procedural, has no rule or is past the reach. One placement per boxel, up
 * to the highest number asked in it. `budgetMs`: stop after this long (the names in the order given, nearest first);
 * `asked` says how many boxels' names were done.
 */
export function predictStarKeysMany(
  names: readonly string[],
  knownOf: KnownStars,
  budgetMs = Infinity,
  now: () => number = () => performance.now(),
): Map<string, { keys: string[]; shown: string; why: string | null }> & { asked?: number } {
  const started = now();
  const out: Map<string, { keys: string[]; shown: string; why: string | null }> & { asked?: number } = new Map();
  let asked = 0;
  const byPrefix = new Map<string, { name: string; n: number }[]>();
  for (const name of names) {
    const p = parseBoxel(name);
    if (!p || p.index == null || p.index > PREDICT_MAX_NUMBER) continue;
    const l = byPrefix.get(p.prefix) ?? [];
    l.push({ name, n: p.index });
    byPrefix.set(p.prefix, l);
  }
  for (const [prefix, list] of byPrefix) {
    if (now() - started > budgetMs) break;
    asked += list.length;
    const known = knownOf(prefix);
    const upTo = Math.max(...list.map((x) => x.n));
    const stars = boxelStarSet(prefix, upTo, null, new Map(), known)?.stars;
    if (!stars) continue;
    for (const { name, n } of list) {
      const star = known.has(n) ? undefined : stars.get(n);
      if (!star) continue;
      const words = predictedStarLabel(star);
      out.set(name, { keys: predictedStarKeys(star), shown: words.text, why: words.title });
    }
  }
  out.asked = asked;
  return out;
}
