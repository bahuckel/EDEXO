/**
 * Search → Ask Spansh about one system: everything its markets sell to commanders, from Spansh's dump of the system
 * (every market in one answer), saved with the other sellers.
 */
import { commodityMergeBucket } from "../../shared/colonize/commodityKey";
import { isConstructionDepotStation, type ConstructionDepotRef } from "../../shared/colonize/constructionDepot";
import { playerBuyPriceOf } from "../../shared/colonize/marketPrice";
import type { MaterialBuyStationHit } from "../../shared/colonize/materialBuyIndexTypes";
import { normSystemName } from "../../shared/colonize/stationFilter";
import { isCommanderBuyOffer } from "../../shared/colonize/stationSellOffer";
import { resolveSpanshReferenceSystem } from "./galaxySystemCoords";
import { fetchJson, spanshGate } from "./httpGate";
import type { MaterialBuyIndex } from "./materialBuyIndex";

const SPANSH_BASE = "https://spansh.co.uk/api";
const FETCH_TIMEOUT_MS = 30_000;

/** One commodity on sale at one station. `symbol` is the game's own name for it (HazardousEnvironmentSuits). */
type Offer = { stationName: string; commodity: string; symbol: string; supply: number; buyPrice: number | null };

/** The answer, or undefined when Spansh gave none. */
async function spanshJson(path: string): Promise<unknown> {
  try {
    return await fetchJson(spanshGate, `${SPANSH_BASE}${path}`, { timeoutMs: FETCH_TIMEOUT_MS });
  } catch {
    return undefined;
  }
}

const NO_ANSWER = { ok: false as const, err: "Spansh did not answer. Try again in a moment." };

/** The system whose name matches exactly (the search also answers with names that only begin alike). */
function matchingSystem(answer: unknown, norm: string): { id64: string; name: string } | null {
  const rows = (answer as { min_max?: unknown } | null)?.min_max;
  for (const row of Array.isArray(rows) ? rows : []) {
    const r = (row ?? {}) as { id64?: unknown; name?: unknown };
    const name = typeof r.name === "string" ? r.name.trim() : "";
    const id64 = typeof r.id64 === "number" ? String(r.id64) : typeof r.id64 === "string" ? r.id64.trim() : "";
    if (name && id64 && normSystemName(name) === norm) return { id64, name };
  }
  return null;
}

function offersFromDump(dump: unknown): Offer[] {
  const stations = (dump as { system?: { stations?: unknown } } | null)?.system?.stations;
  const out: Offer[] = [];
  for (const st of Array.isArray(stations) ? stations : []) {
    const s = (st ?? {}) as { name?: unknown; market?: { commodities?: unknown } | null };
    const stationName = typeof s.name === "string" ? s.name : "Unknown";
    const commodities = s.market?.commodities;
    for (const c of Array.isArray(commodities) ? commodities : []) {
      if (!c || typeof c !== "object") continue;
      const row = c as Record<string, unknown>;
      const commodity = typeof row.name === "string" ? row.name : typeof row.commodity === "string" ? row.commodity : "";
      const supply = typeof row.supply === "number" ? row.supply : 0;
      if (!commodity || supply <= 0) continue;
      const symbol = typeof row.symbol === "string" ? row.symbol : "";
      out.push({ stationName, commodity, symbol, supply, buyPrice: playerBuyPriceOf(row) });
    }
  }
  return out.sort((a, b) => a.commodity.localeCompare(b.commodity) || a.stationName.localeCompare(b.stationName));
}

/** Asks Spansh for the system and saves its sellers under the system itself and each of `referenceSystems`. */
export async function saveSellersOfSystem(args: {
  systemName: string;
  index: MaterialBuyIndex;
  referenceSystems: string[];
  constructionDepots: ConstructionDepotRef[];
}): Promise<{ ok: true; system: string; saved: number } | { ok: false; err: string }> {
  const { index } = args;
  const asked = args.systemName.trim();
  if (!asked) return { ok: false, err: "Enter a star system name." };
  const name = (await resolveSpanshReferenceSystem(asked)) || asked;
  const names = await spanshJson(`/systems/field_values/system_names?q=${encodeURIComponent(name)}`);
  if (names === undefined) return NO_ANSWER;
  const hit = matchingSystem(names, normSystemName(name));
  if (!hit) {
    return { ok: false, err: `Spansh has no system matching “${name}”. Check spelling/casing (e.g. b5-4 not B5-4).` };
  }

  const dump = await spanshJson(`/dump/${encodeURIComponent(hit.id64)}`);
  if (dump === undefined) return NO_ANSWER;
  const offers = offersFromDump(dump);
  if (!offers.length) return { ok: true, system: hit.name, saved: 0 };
  await index.load();
  const refs = [...new Set([hit.name, ...args.referenceSystems.map((r) => r.trim()).filter(Boolean)])];
  let saved = 0;
  for (const offer of offers) {
    const label = offer.commodity.trim();
    const id = commodityMergeBucket(offer.symbol || label) || commodityMergeBucket(label);
    if (!label || !id || !isCommanderBuyOffer(offer.supply, offer.buyPrice)) continue;
    const stationName = offer.stationName.trim() || "—";
    if (isConstructionDepotStation(args.constructionDepots, { systemName: hit.name, stationName, marketId: "" })) continue;
    for (const ref of refs) {
      const row: MaterialBuyStationHit = {
        systemName: hit.name,
        stationName,
        marketId: "",
        distanceLy: normSystemName(ref) === normSystemName(hit.name) ? 0 : null,
        buyPrice: offer.buyPrice,
        supply: offer.supply,
        spanshCommodity: offer.symbol.trim() || label,
        dataSource: "spansh",
        stationType: null,
        isPlanetaryOrGround: false,
        marketUpdatedAt: null,
        foundAtIso: new Date().toISOString(),
      };
      index.mergeStations(ref, id, label, [row]);
      saved += 1;
    }
  }
  if (saved > 0) await index.flush();
  return { ok: true, system: hit.name, saved };
}
