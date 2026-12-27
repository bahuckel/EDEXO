/**
 * Carriers & Stations > Looking for: the nearest stations selling a good, a ship or a module, from a point (the system
 * picked on the map, else the ship).
 *
 * Goods: EDEXO-API and Spansh as Options allows, both lists merged while EDEXO-API's markets are thin (lookupPolicy.ts,
 * as Find Tritium). Several goods are looked for at one station: both find those that have all of them. An EDEXO-API that
 * knows only one at a time yet gives the sellers of each, of which the stations in every list stay.
 *
 * Ships and modules: Spansh, the only one of the two that knows what a shipyard and an outfitting sell. Its search finds
 * a module by name, size and class; it ignores a mount, a hull's ship and "a medium pad or larger", so those are picked
 * out here, over a few pages when need be. Answers are kept ten minutes a point.
 */
import { STATION_TYPES } from "../shared/lookingForCatalog.gen.js";
import { fits, goodsSymbol, isArmour, MOUNTS, type LookingForDTO, type LookingForKind, type LookingForRow, type ModuleVariant, type PadWanted } from "../shared/lookingFor.js";
import { TtlCache } from "../shared/colonize/ttlCache.js";
import { playerBuyPriceOf } from "../shared/colonize/marketPrice.js";
import { fetchJson, spanshGate } from "./colonize/httpGate.js";
import { edexoApiSellers, MARKETS_WITHIN_LY, type GoodsSeller } from "./edexoApiReads.js";
import { errorText } from "./errorText.js";
import { askBothFor, edexoApiFirst, lookupMode, otherLookupsAllowed } from "./lookupPolicy.js";
import { mergeNearest, padOf } from "./tritiumSearch.js";

const STATIONS_SEARCH = "https://spansh.co.uk/api/stations/search";
const TIMEOUT_MS = 25_000;
/** Rows listed, and stations a page of Spansh's asks for: it sends each whole, about 100 KB with a full outfitting. */
const LIMIT = 20;
/** Sellers taken from EDEXO-API when some are picked out here: the most it gives. */
const PICKED_FROM = 100;
/** Pages read while what is picked out here leaves fewer rows than that. */
const MAX_PAGES = 3;
/** With fleet carriers in the list, at most this old: they jump away. */
const CARRIER_MAX_AGE_DAYS = 30;

export interface LookingForQuery extends ModuleVariant {
  kind: LookingForKind;
  name: string;
  /** Goods: the others the same station has to sell. */
  also: string[];
  /** Armour: the ship it is for; "" is any. */
  ship: string;
  pad: PadWanted;
  /** From the arrival star, ls; 0 is any. */
  maxLs: number;
  carriers: boolean;
  /** Seen in the last so many days; 0 is any. */
  maxDays: number;
  /** Goods: tonnes in stock at least. */
  minStock: number;
}

type Obj = Record<string, unknown>;
type Point = { x: number; y: number; z: number };
const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const str = (v: unknown): string => (typeof v === "string" ? v : "");
const rowsOf = (v: unknown): Obj[] => (Array.isArray(v) ? (v as Obj[]) : []);

const SEEN = { goods: "market_updated_at", ships: "shipyard_updated_at", modules: "outfitting_updated_at" } as const;

const goodsOf = (q: LookingForQuery): string[] => [q.name, ...q.also];
const oldest = (q: LookingForQuery) => (q.carriers ? Math.min(q.maxDays || CARRIER_MAX_AGE_DAYS, CARRIER_MAX_AGE_DAYS) : q.maxDays);

/** Spansh's filters for a query: everything it can do itself. */
export function spanshFilters(q: LookingForQuery, nowMs = Date.now()): Obj {
  const range = (from: string | number, to: string | number) => ({ value: [from, to], comparison: "<=>" });
  const what: Obj =
    q.kind === "goods"
      ? { market: goodsOf(q).map((name) => ({ name, supply: range(String(Math.max(1, q.minStock)), "999999999") })) }
      : q.kind === "ships"
        ? { ships: { value: [q.name] } }
        : { modules: [{ name: [q.name], ...(q.size ? { class: [q.size] } : {}), ...(q.rating ? { rating: [q.rating] } : {}) }] };
  const days = oldest(q);
  return {
    ...what,
    ...(q.pad === "L" ? { has_large_pad: { value: true } } : {}),
    ...(q.maxLs ? { distance_to_arrival: range(0, q.maxLs) } : {}),
    ...(days ? { [SEEN[q.kind]]: range(new Date(nowMs - days * 86_400_000).toISOString(), "2100-01-01T00:00:00Z") } : {}),
    ...(q.carriers ? {} : { type: { value: STATION_TYPES } }),
  };
}

/** What a station has of the goods asked for: of one good just the price, its stock being the row's. */
function goodsAnswer(offers: { label: string; price: number | null; stock: number }[]): Pick<LookingForRow, "offers" | "stock"> {
  const stock = Math.min(...offers.map((o) => o.stock));
  return { offers: offers.length > 1 ? offers : [{ label: "", price: offers[0]!.price }], stock };
}

/** What a station of Spansh's sells of it; empty when it does not after all. */
function offersOf(s: Obj, q: LookingForQuery): { offers: LookingForRow["offers"]; stock: number | null } {
  if (q.kind === "goods") {
    const market = rowsOf(s.market);
    const offers = goodsOf(q).flatMap((name) => {
      const row = market.find((m) => m.commodity === name);
      const stock = num(row?.supply) ?? 0;
      return row && stock > 0 ? [{ label: name, price: playerBuyPriceOf(row), stock }] : [];
    });
    return offers.length > q.also.length ? goodsAnswer(offers) : { offers: [], stock: null };
  }
  if (q.kind === "ships") {
    const ship = rowsOf(s.ships).find((x) => x.name === q.name);
    return { offers: ship ? [{ label: "", price: num(ship.price) }] : [], stock: null };
  }
  const armour = isArmour(q.name);
  const offers = rowsOf(s.modules)
    .filter((m) => {
      if (m.name !== q.name) return false;
      if (armour) return !q.ship || m.ship === q.ship;
      return fits({ size: String(m.class ?? ""), rating: str(m.rating), mount: str(m.weapon_mode)[0] ?? "" }, q);
    })
    .map((m) => ({
      label: armour ? str(m.ship) : [`${m.class ?? ""}${str(m.rating)}`, MOUNTS[str(m.weapon_mode)[0] ?? ""]].filter(Boolean).join(" "),
      price: num(m.price),
    }));
  return { offers: offers.sort((a, b) => (a.price ?? Infinity) - (b.price ?? Infinity)), stock: null };
}

const padFits = (pad: LookingForRow["pad"], want: PadWanted) => !want || pad === "L" || (want === "M" && pad === "M");

/** Spansh's stations as rows, those kept that sell it and have the pad. */
export function rowsFromSpansh(payload: unknown, q: LookingForQuery): LookingForRow[] {
  return rowsOf((payload as Obj | null)?.results).flatMap((s): LookingForRow[] => {
    const { offers, stock } = offersOf(s, q);
    const pad = padOf(s);
    if (!offers.length || !padFits(pad, q.pad)) return [];
    const type = str(s.type);
    return [
      {
        station: str(s.name),
        system: str(s.system_name),
        type,
        carrier: /^Drake/.test(type),
        pad,
        distanceLy: num(s.distance) ?? 0,
        distanceLs: num(s.distance_to_arrival),
        offers,
        stock,
        updatedAt: str(s[SEEN[q.kind]]) || str(s.updated_at) || null,
        x: num(s.system_x),
        y: num(s.system_y),
        z: num(s.system_z),
      },
    ];
  });
}

async function askSpansh(q: LookingForQuery, from: Point): Promise<LookingForRow[]> {
  const rows: LookingForRow[] = [];
  for (let page = 0; page < MAX_PAGES && rows.length < LIMIT; page++) {
    const answer = await fetchJson(spanshGate, STATIONS_SEARCH, {
      timeoutMs: TIMEOUT_MS,
      body: { filters: spanshFilters(q), sort: [{ distance: { direction: "asc" } }], size: LIMIT, page, reference_coords: from },
    });
    rows.push(...rowsFromSpansh(answer, q));
    if (rowsOf((answer as Obj | null)?.results).length < LIMIT) break;
  }
  return rows.slice(0, LIMIT);
}

/** Goods, from EDEXO-API, and how far they are all there is (ly); undefined when it could not be asked. */
async function askEdexoApi(q: LookingForQuery, from: Point): Promise<{ rows: LookingForRow[]; withinLy: number } | undefined> {
  const goods = goodsOf(q);
  if (!goods.every(goodsSymbol)) return undefined;
  const [first, ...also] = goods.map(goodsSymbol) as [string, ...string[]];
  // It knows no pad nor distance from arrival, and maybe no second good: more of them, for what is picked out below.
  const limit = q.pad || q.maxLs || goods.length > 1 ? PICKED_FROM : LIMIT;
  const want = { limit, carriers: q.carriers, minStock: q.minStock, maxAgeDays: oldest(q) };
  const ask = (symbol: string, others?: string[]) => edexoApiSellers(symbol, from, { ...want, also: others }).catch(() => undefined);
  const lists = [await ask(first, also)];
  if (also.length && lists[0]?.length && !lists[0][0]!.also) lists.push(...(await Promise.all(also.map((g) => ask(g)))));
  // A full list ends at its last seller; past that this answer knows nothing of the good.
  let withinLy = MARKETS_WITHIN_LY;
  const sold: Map<string, GoodsSeller>[] = [];
  for (const list of lists) {
    if (!list) return undefined;
    if (list.length >= limit) withinLy = Math.min(withinLy, Math.floor(list.at(-1)!.distanceLy));
    sold.push(new Map(list.map((s) => [rowKey(s), s])));
  }
  const rows = lists[0]!
    .filter((s) => padFits(s.pad, q.pad) && (!q.maxLs || (s.distanceLs != null && s.distanceLs <= q.maxLs)))
    .flatMap(({ supply: _, price: __, also: ___, ...s }): LookingForRow[] => {
      const has = sold.flatMap((by) => by.get(rowKey(s)) ?? []).flatMap((o) => [o, ...(o.also ?? [])]);
      return has.length === goods.length ? [{ ...s, ...goodsAnswer(has.map((o, i) => ({ label: goods[i]!, price: o.price, stock: o.supply }))) }] : [];
    });
  // As many as are listed: none nearer is missing, however far the lists went.
  return { rows, withinLy: rows.length >= LIMIT ? MARKETS_WITHIN_LY : withinLy };
}

const cache = new TtlCache<string, LookingForDTO>({ max: 40, ttlMs: 10 * 60_000 });
const rowKey = (r: { system: string; station: string }) => `${r.system}|${r.station}`.toLowerCase();
const newer = (a: LookingForRow, b: LookingForRow) => ((b.updatedAt ?? "") > (a.updatedAt ?? "") ? b : a);

export async function lookFor(q: LookingForQuery, at: Point): Promise<LookingForDTO> {
  const from = { x: at.x, y: at.y, z: at.z };
  // Who is asked is part of the question: another choice in Options is another answer.
  const apiAsked = q.kind === "goods" && edexoApiFirst("markets");
  const key = JSON.stringify([q, Math.round(from.x), Math.round(from.y), Math.round(from.z), apiAsked, lookupMode()]);
  const hit = cache.get(key);
  if (hit) return hit;
  const errors: string[] = [];
  const spansh = () =>
    askSpansh(q, from).catch((e: unknown) => {
      errors.push(`Spansh: ${errorText(e)}`);
      return [];
    });
  let api: Awaited<ReturnType<typeof askEdexoApi>>;
  let other: LookingForRow[] = [];
  let withinLy: number | null = null;
  if (!apiAsked) other = await spansh();
  else if (askBothFor("markets")) [api, other] = await Promise.all([askEdexoApi(q, from), spansh()]);
  else {
    api = await askEdexoApi(q, from);
    // An empty or cut-short list is its word only for as far as it looks: further out Spansh is asked, where Options allows.
    const enough = !!api?.rows.length && api.withinLy >= MARKETS_WITHIN_LY;
    if (!enough && otherLookupsAllowed("markets")) other = await spansh();
    else if (api) withinLy = api.withinLy;
    else errors.push("EDEXO-API could not be asked for it, and Spansh is switched off (Options › Online data).");
  }
  const rows = mergeNearest(api?.rows ?? [], other, rowKey, newer, LIMIT);
  const gave = (list: readonly LookingForRow[]) => rows.some((r) => list.includes(r));
  const result: LookingForDTO = { from, rows, withinLy, sources: [...(gave(api?.rows ?? []) ? (["EDEXO-API"] as const) : []), ...(gave(other) ? (["Spansh"] as const) : [])], errors };
  if (!errors.length) cache.set(key, result);
  return result;
}
