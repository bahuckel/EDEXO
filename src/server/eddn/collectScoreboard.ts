/**
 * The EDDN watch tab's Scoreboard (owner, 2026-12-04: "See how current EDDN watch project works with the point system
 * and everything"): every explorer on the relay scored by his point table, per uploading app, as his standalone
 * collector does (F:\Projects\eddn-bio-collector src/scoreboard.ts, 2026-09-27; the same rules, re-written here):
 *
 *   Exploring within the Bubble gives no points. Outside the Bubble:
 *     FSSDiscoveryScan          discovered  1   new 10
 *     Scan (Detailed)           discovered  1   new 10
 *     SAAScanComplete           discovered 10   new 50   (EDDN has none: SAASignalsFound stands in)
 *     ScanOrganic Log           50, or 500 with the first-footfall bonus
 *     ScanOrganic Analyse       +50, or +500 (EDDN refuses Analyse: the third scan of a species stands in)
 *
 * Points go to the app (`header.softwareName`).
 *
 * ### EDDN's sender id lasts 3 minutes (owner 2026-12-12: "issues with it when it comes to either the points or the
 * amount of users")
 *
 * The relay gives every sender a new anonymous `uploaderID` about every 3 minutes (the EDDN archive, 2026-12-08/09: of
 * 2,150 ids with 3+ messages none lasted past 179 s; 1 of 7,828 ids came back the next day). So:
 *
 * - **Commanders can't be counted.** An id is one commander active for up to 3 minutes; the scoreboard counted ids as
 *   commanders (his own EDEXO showed 108 "commanders" for a day of his play). Now ids are counted per app and day and
 *   shown as commander-hours (ids x 3 minutes), and apps are ranked by points per commander-hour.
 * - **Pairing by id lost the firsts.** A first map needs the body's earlier scan, the footfall bonus too, the third
 *   organic scan the first two: minutes apart, so usually under another id (his data, 2026-12-12: 3 % of maps first
 *   while 63 % of scans were; 24 % of organic logs reached a third scan, the archive says nearly all do). Pairing now
 *   keys on the app and the system / body, kept 6 hours: two commanders of one app on one body at once can mix.
 * - **One row per id per day** (232,000 after 9 days, 36 MB of the collector file, written every minute) became one
 *   count per app and day; the old rows are folded into it on load.
 */
import { existsSync, readFileSync } from "node:fs";
import { toId64String } from "../../feeder/bigIntJson.js";
import type { EddnScoreRowDTO } from "../../shared/eddnCollect.js";
import type { EddnEnvelope } from "./eddnMessage.js";

export const SCORE_POINTS = {
  honk: 1,
  honkNew: 10,
  scan: 1,
  scanNew: 10,
  dss: 10,
  dssNew: 50,
  organicLog: 50,
  organicLogFootfall: 500,
  organicAnalyse: 50,
  organicAnalyseFootfall: 500,
} as const;

export type ScoreCategory = keyof typeof SCORE_POINTS | "bubble";

/** How long EDDN keeps one anonymous sender id (see the header). */
export const ID_MINUTES = 3;

export const SCORE_RULES_TEXT = [
  "Exploring within the Bubble gives no points. Outside it:",
  "Honk (FSSDiscoveryScan): 1 point, 10 for a system nobody had discovered.",
  "Detailed scan of a body or star: 1 point, 10 for one nobody had discovered.",
  "DSS (mapping): 10 points, 50 for a first map.",
  "Organic log: 50 points, 500 with the first-footfall bonus.",
  "Organic analyse (the third scan): another 50, or 500 with the first-footfall bonus.",
  "Apps are ranked by points per commander-hour: one commander playing for an hour.",
];

export const SCORE_CAVEATS = [
  "EDDN gives every sender a new anonymous id about every 3 minutes, so commanders can't be counted: an id is one commander active for up to 3 minutes, and commander-hours are ids x 3 minutes (time spent sending, not time in the game).",
  "Scans, maps and organic samples are matched by app and system / body, not by commander: two commanders using the same app on the same body at the same time can be mixed up.",
  "EDDN has no SAAScanComplete; SAASignalsFound (sent when a DSS finishes) stands in for it, so a body mapped without any signal counts for nobody.",
  "EDDN refuses ScanOrganic Analyse; the third scan of a species on a body is scored as the analyse.",
  "A honk carries no discovered flag: it is new when the system's arrival-star scan (same app) says nobody had discovered it.",
  "The first-footfall bonus needs the body's scan to say nobody walked there (Odyssey senders only), outside the Bubble and any populated system.",
  "The Bubble is the list of systems Frontier populated (data/galaxy/developer-populated-systems.json).",
  "Points go to the uploading app; one commander running two apps counts under each.",
];

interface SysState {
  honk: { at: number; uploader: string } | null;
  arrivalNew: boolean | null;
  populated: boolean | null;
  touched: number;
}

interface BodyState {
  wasMapped: boolean | null;
  wasFootfalled: boolean | null;
  organics: Record<string, number>;
  touched: number;
}

export interface ScoreDaily {
  day: string;
  app: string;
  category: ScoreCategory;
  events: number;
  points: number;
}

/** Anonymous sender ids seen scoring, per day and app (one id = one commander for up to 3 minutes). */
export interface ScoreIds {
  day: string;
  app: string;
  ids: number;
}

/** "E:D Market Connector [Windows]" → "E:D Market Connector". */
export const appOf = (software: string): string => /^(.*?)\s*\[[^\]]+\]\s*$/.exec(software)?.[1]?.trim() || software;

/** The Bubble as SystemAddress digit strings (read with a regex, so addresses over 2^53 keep their digits). */
export function loadBubble(file: string | null): Set<string> {
  const out = new Set<string>();
  if (!file || !existsSync(file)) return out;
  try {
    const text = readFileSync(file, "utf8");
    const start = text.indexOf('"systems"');
    const part = start >= 0 ? text.slice(text.indexOf("[", start), text.lastIndexOf("]") + 1) : text;
    for (const m of part.matchAll(/\d+/g)) out.add(m[0]);
  } catch {
    /* no Bubble: everything scores */
  }
  return out;
}

const str = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v.trim() : null);
const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const bool = (v: unknown): boolean | null => (typeof v === "boolean" ? v : null);
const dayOf = (ms: number): string => new Date(ms).toISOString().slice(0, 10);

const HONK_WINDOW_MS = 10 * 60_000;
const STATE_TTL_MS = 6 * 60 * 60_000;
const STATE_MAX = 200_000;
/** An id is forgotten this long after it was last seen (it lasts 3 minutes). */
const ID_TTL_MS = 10 * 60_000;

export class EddnScorer {
  private readonly sys = new Map<string, SysState>();
  private readonly bodies = new Map<string, BodyState>();
  private daily = new Map<string, ScoreDaily>();
  private ids = new Map<string, ScoreIds>();
  /** `app|uploader` → last seen: each id counted once. */
  private readonly seen = new Map<string, number>();

  constructor(
    private readonly bubble: ReadonlySet<string>,
    private readonly now: () => number = Date.now,
  ) {}

  /** What was scored, kept: per day, app and category, and the ids per day and app. */
  rollups(): { daily: ScoreDaily[]; ids: ScoreIds[] } {
    return { daily: [...this.daily.values()], ids: [...this.ids.values()] };
  }

  /** Reads what `rollups` wrote; an older file's one row per uploader is counted into ids per day and app. */
  restore(r: { daily?: unknown; ids?: unknown; uploaders?: unknown } | null | undefined): void {
    for (const d of Array.isArray(r?.daily) ? (r!.daily as ScoreDaily[]) : [])
      if (d && typeof d.day === "string" && typeof d.app === "string") this.daily.set(`${d.day}|${d.app}|${d.category}`, { ...d });
    for (const i of Array.isArray(r?.ids) ? (r!.ids as ScoreIds[]) : [])
      if (i && typeof i.day === "string" && typeof i.app === "string" && typeof i.ids === "number") this.ids.set(`${i.day}|${i.app}`, { ...i });
    for (const u of Array.isArray(r?.uploaders) ? (r!.uploaders as Array<{ day?: unknown; app?: unknown }>) : []) {
      if (!u || typeof u.day !== "string" || typeof u.app !== "string") continue;
      const k = `${u.day}|${u.app}`;
      const row = this.ids.get(k) ?? { day: u.day, app: u.app, ids: 0 };
      row.ids++;
      this.ids.set(k, row);
    }
  }

  /** Drops days older than `keepDays`. */
  prune(keepDays: number): void {
    const cut = dayOf(this.now() - keepDays * 86_400_000);
    for (const [k, d] of this.daily) if (d.day < cut) this.daily.delete(k);
    for (const [k, i] of this.ids) if (i.day < cut) this.ids.delete(k);
  }

  ingest(env: EddnEnvelope): void {
    const m = env.message;
    if (!m || typeof m !== "object") return;
    const schema = String(env.$schemaRef ?? "");
    if (schema.endsWith("/test")) return;
    const header = (env as { header?: { uploaderID?: unknown; softwareName?: unknown } }).header;
    const uploader = str(header?.uploaderID);
    const software = str(header?.softwareName);
    const systemId64 = toId64String(m.SystemAddress);
    if (!uploader || !software || !systemId64) return;
    const c = { uploader, app: appOf(software), systemId64, m: m as Record<string, unknown>, inBubble: this.bubble.has(systemId64) };
    const event = String(m.event ?? "");
    if (schema.includes("/fssdiscoveryscan/")) this.onHonk(c);
    else if (schema.includes("/scanorganic/") || (schema.includes("/journal/") && event === "ScanOrganic")) this.onOrganic(c);
    else if (schema.includes("/journal/")) {
      if (event === "Scan") this.onScan(c);
      else if (event === "SAASignalsFound") this.onDss(c);
      else if (event === "FSDJump" || event === "Location" || event === "CarrierJump") {
        const pop = num(c.m.Population);
        if (pop != null) this.sysState(c).populated = pop > 0;
      }
    }
  }

  /** The system as this app's senders saw it (not per id: an id lasts 3 minutes). */
  private sysState(c: Ctx): SysState {
    const k = `${c.app}|${c.systemId64}`;
    let st = this.sys.get(k);
    if (!st) {
      st = { honk: null, arrivalNew: null, populated: null, touched: this.now() };
      this.sys.set(k, st);
      if (this.sys.size > STATE_MAX) this.sys.delete(this.sys.keys().next().value!);
    }
    st.touched = this.now();
    return st;
  }

  private bodyState(c: Ctx, bodyId: number): BodyState {
    const k = `${c.app}|${c.systemId64}|${bodyId}`;
    let st = this.bodies.get(k);
    if (!st) {
      st = { wasMapped: null, wasFootfalled: null, organics: {}, touched: this.now() };
      this.bodies.set(k, st);
      if (this.bodies.size > STATE_MAX) this.bodies.delete(this.bodies.keys().next().value!);
    }
    st.touched = this.now();
    return st;
  }

  private onHonk(c: Ctx): void {
    const st = this.sysState(c);
    if (c.inBubble) return this.score(c, "bubble");
    if (st.arrivalNew !== null) return this.score(c, st.arrivalNew ? "honkNew" : "honk");
    st.honk = { at: this.now(), uploader: c.uploader };
  }

  private onScan(c: Ctx): void {
    const m = c.m;
    const bodyId = num(m.BodyID);
    const st = this.sysState(c);
    if (typeof m.StarType === "string" && (num(m.DistanceFromArrivalLS) === 0 || bodyId === 0)) {
      st.arrivalNew = !c.inBubble && bool(m.WasDiscovered) === false;
      if (st.honk) {
        const honk = st.honk;
        st.honk = null;
        // The honk's own id: it was the honk that scored.
        this.score({ ...c, uploader: honk.uploader }, st.arrivalNew ? "honkNew" : "honk");
      }
    }
    if (bodyId != null) {
      const b = this.bodyState(c, bodyId);
      b.wasMapped = bool(m.WasMapped) ?? b.wasMapped;
      b.wasFootfalled = bool(m.WasFootfalled) ?? b.wasFootfalled;
    }
    if (m.ScanType === "Detailed") this.score(c, c.inBubble ? "bubble" : bool(m.WasDiscovered) === false ? "scanNew" : "scan");
  }

  private onDss(c: Ctx): void {
    const bodyId = num(c.m.BodyID);
    if (bodyId == null) return;
    if (c.inBubble) return this.score(c, "bubble");
    this.score(c, this.bodyState(c, bodyId).wasMapped === false ? "dssNew" : "dss");
  }

  private onOrganic(c: Ctx): void {
    const scanType = str(c.m.ScanType);
    if (scanType !== "Log" && scanType !== "Sample") return;
    const bodyId = num(c.m.BodyID ?? c.m.Body);
    if (bodyId == null) return;
    const species = str(c.m.Species) ?? "?";
    const b = this.bodyState(c, bodyId);
    const count = scanType === "Log" ? 1 : (b.organics[species] ?? 0) + 1;
    b.organics[species] = count;
    const st = this.sysState(c);
    const third = count >= 3;
    if (third) b.organics[species] = 0;
    if (c.inBubble) {
      if (scanType === "Log") this.score(c, "bubble");
      if (third) this.score(c, "bubble");
      return;
    }
    const bonus = b.wasFootfalled === false && st.populated !== true;
    if (scanType === "Log") this.score(c, bonus ? "organicLogFootfall" : "organicLog");
    if (third) this.score(c, bonus ? "organicAnalyseFootfall" : "organicAnalyse");
  }

  private score(c: Ctx, category: ScoreCategory): void {
    const t = this.now();
    const points = category === "bubble" ? 0 : SCORE_POINTS[category];
    const day = dayOf(t);
    const dk = `${day}|${c.app}|${category}`;
    const d = this.daily.get(dk) ?? { day, app: c.app, category, events: 0, points: 0 };
    d.events++;
    d.points += points;
    this.daily.set(dk, d);
    // Each id once: one commander, up to 3 minutes.
    const sk = `${c.app}|${c.uploader}`;
    if (!this.seen.has(sk)) {
      const ik = `${day}|${c.app}`;
      const row = this.ids.get(ik) ?? { day, app: c.app, ids: 0 };
      row.ids++;
      this.ids.set(ik, row);
      if (this.seen.size >= STATE_MAX) this.seen.delete(this.seen.keys().next().value!);
    }
    this.seen.set(sk, t);
  }

  /** Honks past their window score as "discovered"; idle pairing state and old ids are forgotten. */
  sweep(): void {
    const t = this.now();
    for (const [k, st] of this.sys) {
      if (st.honk && t - st.honk.at > HONK_WINDOW_MS) {
        const { uploader } = st.honk;
        st.honk = null;
        const cut = k.lastIndexOf("|");
        const app = k.slice(0, cut);
        const systemId64 = k.slice(cut + 1);
        const inBubble = this.bubble.has(systemId64);
        this.score({ uploader, app, systemId64, m: {}, inBubble }, inBubble ? "bubble" : "honk");
      }
      if (t - st.touched > STATE_TTL_MS && !st.honk) this.sys.delete(k);
    }
    for (const [k, b] of this.bodies) if (t - b.touched > STATE_TTL_MS) this.bodies.delete(k);
    for (const [k, at] of this.seen) if (t - at > ID_TTL_MS) this.seen.delete(k);
  }

  /** The table for the last `days` days (0: everything kept), sorted by points per commander-hour. */
  table(days: number): EddnScoreRowDTO[] {
    const cut = days > 0 ? dayOf(this.now() - (days - 1) * 86_400_000) : "";
    const apps = new Map<string, { events: number; points: number; fresh: number; footfall: number; bubble: number; scored: number; organic: number }>();
    for (const d of this.daily.values()) {
      if (d.day < cut) continue;
      const a = apps.get(d.app) ?? { events: 0, points: 0, fresh: 0, footfall: 0, bubble: 0, scored: 0, organic: 0 };
      a.events += d.events;
      a.points += d.points;
      if (d.category === "bubble") a.bubble += d.events;
      else a.scored += d.events;
      if (d.category === "honkNew" || d.category === "scanNew" || d.category === "dssNew") a.fresh += d.events;
      if (d.category.startsWith("organic")) a.organic += d.events;
      if (d.category === "organicLogFootfall" || d.category === "organicAnalyseFootfall") a.footfall += d.events;
      apps.set(d.app, a);
    }
    const ids = new Map<string, number>();
    for (const i of this.ids.values()) if (i.day >= cut) ids.set(i.app, (ids.get(i.app) ?? 0) + i.ids);
    return [...apps.entries()]
      .map(([app, a]) => {
        const hours = ((ids.get(app) ?? 0) * ID_MINUTES) / 60;
        return {
          app,
          commanderHours: Math.round(hours * 10) / 10,
          events: a.events,
          points: a.points,
          perHour: hours ? Math.round(a.points / hours) : 0,
          newShare: a.scored ? a.fresh / a.scored : 0,
          footfallShare: a.organic ? a.footfall / a.organic : 0,
          bubble: a.bubble,
        };
      })
      .sort((x, y) => y.perHour - x.perHour || y.points - x.points);
  }
}

interface Ctx {
  uploader: string;
  app: string;
  systemId64: string;
  m: Record<string, unknown>;
  inBubble: boolean;
}
