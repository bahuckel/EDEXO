/**
 * The Engineering tab's nearest material trader / technology broker of a kind (1.4.7, phase 3), and the engineers'
 * places. Reads data/engineering/stations.json (docs/perf/build_engineering_stations.py: the Spansh dump's stations
 * with a trader or a broker, each with its kind by the station's primary economy) once.
 *
 * The kind is a guess from the economies (right for all 5 traders and 2 brokers the owner used, 2026-12-13) unless the
 * commander traded or unlocked at that market: then the game's own word (engineeringState.traderKinds / brokerKinds).
 */
import { readFile } from "node:fs/promises";
import path from "node:path";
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
  /** True when the commander's own trade or unlock there named the kind; false = the economy rule's guess. */
  kindConfirmed: boolean;
  distanceLy: number;
  /** When Spansh last saw the station (YYYY-MM-DD). */
  updated: string;
  /** "DamagedHuman", "UnderRepairs", "UnderAttack" … (services may be down), or null. */
  state: string | null;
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
  updated: string;
  state: string | null;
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
  const [iName, iSys, iX, iY, iZ, iM, iT, iP, iL, iK, iU, iS] = ["name", "system", "x", "y", "z", "marketId", "type", "pad", "ls", "kind", "updated", "state"].map(at);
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
    updated: String(r[iU!] ?? ""),
    state: iS! >= 0 && typeof r[iS!] === "string" ? (r[iS!] as string) : null,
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
    });
  }
  out.sort((a, b) => a.distanceLy - b.distanceLy || (a.ls ?? 1e12) - (b.ls ?? 1e12));
  return out.slice(0, limit);
}
