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
 * Points go to the app (`header.softwareName`); the fair figure is points per uploader. Pairing (honk ↔ arrival star,
 * DSS ↔ scan, samples ↔ log) keys on the gateway's anonymous uploader hash plus the app, in memory with a time limit.
 * Only rollups per day are kept (per app and category, per app and uploader).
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

export const SCORE_RULES_TEXT = [
  "Exploring within the Bubble gives no points. Outside it:",
  "Honk (FSSDiscoveryScan): 1 point, 10 for a system nobody had discovered.",
  "Detailed scan of a body or star: 1 point, 10 for one nobody had discovered.",
  "DSS (mapping): 10 points, 50 for a first map.",
  "Organic log: 50 points, 500 with the first-footfall bonus.",
  "Organic analyse (the third scan): another 50, or 500 with the first-footfall bonus.",
];

export const SCORE_CAVEATS = [
  "EDDN has no SAAScanComplete; SAASignalsFound (sent when a DSS finishes) stands in for it, so a body mapped without any signal counts for nobody.",
  "EDDN refuses ScanOrganic Analyse; the third scan of a species on a body is scored as the analyse.",
  "A honk carries no discovered flag: it is new when the same uploader's arrival-star scan says nobody had discovered it.",
  "The first-footfall bonus needs the body's scan to say nobody walked there (Odyssey senders only), outside the Bubble and any populated system.",
  "The Bubble is the list of systems Frontier populated (data/galaxy/developer-populated-systems.json).",
  "Points go to the uploading app; one commander running two apps counts under each.",
];

interface SysState {
  honk: { at: number } | null;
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

export interface ScoreUploader {
  day: string;
  app: string;
  uploader: string;
  events: number;
  points: number;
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

export class EddnScorer {
  private readonly sys = new Map<string, SysState>();
  private readonly bodies = new Map<string, BodyState>();
  private daily = new Map<string, ScoreDaily>();
  private uploaders = new Map<string, ScoreUploader>();

  constructor(
    private readonly bubble: ReadonlySet<string>,
    private readonly now: () => number = Date.now,
  ) {}

  /** What was scored, kept: per day, app and category, and per day, app and uploader. */
  rollups(): { daily: ScoreDaily[]; uploaders: ScoreUploader[] } {
    return { daily: [...this.daily.values()], uploaders: [...this.uploaders.values()] };
  }

  restore(r: { daily?: unknown; uploaders?: unknown } | null | undefined): void {
    for (const d of Array.isArray(r?.daily) ? (r!.daily as ScoreDaily[]) : [])
      if (d && typeof d.day === "string" && typeof d.app === "string") this.daily.set(`${d.day}|${d.app}|${d.category}`, { ...d });
    for (const u of Array.isArray(r?.uploaders) ? (r!.uploaders as ScoreUploader[]) : [])
      if (u && typeof u.day === "string" && typeof u.uploader === "string") this.uploaders.set(`${u.day}|${u.app}|${u.uploader}`, { ...u });
  }

  /** Drops days older than `keepDays`. */
  prune(keepDays: number): void {
    const cut = dayOf(this.now() - keepDays * 86_400_000);
    for (const [k, d] of this.daily) if (d.day < cut) this.daily.delete(k);
    for (const [k, u] of this.uploaders) if (u.day < cut) this.uploaders.delete(k);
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

  private sysState(c: Ctx): SysState {
    const k = `${c.uploader}|${c.app}|${c.systemId64}`;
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
    const k = `${c.uploader}|${c.app}|${c.systemId64}|${bodyId}`;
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
    st.honk = { at: this.now() };
  }

  private onScan(c: Ctx): void {
    const m = c.m;
    const bodyId = num(m.BodyID);
    const st = this.sysState(c);
    if (typeof m.StarType === "string" && (num(m.DistanceFromArrivalLS) === 0 || bodyId === 0)) {
      st.arrivalNew = !c.inBubble && bool(m.WasDiscovered) === false;
      if (st.honk) {
        st.honk = null;
        this.score(c, st.arrivalNew ? "honkNew" : "honk");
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
    const points = category === "bubble" ? 0 : SCORE_POINTS[category];
    const day = dayOf(this.now());
    const dk = `${day}|${c.app}|${category}`;
    const d = this.daily.get(dk) ?? { day, app: c.app, category, events: 0, points: 0 };
    d.events++;
    d.points += points;
    this.daily.set(dk, d);
    const uk = `${day}|${c.app}|${c.uploader}`;
    const u = this.uploaders.get(uk) ?? { day, app: c.app, uploader: c.uploader, events: 0, points: 0 };
    u.events++;
    u.points += points;
    this.uploaders.set(uk, u);
  }

  /** Honks past their window score as "discovered"; idle pairing state is forgotten. */
  sweep(): void {
    const t = this.now();
    for (const [k, st] of this.sys) {
      if (st.honk && t - st.honk.at > HONK_WINDOW_MS) {
        st.honk = null;
        const [uploader, app, systemId64] = k.split("|") as [string, string, string];
        this.score({ uploader, app, systemId64, m: {}, inBubble: this.bubble.has(systemId64) }, this.bubble.has(systemId64) ? "bubble" : "honk");
      }
      if (t - st.touched > STATE_TTL_MS && !st.honk) this.sys.delete(k);
    }
    for (const [k, b] of this.bodies) if (t - b.touched > STATE_TTL_MS) this.bodies.delete(k);
  }

  /** The table for the last `days` days (0: everything kept), sorted by points per uploader. */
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
    const people = new Map<string, Set<string>>();
    for (const u of this.uploaders.values()) {
      if (u.day < cut) continue;
      const s = people.get(u.app) ?? new Set<string>();
      s.add(u.uploader);
      people.set(u.app, s);
    }
    return [...apps.entries()]
      .map(([app, a]) => {
        const uploaders = people.get(app)?.size ?? 0;
        return {
          app,
          uploaders,
          events: a.events,
          points: a.points,
          perUploader: uploaders ? Math.round(a.points / uploaders) : 0,
          newShare: a.scored ? a.fresh / a.scored : 0,
          footfallShare: a.organic ? a.footfall / a.organic : 0,
          bubble: a.bubble,
        };
      })
      .sort((x, y) => y.perUploader - x.perUploader || y.points - x.points);
  }
}

interface Ctx {
  uploader: string;
  app: string;
  systemId64: string;
  m: Record<string, unknown>;
  inBubble: boolean;
}
