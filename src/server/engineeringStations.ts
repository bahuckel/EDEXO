/**
 * The Engineering tab's nearest material trader / technology broker of a kind (1.4.7, phase 3), and the engineers'
 * places. Reads data/engineering/stations.json (docs/perf/build_engineering_stations.py: the Spansh dump's stations
 * with a trader or a broker, each with its kind by the station's primary economy) once.
 *
 * The stations come live from EDEXO-API (what the last docking there said); the file, as old as the release, adds what
 * the service may not have while it calls its markets "thin", and answers alone when the service can't be asked.
 *
 * No message of the game's names the kind of a trader before one trades there: it follows from the station's economies
 * unless the commander traded or unlocked at that market: then it is the game's own word (engineeringState.traderKinds /
 * brokerKinds).
 */
import { readFile } from "node:fs/promises";
import path from "node:path";
import { TtlCache } from "../shared/colonize/ttlCache.js";
import type { EdexoApiClient } from "./edexoApiClient.js";
import { edexoApiNearest, lastSeen, type ApiStation } from "./liveStations.js";
import { askBothFor, edexoApiFirst } from "./lookupPolicy.js";
import { getProjectRoot } from "./paths.js";

export type StationWhat = "trader" | "broker";

export interface EngStationRow {
  name: string;
  system: string;
  marketId: number | null;
  type: string;
  pad: "S" | "M" | "L" | null;
  ls: number | null;
  kind: string | null;
  /** True when the commander's own trade or unlock there named the kind; false: from the station's economies. */
  kindConfirmed: boolean;
  distanceLy: number;
  /** When the station was last heard of: a day, or from EDEXO-API the time. */
  updated: string;
  /** As its last docking named it: "DamagedHuman", "UnderRepairs", "UnderAttack" … (services may be down), or null. */
  state: string | null;
  /** A new station: the restart that ends its deployment. */
  deployingUntil?: string | null;
}

interface StationsFile {
  format: number;
  source: { dumpDate: string | null };
  fields: string[];
  traders: unknown[][];
  brokers: unknown[][];
  engineerSystems: Record<string, [number, number, number, string]>;
}

interface Row {
  name: string;
  system: string;
  x: number;
  y: number;
  z: number;
  marketId: number | null;
  type: string;
  pad: "S" | "M" | "L" | null;
  ls: number | null;
  kind: string | null;
  /** The main economy ("High Tech"; from EDEXO-API "HighTech"). */
  economy: string;
  updated: string;
  state: string | null;
  deployingUntil?: string | null;
}

export interface EngStations {
  dumpDate: string | null;
  traders: Row[];
  brokers: Row[];
  engineerSystems: Record<string, { x: number; y: number; z: number; system: string }>;
}

let loaded: Promise<EngStations> | null = null;

function rows(file: StationsFile, list: unknown[][]): Row[] {
  const at = (n: string) => file.fields.indexOf(n);
  const [iName, iSys, iX, iY, iZ, iM, iT, iP, iL, iK, iE, iU] = ["name", "system", "x", "y", "z", "marketId", "type", "pad", "ls", "kind", "primary", "updated"].map(at);
  return list.map((r) => ({
    name: String(r[iName!] ?? ""),
    system: String(r[iSys!] ?? ""),
    x: Number(r[iX!]),
    y: Number(r[iY!]),
    z: Number(r[iZ!]),
    marketId: typeof r[iM!] === "number" ? (r[iM!] as number) : null,
    type: String(r[iT!] ?? ""),
    pad: (r[iP!] as Row["pad"]) ?? null,
    ls: typeof r[iL!] === "number" ? (r[iL!] as number) : null,
    kind: typeof r[iK!] === "string" ? (r[iK!] as string) : null,
    economy: String(r[iE!] ?? ""),
    updated: String(r[iU!] ?? ""),
    // The file's own is Spansh's, which stays on a station long after its repair.
    state: null,
  }));
}

export function loadEngStations(file = path.join(getProjectRoot(), "data", "engineering", "stations.json")): Promise<EngStations> {
  loaded ??= readFile(file, "utf8")
    .then((text) => {
      const f = JSON.parse(text) as StationsFile;
      const engineerSystems: EngStations["engineerSystems"] = {};
      for (const [k, v] of Object.entries(f.engineerSystems ?? {})) engineerSystems[k] = { x: v[0], y: v[1], z: v[2], system: v[3] };
      return { dumpDate: f.source?.dumpDate ?? null, traders: rows(f, f.traders ?? []), brokers: rows(f, f.brokers ?? []), engineerSystems };
    })
    .catch((e) => {
      loaded = null;
      throw e;
    });
  return loaded;
}

/** An economy to compare: the journal's "HighTech" and "Agri" are Spansh's "High Tech" and "Agriculture". */
const word = (e: string | null | undefined) => (e ?? "").toLowerCase().replace(/ /g, "").replace(/^agriculture$/, "agri");
const TRADER_KIND: Readonly<Record<string, string>> = { hightech: "encoded", military: "encoded", extraction: "raw", refinery: "raw", industrial: "manufactured" };

/**
 * The kind by the station's two biggest economies, the main one first (docs/perf/build_engineering_stations.py made the
 * file's the same way). Null: they don't say, or only a main one is known that leaves it open.
 */
export function kindOf(what: StationWhat, s: Pick<ApiStation, "economy" | "economies">): string | null {
  const shares = [...(s.economies ?? [])].filter((e) => e.proportion > 0).sort((a, b) => b.proportion - a.proportion);
  const main = word(s.economy ?? shares[0]?.name);
  const second = word(shares.find((e) => word(e.name) !== main)?.name);
  if (what === "trader") return TRADER_KIND[main] ?? TRADER_KIND[second] ?? null;
  if (main === "hightech") return "guardian";
  if (main === "industrial") return "human";
  if (second === "hightech") return "guardian";
  return second ? "human" : null;
}

/** The question itself while it runs: the shopping list asks for every kind of trader at once. */
const live = new TtlCache<string, Promise<Row[] | null>>({ max: 10, ttlMs: 10 * 60_000 });
export function clearLiveEngStations(): void {
  live.clear();
}

/**
 * The file's data with EDEXO-API's nearest traders (or brokers) in it; as it was when the service can't be asked. One
 * question for all kinds and pads: the nearest 200 hold every kind wherever the ship is.
 */
export async function withLiveStations(data: EngStations, what: StationWhat, from: NearestQuery["from"], api?: EdexoApiClient): Promise<EngStations> {
  // Switched off or not answering: its kept answers count no more either.
  if (!edexoApiFirst("markets")) return data;
  const list = what === "trader" ? "traders" : "brokers";
  const key = [what, ...[from.x, from.y, from.z].map(Math.round)].join(",");
  const ask = async (): Promise<Row[] | null> => {
    const found = await edexoApiNearest({ services: [what === "trader" ? "Material Trader" : "Technology Broker"], from, limit: 200, settlements: true }, api);
    if (!found?.length) return null;
    const filed = new Map(data[list].map((r) => [r.marketId, r]));
    // The file knows the second economy too, and which of two as big comes first: its kind holds while the main one is the same.
    const kindAt = (s: ApiStation) => {
      const was = filed.get(Number(s.marketId));
      return was?.kind && (!s.economy || word(was.economy) === word(s.economy)) ? was.kind : kindOf(what, s);
    };
    return found.map((s) => ({
      name: s.name,
      system: s.system,
      x: s.x,
      y: s.y,
      z: s.z,
      marketId: Number(s.marketId),
      type: s.type ?? "",
      pad: s.pad || null,
      ls: s.distLs,
      kind: kindAt(s),
      economy: s.economy ?? "",
      updated: lastSeen(s) ?? "",
      state: s.state ?? null,
      deployingUntil: s.deployingUntil ?? null,
    }));
  };
  let asked = live.get(key);
  if (!asked) live.set(key, (asked = ask()));
  const rows = await asked.catch(() => null);
  if (!rows) {
    if (live.get(key) === asked) live.delete(key);
    return data;
  }
  const heard = new Set(rows.map((r) => r.marketId));
  return { ...data, [list]: askBothFor("markets") ? [...rows, ...data[list].filter((r) => !heard.has(r.marketId))] : rows };
}

const PAD_RANK = { S: 1, M: 2, L: 3 } as const;

export interface NearestQuery {
  what: StationWhat;
  /** raw | manufactured | encoded (traders), human | guardian (brokers); null = any. */
  kind: string | null;
  from: { x: number; y: number; z: number };
  /** The smallest pad the ship needs. */
  pad?: "S" | "M" | "L" | null;
  limit?: number;
  /** The commander's own word on kinds, by MarketID. */
  known?: Record<string, string>;
}

export function nearestEngStations(data: EngStations, q: NearestQuery): EngStationRow[] {
  const list = q.what === "trader" ? data.traders : data.brokers;
  const need = q.pad ? PAD_RANK[q.pad] : 0;
  const limit = Math.max(1, Math.min(50, q.limit ?? 10));
  const out: EngStationRow[] = [];
  for (const r of list) {
    const own = r.marketId != null ? q.known?.[String(r.marketId)] : undefined;
    const kind = own ?? r.kind;
    if (q.kind && kind !== q.kind) continue;
    if (need && (!r.pad || PAD_RANK[r.pad] < need)) continue;
    const d = Math.hypot(r.x - q.from.x, r.y - q.from.y, r.z - q.from.z);
    out.push({
      name: r.name,
      system: r.system,
      marketId: r.marketId,
      type: r.type,
      pad: r.pad,
      ls: r.ls,
      kind,
      kindConfirmed: own != null,
      distanceLy: Math.round(d * 100) / 100,
      updated: r.updated,
      state: r.state,
      deployingUntil: r.deployingUntil ?? null,
    });
  }
  out.sort((a, b) => a.distanceLy - b.distanceLy || (a.ls ?? 1e12) - (b.ls ?? 1e12));
  return out.slice(0, limit);
}
