/**
 * What the app said about a body, at each moment it knew more.
 *
 * The outlier log (`exoOutlierLog.ts`) records the app being *wrong* — a species confirmed on a body
 * it was never offered on. That answers "did we miss it" and nothing else. It cannot answer the
 * question the owner actually asks when a suggestion looks wrong: **why was that plant on the list,
 * and should it have been higher or lower?** For that you need what the app believed *before* the
 * answer arrived, and the app throws that away the instant the next event narrows it.
 *
 * The game hands the answer over in three steps, and this records the list at each one:
 *
 *   1. **FSS** — a biological count, sometimes a genus hint. The widest guess the app ever makes.
 *   2. **DSS** — `SAASignalsFound` names the genera outright. Everything else should fall away, and
 *      what fell away is the interesting part: a genus dropped here was a guess that was wrong.
 *   3. **ScanOrganic** — the species itself, for a genus that had more than one candidate.
 *
 * A stage is written when the app's answer *changes*, not on every recompute, so the file is a
 * narrowing and not a log of the snapshot loop. The same list with other chances is the same stage: until the first
 * sample it is brought up to date in place, since the chances last seen are the ones to judge.
 *
 * ## Why it waits for the commander to leave
 *
 * The conditions at each plant — local temperature, local gravity — live in `edexo-surface-marks.json`
 * and only exist because the app was running when the scan landed. They are merged in on departure,
 * matched by body, so a finished record stands on its own: the guess, the narrowing, the truth, and
 * the ground the plant was actually standing on. Until then the record stays open and is rewritten in
 * place, because a commander who hops out to orbit and back has not finished with the body.
 *
 * Private, like every other observation file: it lives beside the user settings and never ships.
 *
 * ## How it is written (discuss item 21, owner 2026-10-23)
 *
 * The file was pretty-printed (46 % whitespace, 38 MB on the owner's PC) and rewritten whole, with fsync, after every
 * stage change. Now the file is compact JSON, and a change during a session is one line appended to
 * `edexo-predictions.json.changes.jsonl` (the whole record, the last line for a body wins). The lines are folded back
 * into the file — the "compaction" — when the log is first read, at shutdown, and every few hundred changes. A file
 * from an older build (pretty) is compacted the first time it is read.
 *
 * Format 2 (review 2026-11-07 §4.1): the matcher's reason texts were half the file (14 MB of 29 on the owner's PC) and
 * only 1,910 different strings over 103,681 uses. The file now keeps each text once in `details` and a reason points at
 * it with `d`; nothing is dropped. Loading shares one string per repeated text, name and id, which also shrinks the
 * resident Map. A format 1 file is rewritten as format 2 the first time it is read.
 */
import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync } from "node:fs";
import path from "node:path";
import { resolvePredictionAuditPath } from "./paths.js";
import { collectOwnOrganicLockSpeciesIds } from "./organicLocks.js";
import { predictedChance } from "./presenceFloors.js";
import type { BodyExoState, SpeciesDatabase, SpeciesMatch } from "../shared/types.js";
import type { SurfaceMark } from "./surfaceMarksFile.js";
import { writeFileAtomic } from "./atomicWrite.js";
import { APP_VERSION } from "./appVersion.js";

/** Which of the game's three narrowings produced this list. */
export type PredictionStageName = "fss" | "dss" | "organic";

/** One candidate as the commander would have read it. */
export interface PredictionOffer {
  speciesId: string;
  name: string;
  /** Carried so a verdict can be scored within the genus as well as across the whole list. */
  genus: string;
  /** 1-based position among the shown candidates, best first. Null for a demoted one. */
  rank: number | null;
  /** The app's own "chance here", when it had one. */
  percent: number | null;
  /** True when it was behind "show unlikely (N)" and the commander would not have seen it. */
  unlikely: boolean;
  /**
   * Why it was demoted, when it was: the matcher's own reasons, shortest useful form.
   *
   * The file recorded *what* was offered and at what rank and never why anything was hidden, which
   * makes the most common question about a wrong answer — "it was right there at 2.6 %, why could I
   * not see it?" — unanswerable after the fact. A commander hit exactly that:
   * Bacterium was demoted, Stratum shown alone, and rebuilding the body
   * offline afterwards did not reproduce the demotion, because the gates that run in the app depend
   * on context a reconstruction does not have. Written at the time, it is a lookup instead.
   *
   * `field` is the criterion, `soft` marks the ones that demote rather than exclude. Empty for a
   * candidate that was shown.
   */
  blockedBy: { field: string; detail: string; soft: boolean }[];
}

export interface PredictionStage {
  stage: PredictionStageName;
  at: string;
  biologicalSignals: number | null;
  /** Genera the game had named by this point, in its own words. */
  genusHints: string[];
  /** Everything on offer, shown first and in rank order. */
  offered: PredictionOffer[];
  /**
   * Species that were on the previous stage's list and are not on this one.
   *
   * The whole point of the file: after a DSS these are the guesses the game just disproved, and a
   * species that keeps appearing here across many bodies is one the matcher is too generous with.
   */
  dropped: string[];
  /**
   * Genera the game named here that the app offered nothing for.
   *
   * The app being wrong while saying nothing. A DSS naming a genus is proof it grows on this body,
   * so a genus in this list is a miss as real as a species confirmed on foot — and unlike that one
   * it costs nothing to notice, because the game volunteers it before the commander lands.
   */
  unofferedGenera: string[];
  /** The app version that made this list (since 1.2.15, plan 1.9), so a refit shows in Statistics. */
  appVersion?: string;
}

/** Where a confirmed species sat in the last list offered before it was confirmed. */
export interface PredictionOutcome {
  speciesId: string;
  name: string;
  rank: number | null;
  percent: number | null;
  /**
   * `top` — first on the list, the app got it right.
   * `shown` — offered and visible, but not first; the rank says how far down.
   * `unlikelyOnly` — offered only behind the demoted tier.
   * `absent` — never offered at all. Also recorded in the outlier log.
   */
  verdict: "top" | "shown" | "unlikelyOnly" | "absent";
  /**
   * Where it sat **among its own genus**, and what beat it there.
   *
   * The owner's case: three species of one genus on offer and the one that was actually growing is
   * not the one at the top of them. Across the whole list that reads as `shown` at rank four or
   * five, which says almost nothing — the genera above it were never in question once the DSS named
   * one. Within the genus it is the only question left, and the species that outranked it is the
   * specific thing to argue with.
   *
   * `genusRank` is 1 when the app had the right species at the top of its genus, even if other
   * genera outranked the whole group. Null when the species was never offered.
   */
  genusRank: number | null;
  /** How many of that genus were on the list at all, demoted ones included. */
  genusCandidates: number;
  /** The species of the same genus the app put above it, or null when there was none. */
  beatenBy: string | null;
}

/** The conditions a plant was actually standing in, carried over from the radar's own file. */
export interface PredictionConditions {
  atIso: string;
  label: string;
  temperatureK: number | null;
  gravityG: number | null;
}

export interface PredictionRecord {
  bodyKey: string;
  bodyName: string;
  starSystem: string;
  firstSeenAt: string;
  updatedAt: string;
  scan: {
    planetClass: string | null;
    atmosphereType: string | null;
    surfaceTemperatureK: number | null;
    surfaceGravity: number | null;
    surfacePressure: number | null;
    volcanism: string | null;
  };
  stages: PredictionStage[];
  /** Species confirmed by `ScanOrganic`, resolved to ids. */
  truth: string[];
  /** How each confirmed species was ranked on the last list before the first sample. */
  outcomes: PredictionOutcome[];
  /**
   * Why {@link outcomes} is empty despite {@link truth} being known, or null when there is no
   * anomaly to explain.
   *
   * Empty outcomes have two completely different meanings and nothing on the record distinguished
   * them: usually the commander simply has not sampled anything here yet, but sometimes the app
   * first met the body *after* the scan — a journal replay, or the app started mid-session — and
   * there is no pre-truth list to score against, because the only list we ever saw already had the
   * answer in it. The second case is unscoreable rather than broken, and saying so is the difference
   * between a reader shrugging and a reader filing a bug. One did.
   */
  unscored?: string | null;
  /** Merged from `edexo-surface-marks.json` when the commander leaves. Null until then. */
  conditions: PredictionConditions[] | null;
  /** True once the commander has left and the record has had its conditions merged. */
  final: boolean;
}

export interface PredictionAuditFile {
  formatVersion: 2;
  /** Each reason text once; a stored reason's `d` is its index here. */
  details: string[];
  records: PredictionRecord[];
}

/** A reason as stored: `d` in a format 2 file, `detail` in a format 1 file and in a changes line. */
type StoredReason = { field: string; d?: number; detail?: string; soft: boolean };

/** The file as written: each reason text once, the reasons pointing at it. */
function fileText(records: Iterable<PredictionRecord>): string {
  const details: string[] = [];
  const index = new Map<string, number>();
  const ref = (text: string) => {
    let i = index.get(text);
    if (i === undefined) {
      i = details.length;
      details.push(text);
      index.set(text, i);
    }
    return i;
  };
  const out: unknown[] = [];
  for (const r of records) {
    out.push({
      ...r,
      stages: r.stages.map((s) => ({
        ...s,
        offered: s.offered.map((o) =>
          o.blockedBy?.length
            ? { ...o, blockedBy: o.blockedBy.map((b): StoredReason => ({ field: b.field, d: ref(b.detail), soft: b.soft })) }
            : o,
        ),
      })),
    });
  }
  return `${JSON.stringify({ formatVersion: 2, details, records: out })}\n`;
}

/**
 * One string for each repeated text: JSON.parse makes a new one per use, ~100,000 copies of 1,910 reasons and of
 * the same few hundred names and ids. A format 2 reason gets its text back from `details`.
 */
function shareStrings(r: PredictionRecord, details: string[] | null, pool: Map<string, string>): void {
  const one = (v: string) => {
    const had = pool.get(v);
    if (had !== undefined) return had;
    pool.set(v, v);
    return v;
  };
  for (const s of r.stages ?? []) {
    for (const o of s.offered ?? []) {
      o.speciesId = one(o.speciesId);
      o.name = one(o.name);
      o.genus = one(o.genus);
      if (!o.blockedBy) continue;
      o.blockedBy = (o.blockedBy as StoredReason[]).map((b) => ({
        field: one(b.field),
        detail: one((typeof b.d === "number" ? details?.[b.d] : b.detail) ?? ""),
        soft: b.soft,
      }));
    }
  }
}

/**
 * How many bodies to keep.
 *
 * A guard against a file that grows for four years, not a policy. Oldest finished record goes first;
 * open records are never evicted, because the body the commander is standing on is the one they care
 * about.
 */
const MAX_RECORDS = 2000;

const SAVE_DEBOUNCE_MS = 1500;

let store: Map<string, PredictionRecord> | null = null;
let pending: ReturnType<typeof setTimeout> | null = null;
/** Records changed since the last append. */
const dirty = new Set<string>();
/** Lines in the changes file since the last compaction. */
let appended = 0;
/** Fold the changes into the file after this many lines. */
const COMPACT_AFTER = 300;

const changesPath = () => `${resolvePredictionAuditPath()}.changes.jsonl`;

/*
  Off until the app turns it on (owner, 2026-10-09). Probe scripts run the same snapshot code, and with
  the log on by default every one of them wrote its sample bodies into his live
  edexo-predictions.json: 528 MB and 8,600 records by 2026-10-06, his own 600-odd buried and the
  finished ones evicted to make room. Only startEdexo switches it on; a script or test that wants
  the log says so.
*/
let enabled = false;

/** The app's switch for the log; scripts and tests leave it off unless they mean to write one. */
export function enablePredictionAudit(on = true): void {
  enabled = on;
}

/** An open record untouched this long counts toward the cap like a finished one. */
const STALE_OPEN_MS = 7 * 24 * 3600 * 1000;

function load(): Map<string, PredictionRecord> {
  if (store) return store;
  const m = new Map<string, PredictionRecord>();
  const p = resolvePredictionAuditPath();
  let compactNeeded = false;
  const pool = new Map<string, string>();
  if (existsSync(p)) {
    try {
      const parsed = JSON.parse(readFileSync(p, "utf8")) as Partial<PredictionAuditFile> | { formatVersion?: 1; records?: PredictionRecord[] };
      // Written by an older build (pretty, or format 1): rewritten once, now.
      if (parsed.formatVersion !== 2) compactNeeded = true;
      const details = parsed.formatVersion === 2 && Array.isArray(parsed.details) ? parsed.details : null;
      for (const r of parsed.records ?? []) {
        if (!r?.bodyKey) continue;
        shareStrings(r, details, pool);
        m.set(r.bodyKey, r);
      }
    } catch {
      /*
        Unreadable: set it aside and start fresh, rather than lose the session over an audit log —
        but never overwrite it, which is how a 345 MB file of probe records took his history with it.
      */
      try {
        renameSync(p, `${p}.unreadable-${new Date().toISOString().replace(/[:.]/g, "-")}`);
      } catch {
        /* leave it where it is; the save below will then fail too, and the app carries on */
      }
    }
  }
  // Changes appended since the file was last written, in order: the last line for a body wins. A torn last line
  // (the app stopped mid-write) is skipped.
  try {
    const lines = readFileSync(changesPath(), "utf8").split("\n");
    for (const line of lines) {
      if (!line.trim()) continue;
      // Any line, torn or not, folds the file in and removes it: a changes file holding only a torn line was kept,
      // and the next append was glued onto it and lost (review 2026-10-24).
      compactNeeded = true;
      try {
        const r = JSON.parse(line) as PredictionRecord;
        if (!r?.bodyKey) continue;
        shareStrings(r, null, pool);
        m.set(r.bodyKey, r);
      } catch {
        /* a torn line */
      }
    }
  } catch {
    /* no changes file */
  }
  store = m;
  if (compactNeeded) {
    evict(m);
    compactNow();
  }
  return m;
}

/** The whole file, compact, then the changes file gone (a crash between the two only replays what is in the file). */
function compactNow(): void {
  const m = store;
  if (!m) return;
  const file = resolvePredictionAuditPath();
  try {
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileAtomic(file, fileText(m.values()), "utf8");
    rmSync(changesPath(), { force: true });
    dirty.clear();
    appended = 0;
  } catch {
    /* the app does not fail because its notebook could not be written */
  }
}

/** The changed records, one line each, at the end of the changes file; folded in when it has grown. */
function saveNow(): void {
  const m = store;
  if (!m || !dirty.size) return;
  const lines: string[] = [];
  for (const key of dirty) {
    const r = m.get(key);
    if (r) lines.push(JSON.stringify(r));
  }
  dirty.clear();
  if (!lines.length) return;
  try {
    mkdirSync(path.dirname(changesPath()), { recursive: true });
    appendFileSync(changesPath(), `${lines.join("\n")}\n`, "utf8");
    appended += lines.length;
  } catch {
    /* the app does not fail because its notebook could not be written */
  }
  if (appended >= COMPACT_AFTER) compactNow();
}

function saveSoon(key?: string): void {
  if (key) dirty.add(key);
  if (pending) return;
  pending = setTimeout(() => {
    pending = null;
    saveNow();
  }, SAVE_DEBOUNCE_MS);
  pending.unref?.();
}

/**
 * Write what is waiting now, at shutdown (code review 2026-10-10, A4): the debounce would drop it. The changes are
 * folded into the file, so a clean exit leaves one compact file and no changes log.
 */
export function flushPredictionAudit(): void {
  if (pending) {
    clearTimeout(pending);
    pending = null;
  }
  if (!store || (!dirty.size && !appended)) return;
  compactNow();
}

/** Test seam — the module holds the file in memory for the life of the process. */
export function resetPredictionAuditForTests(): void {
  if (pending) clearTimeout(pending);
  pending = null;
  store = null;
  dirty.clear();
  appended = 0;
}

/**
 * Which narrowing the body is at.
 *
 * Read off the body's own state rather than from an event, so this needs no new journal wiring and
 * cannot disagree with what the panel is showing: the panel reads the same fields.
 */
function stageOf(body: BodyExoState): PredictionStageName {
  if (body.organicGenusLocks.some((l) => !l.fromSibling)) return "organic";
  if (body.dssComplete || (body.genusHints?.length ?? 0) > 0) return "dss";
  return "fss";
}

function offersFrom(matches: SpeciesMatch[]): PredictionOffer[] {
  const shown = matches.filter((m) => !m.unlikely);
  const ranked = [...shown].sort((a, b) => (predictedChance(b) ?? -1) - (predictedChance(a) ?? -1));
  const out: PredictionOffer[] = ranked.map((m, i) => ({
    speciesId: m.entry.id,
    name: m.entry.displayName,
    genus: m.entry.genus ?? "",
    rank: i + 1,
    percent: predictedChance(m),
    unlikely: false,
    blockedBy: [],
  }));
  for (const m of matches) {
    if (!m.unlikely) continue;
    out.push({
      speciesId: m.entry.id,
      name: m.entry.displayName,
      genus: m.entry.genus ?? "",
      rank: null,
      percent: predictedChance(m),
      unlikely: true,
      blockedBy: reasonsOf(m),
    });
  }
  return out;
}

/**
 * The reasons a candidate was demoted, trimmed to what a later reader needs.
 *
 * Capped, because a species can fail several criteria at once and the first few are the ones that
 * decide it; the detail strings are the matcher's own wording, so they stay readable without the
 * matcher to hand.
 */
function reasonsOf(m: SpeciesMatch): { field: string; detail: string; soft: boolean }[] {
  return (m.unlikelyReasons ?? []).slice(0, 6).map((r) => ({
    field: r.field,
    detail: r.detail,
    soft: r.soft === true,
  }));
}

/** The same list twice over is not a narrowing, and writing it would bury the ones that are. */
function sameOffer(a: PredictionOffer[], b: PredictionOffer[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i]!.speciesId !== b[i]!.speciesId) return false;
    if (a[i]!.unlikely !== b[i]!.unlikely) return false;
    // A candidate demoted for a different reason is a different answer, even with the same names in
    // the same order — that change is the one this file exists to catch.
    // `?? []` because records written before this field existed are still on disk, and a file the
    // app wrote yesterday must not crash the app today.
    const ra = (a[i]!.blockedBy ?? []).map((r) => r.field).join("|");
    const rb = (b[i]!.blockedBy ?? []).map((r) => r.field).join("|");
    if (ra !== rb) return false;
  }
  return true;
}

/** The same list with something about it new: a chance, the signals, the genera the game named, the app's version. */
function isNewer(last: PredictionStage, offered: PredictionOffer[], hints: string[], signals: number | null): boolean {
  return (
    last.appVersion !== APP_VERSION ||
    last.biologicalSignals !== signals ||
    last.genusHints.join("|") !== hints.join("|") ||
    offered.some((o, i) => o.percent !== last.offered[i]!.percent)
  );
}

function scanOf(body: BodyExoState): PredictionRecord["scan"] {
  const s = body.scan;
  return {
    planetClass: s?.PlanetClass ?? null,
    atmosphereType: s?.Atmosphere ?? s?.AtmosphereType ?? null,
    surfaceTemperatureK: s?.SurfaceTemperature ?? null,
    surfaceGravity: s?.SurfaceGravity ?? null,
    surfacePressure: s?.SurfacePressure ?? null,
    volcanism: s?.Volcanism ?? null,
  };
}

/**
 * Record what the app is offering for this body right now.
 *
 * Called from the snapshot build, beside the outlier log, so it sees exactly the list the commander
 * sees. Never throws: an audit file is not worth a failed snapshot.
 */
export function recordPredictionForBody(input: {
  body: BodyExoState;
  matches: SpeciesMatch[];
  db: SpeciesDatabase;
  now?: string;
}): void {
  try {
    if (!enabled) return;
    const { body, matches, db } = input;
    // Nothing to explain about a body with no biology and no scan to judge it by.
    if (!body.scan?.PlanetClass?.trim()) return;
    if ((body.biologicalSignals ?? 0) <= 0 && body.organicGenusLocks.length === 0) return;

    const at = input.now ?? new Date().toISOString();
    const m = load();
    const stage = stageOf(body);
    const offered = offersFrom(matches);
    const hints = (body.genusHints ?? []).map((h) => h.Genus_Localised ?? h.Genus ?? "").filter(Boolean);

    let rec = m.get(body.key);
    if (!rec) {
      rec = {
        bodyKey: body.key,
        bodyName: body.bodyName,
        starSystem: body.starSystem,
        firstSeenAt: at,
        updatedAt: at,
        scan: scanOf(body),
        stages: [],
        truth: [],
        outcomes: [],
        conditions: null,
        final: false,
        unscored: null,
      };
      m.set(body.key, rec);
      // A new record can take the file over the cap as well as a closing one (open ones used to grow it without bound).
      evict(m);
    }

    const last = rec.stages[rec.stages.length - 1] ?? null;
    const changed = !last || last.stage !== stage || !sameOffer(last.offered, offered);
    const truth = collectOwnOrganicLockSpeciesIds(body.organicGenusLocks, db);
    const confirmed = truth.length !== rec.truth.length || truth.some((id) => !rec.truth.includes(id));
    const newer = !changed && stage !== "organic" && isNewer(last, offered, hints, body.biologicalSignals ?? null);
    if (!changed && !confirmed && !newer) return;

    const before = new Set((last?.offered ?? []).map((o) => o.speciesId));
    const now = new Set(offered.map((o) => o.speciesId));
    const dropped = [...before].filter((id) => !now.has(id));

    const offeredGenera = new Set(
      matches.map((m) => (m.entry.genus ?? "").trim().toLowerCase()).filter(Boolean),
    );
    const unofferedGenera = hints.filter((g) => !offeredGenera.has(g.trim().toLowerCase()));

    /*
      The verdict is taken against the list *before* the truth arrived, not after.

      By the time `ScanOrganic` has fired, the matcher has the answer and the list is trivially
      right — scoring it then would say the app is always correct. The stage that matters is the last
      one before the first sample on the body, for a species confirmed later as well.
    */
    const sampledAt = rec.stages.findIndex((s) => s.stage === "organic");
    const choice = sampledAt < 0 ? last : (rec.stages[sampledAt - 1] ?? null);
    if (stage === "organic" && choice) {
      const scored = new Set(rec.outcomes.map((o) => o.speciesId));
      const added = truth.filter((id) => !scored.has(id)).map((id): PredictionOutcome => {
        const o = choice.offered.find((x) => x.speciesId === id) ?? null;
        const verdict: PredictionOutcome["verdict"] = !o
          ? "absent"
          : o.unlikely
            ? "unlikelyOnly"
            : o.rank === 1
              ? "top"
              : "shown";
        /*
          The same verdict again, scored inside the genus.

          Offers arrive shown-first in rank order and demoted after, so position in this filtered
          list is the order the commander read them in. A demoted candidate has no rank across the
          whole list but still has a place among its own kind, which is the comparison that matters
          once the game has named the genus.
        */
        const sameGenus = o ? choice.offered.filter((x) => x.genus && x.genus === o.genus) : [];
        const at = o ? sameGenus.findIndex((x) => x.speciesId === id) : -1;
        return {
          speciesId: id,
          name: o?.name ?? id,
          rank: o?.rank ?? null,
          percent: o?.percent ?? null,
          verdict,
          genusRank: at >= 0 ? at + 1 : null,
          genusCandidates: sameGenus.length,
          beatenBy: at > 0 ? (sameGenus[at - 1]?.name ?? null) : null,
        };
      });
      if (added.length) rec.outcomes = [...rec.outcomes, ...added];
    }
    rec.truth = truth;
    /*
      Say why, when the verdict cannot be taken: without a list from before the answer there is nothing to score, and
      an empty `outcomes` would otherwise be indistinguishable from "nothing sampled here yet".
    */
    if (truth.length > 0 && rec.outcomes.length === 0) {
      rec.unscored = "first seen after the scan — journal replay or a late start, so there is no pre-truth list to score";
    } else if (rec.outcomes.length > 0) {
      rec.unscored = null;
    }

    const shown = { biologicalSignals: body.biologicalSignals ?? null, genusHints: hints, offered, unofferedGenera, appVersion: APP_VERSION };
    if (changed) rec.stages.push({ stage, at, ...shown, dropped });
    else if (newer) rec.stages[rec.stages.length - 1] = { ...last, ...shown };
    rec.scan = scanOf(body);
    rec.bodyName = body.bodyName;
    rec.updatedAt = at;
    saveSoon(rec.bodyKey);
  } catch {
    /* an audit log must never be the reason a snapshot fails */
  }
}

/**
 * Close the records for a system the commander has left, and give them their ground truth.
 *
 * The marks carry the only measurement of what it was actually like where the plant grew —
 * `Status.json` reports temperature and gravity on foot and keeps no history, so this is the one
 * chance to attach them. Matched by body key, which both files carry.
 */
export function finalisePredictionsForSystem(systemAddress: number, marks: SurfaceMark[]): number {
  if (!enabled) return 0;
  /*
    Nothing recorded this session: the file is not read just to close a system (audit 2026-10-22). Every jump
    calls this, and the first one used to parse the whole log (38 MB on the owner's PC, about 36 MB of heap)
    in sessions with no biology at all. A record exists only for a body with biology, and the snapshot that
    shows such a body records it, which loads the log first. The one left open: a system entered and left
    while the snapshot never computed it; it closes on the next visit, or ages out like any open record.
  */
  if (!store) return 0;
  try {
    const m = load();
    const prefix = `${systemAddress}:`;
    let closed = 0;
    for (const rec of m.values()) {
      if (rec.final || !rec.bodyKey.startsWith(prefix)) continue;
      const mine = marks.filter((k) => k.bodyKey === rec.bodyKey);
      rec.conditions = mine.map((k) => ({
        atIso: k.atIso,
        label: k.label,
        temperatureK: k.temperatureK ?? null,
        gravityG: k.gravityG ?? null,
      }));
      rec.final = true;
      dirty.add(rec.bodyKey);
      closed++;
    }
    if (closed > 0) {
      evict(m);
      saveSoon();
    }
    return closed;
  } catch {
    return 0;
  }
}

/**
 * Oldest finished record first; an open one is the body the commander may still be working on —
 * unless it has not been touched for a week, when it is as stale as a finished one (open records used
 * to be immune, so a flood of them grew the file without bound and evicted every finished record).
 */
function evict(m: Map<string, PredictionRecord>, now = Date.now()): void {
  if (m.size <= MAX_RECORDS) return;
  const stale = (r: PredictionRecord) => r.final || now - Date.parse(r.updatedAt) > STALE_OPEN_MS;
  const evictable = [...m.values()].filter(stale).sort((a, b) => a.updatedAt.localeCompare(b.updatedAt));
  for (const r of evictable) {
    if (m.size <= MAX_RECORDS) break;
    m.delete(r.bodyKey);
  }
}

/** Read access for tests and for anything that wants to report on the file. */
export function predictionRecords(): PredictionRecord[] {
  return [...load().values()];
}
