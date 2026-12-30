/**
 * The nearest stations with the services asked for, from EDEXO-API: what the last docking there said (EDDN), minutes old
 * where commanders dock often. The station file (stationsIndex.ts, a day old, on this PC) adds what the service may not
 * have while it calls its markets "thin", and answers alone when the service can't be asked.
 */
import { askBothFor, edexoApiFirst } from "./lookupPolicy.js";
import { sharedEdexoApi, type EdexoApiClient } from "./edexoApiClient.js";
import { displayStationName, type StationFilter, type StationRow, type StationsIndex } from "./stationsIndex.js";
import { mergeNearest } from "./tritiumSearch.js";
import { TtlCache } from "../shared/colonize/ttlCache.js";

type Point = { x: number; y: number; z: number };

/** The file's row; the distance from the arrival star may be unknown (a station heard of from its market alone). */
export type NearStationRow = Omit<StationRow, "distanceLs"> & { distanceLs: number | null };

/** The services a search can ask for: the file's words and the journal's, which EDEXO-API speaks. */
const ASKED: Readonly<Record<string, string>> = {
  Refuel: "refuel",
  Repair: "repair",
  Restock: "rearm",
  Market: "commodities",
  Outfitting: "outfitting",
  Shipyard: "shipyard",
  "Universal Cartographics": "exploration",
  "Vista Genomics": "vistagenomics",
  "Interstellar Factors Contact": "facilitator",
  "Material Trader": "materialtrader",
  "Technology Broker": "techBroker",
  "Black Market": "blackmarket",
  "Search and Rescue": "searchrescue",
  "Pioneer Supplies": "pioneersupplies",
};
/** The others a station's row names. */
const NAMED: Readonly<Record<string, string>> = {
  ...ASKED,
  "Crew Lounge": "crewlounge",
  Tuning: "tuning",
  "Frontline Solutions": "frontlinesolutions",
  "Apex Interstellar": "apexinterstellar",
  Bartender: "bartender",
  "Refinery Contact": "refinerycontact",
  "System Colonisation": "registeringcolonisation",
  Powerplay: "powerplay",
  Missions: "missions",
  Shop: "shop",
  "Social Space": "socialspace",
  Livery: "livery",
};
/** The journal's station types in the file's words. */
const TYPES: Readonly<Record<string, string>> = {
  Coriolis: "Coriolis Starport",
  Orbis: "Orbis Starport",
  Ocellus: "Ocellus Starport",
  Bernal: "Ocellus Starport",
  Dodec: "Dodec Starport",
  AsteroidBase: "Asteroid base",
  MegaShip: "Mega ship",
  CraterPort: "Planetary Port",
  CraterOutpost: "Planetary Outpost",
  SurfaceStation: "Planetary Port",
  OnFootSettlement: "Settlement",
  PlanetaryConstructionDepot: "Planetary Construction Depot",
  SpaceConstructionDepot: "Space Construction Depot",
};

/** A station as EDEXO-API's /v1/stations/near sends it. */
export interface ApiStation {
  marketId: string;
  name: string;
  system: string;
  x: number;
  y: number;
  z: number;
  type: string | null;
  pad: StationRow["pad"];
  distLs: number | null;
  /** The main economy, in the journal's word ("HighTech"). */
  economy: string | null;
  economies: { name: string; proportion: number }[] | null;
  services: string[] | null;
  distanceLy: number;
  /** Its market's time, the last docking heard of, and when Spansh last saw it (from EDEXO-API 0.1.34 on). */
  updated: string | null;
  dockedAt: string | null;
  seenAt?: string | null;
  /** Its state as the last docking named it ("UnderRepairs"), and the restart that ends a new station's deployment (from 0.1.35 on). */
  state?: string | null;
  deployingUntil?: string | null;
}

/** When the station was last heard of. */
export const lastSeen = (s: Pick<ApiStation, "updated" | "dockedAt" | "seenAt">): string | null =>
  [s.updated, s.dockedAt, s.seenAt].reduce<string | null>((last, t) => (t && t > (last ?? "") ? t : last), null);

/** Longer than the service takes (well under a second), short enough to fall back on the file. */
const ANSWER_MS = 5_000;

/** EDEXO-API's nearest; undefined when it can't be asked for this. */
export async function edexoApiNearest(
  q: StationFilter & { from: Point; limit: number },
  api: EdexoApiClient = sharedEdexoApi(),
): Promise<ApiStation[] | undefined> {
  if (!edexoApiFirst("markets") || !api.usable) return undefined;
  const services = (q.services ?? []).map((s) => ASKED[s]);
  if (services.includes(undefined)) return undefined;
  const p = new URLSearchParams({ x: String(q.from.x), y: String(q.from.y), z: String(q.from.z), limit: String(q.limit) });
  if (services.length) p.set("services", services.join(","));
  if (q.mode === "any") p.set("mode", "any");
  if (q.minPad) p.set("pad", q.minPad);
  if (q.maxDistanceLs) p.set("maxLs", String(q.maxDistanceLs));
  if (q.settlements) p.set("settlements", "1");
  if (q.construction) p.set("construction", "1");
  const { value } = await api.getJsonAnswer<{ stations?: ApiStation[] }>(`/v1/stations/near?${p}`, ANSWER_MS);
  return Array.isArray(value?.stations) ? value.stations : undefined;
}

function rowOf(s: ApiStation, index: StationsIndex | null): NearStationRow {
  const type = s.type ?? "";
  return {
    name: displayStationName(s.name),
    system: s.system,
    x: s.x,
    y: s.y,
    z: s.z,
    type: TYPES[type] ?? type,
    pad: s.pad,
    distanceLs: s.distLs == null ? null : Math.round(s.distLs),
    services: Object.keys(NAMED).filter((n) => s.services?.includes(NAMED[n]!)),
    updated: lastSeen(s),
    distanceLy: Math.round(s.distanceLy * 10) / 10,
    sys: index ? index.pointOf(index.systemIndex(s.system)) : -1,
    deployingUntil: s.deployingUntil ?? null,
  };
}

const cache = new TtlCache<string, NearStationRow[]>({ max: 20, ttlMs: 60_000 });
export function clearLiveStations(): void {
  cache.clear();
}

const keyOf = (r: NearStationRow) => `${r.system}|${r.name}`.toLowerCase();
/** The file says the day only: on the same day the docking counts. A distance only the file knows is taken from there. */
const newer = (live: NearStationRow, filed: NearStationRow): NearStationRow =>
  (filed.updated ?? "") > (live.updated ?? "").slice(0, 10) ? filed : { ...live, distanceLs: live.distanceLs ?? filed.distanceLs };

/**
 * The nearest stations that pass, and whether EDEXO-API answered (`live`); null when neither it nor a file could.
 */
export async function nearestStations(
  index: StationsIndex | null,
  q: StationFilter & { from: Point; limit?: number },
  api: EdexoApiClient = sharedEdexoApi(),
): Promise<{ rows: NearStationRow[]; live: boolean } | null> {
  const limit = Math.max(1, Math.min(200, Math.floor(q.limit ?? 30) || 30));
  const key = JSON.stringify([q, limit, !!index]);
  // Switched off or not answering: its kept answers count no more either.
  let live = edexoApiFirst("markets") ? cache.get(key) : undefined;
  if (!live) {
    live = (await edexoApiNearest({ ...q, limit }, api))?.map((s) => rowOf(s, index));
    if (live) cache.set(key, live);
  }
  if (live && (!index || !askBothFor("markets"))) return { rows: live, live: true };
  if (!index) return null;
  const filed = index.nearest({ ...q, limit });
  return live ? { rows: mergeNearest<NearStationRow>(live, filed, keyOf, newer, limit), live: true } : { rows: filed, live: false };
}
