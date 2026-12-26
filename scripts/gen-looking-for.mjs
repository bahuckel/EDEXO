/**
 * Generates `src/shared/lookingForCatalog.gen.ts`, what Carriers & Stations > Looking for can search for: the goods,
 * ships and modules Spansh's station search knows, by its own names. Run again after a game update that adds any:
 *
 *   node scripts/gen-looking-for.mjs
 *
 * Spansh lists the names (field_values); which sizes, classes and mounts a module comes in is read off stations that
 * sell it, and filled up from data/engineering/engineering.json, whose symbols are the game's too. Goods get their
 * category and the game's symbol (EDEXO-API's name for them) from scripts/commodity.fdevids.csv.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const API = "https://spansh.co.uk/api/stations";
const HEADERS = { "Content-Type": "application/json", "User-Agent": "EDEXO-Compare (catalogue script)" };
const norm = (s) => s.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^a-z0-9]+/g, "");
const byName = (a, b) => a.localeCompare(b, "en");

const get = async (path, body) => {
  const r = await fetch(`${API}/${path}`, { headers: HEADERS, ...(body ? { method: "POST", body: JSON.stringify(body) } : {}) });
  if (!r.ok) throw new Error(`${path}: HTTP ${r.status}`);
  return r.json();
};
const nearSol = (filters, size) =>
  get("search", { filters, sort: [{ distance: { direction: "asc" } }], size, page: 0, reference_coords: { x: 0, y: 0, z: 0 } }).then((j) => j.results ?? []);

const [shipNames, moduleNames, market] = await Promise.all([get("field_values/ships"), get("field_values/modules"), get("field_values/market")]);

/** For leaving fleet carriers out of a search: there is no "all but". */
const stationTypes = (await get("field_values/type")).values.filter((t) => t !== "Drake-Class Carrier");

/* ---- modules ---- */
const GROUPS = { standard: "Core internal", internal: "Optional internal", hardpoint: "Hardpoint", utility: "Utility mount", mercgear: "Pre-engineered" };
/** symbol and name -> { symbol, name, group, variant }: a pre-engineered module has the plain one's symbol. */
const seen = new Map();
/** "MkII" and "Mk II" of one cabin: the spelling Spansh gave it before a game update stays with stations not seen since. */
const newest = new Map();
const note = (stations) => {
  for (const st of stations)
    for (const m of st.modules ?? []) {
      const symbol = m.ed_symbol.toLowerCase();
      const armour = /_armour_/.test(symbol);
      // Spansh files the Guardian power plant and distributor among the optional ones; they go in the core slots.
      const core = /power(plant|distributor)_/.test(symbol) && m.category === "internal";
      const at = st.outfitting_updated_at ?? "";
      const spelling = norm(m.name);
      if (!((newest.get(spelling)?.at ?? "") > at)) newest.set(spelling, { at, name: m.name });
      seen.set(`${symbol}|${m.name}`, { symbol, name: m.name, group: armour ? "Armour" : core ? GROUPS.standard : (GROUPS[m.category] ?? "Other"), variant: armour ? "" : `${m.class}${m.rating}${m.weapon_mode ? m.weapon_mode[0] : ""}` });
    }
};
note(await nearSol({ services: { value: ["Outfitting"] } }, 40));
for (const name of moduleNames.values.name) {
  if ([...seen.values()].some((m) => m.name === name)) continue;
  note(await nearSol({ modules: [{ name: [name] }] }, 3));
}
// Those no station of the sample had, under Spansh's name for the same thing.
const ours = JSON.parse(readFileSync(join(root, "data/engineering/engineering.json"), "utf8")).modules;
const plain = new Map([...seen.values()].filter((s) => s.group !== GROUPS.mercgear).map((s) => [s.symbol, s]));
const spanshName = new Map();
for (const [symbol, m] of Object.entries(ours)) if (plain.has(symbol)) spanshName.set(m.name, plain.get(symbol));
for (const [symbol, m] of Object.entries(ours)) {
  const like = plain.has(symbol) ? null : spanshName.get(m.name);
  if (like && like.group !== "Armour") seen.set(symbol, { ...like, variant: `${m.class}${m.rating}${m.mount ?? ""}` });
}
const modules = new Map();
for (const { name, group, variant } of seen.values()) {
  if (newest.get(norm(name))?.name !== name) continue;
  const m = modules.get(name) ?? { group, variants: new Set() };
  if (variant) m.variants.add(variant);
  modules.set(name, m);
}
const missing = moduleNames.values.name.filter((n) => !modules.has(newest.get(norm(n))?.name));

/* ---- goods ---- */
const goods = new Map();
for (const line of readFileSync(join(root, "scripts/commodity.fdevids.csv"), "utf8").replace(/^\uFEFF/, "").split(/\r?\n/).slice(1)) {
  const m = /^(\d+),([^,]+),([^,]+),(.+)$/.exec(line.trim());
  if (m) for (const k of [norm(m[4]), norm(m[2])]) if (!goods.has(k)) goods.set(k, { symbol: m[2].toLowerCase(), category: m[3] });
}
const commodities = Object.entries(market.min_max)
  .filter(([, v]) => v.supply?.max > 0)
  .map(([name]) => ({ name, symbol: "", category: "", ...goods.get(norm(name)) }))
  .sort((a, b) => byName(a.name, b.name));
// Not in the csv: a rare good, or a newer one. A market row of Spansh's says which, and its category.
const unknown = commodities.filter((c) => !c.category);
await Promise.all(
  [0, 1, 2].map(async () => {
    for (let c = unknown.pop(); c; c = unknown.pop()) {
      const j = await get("search", { filters: { market: [{ name: c.name, supply: { value: ["1", "999999999"], comparison: "<=>" } }] }, sort: [], size: 1, page: 0 });
      const row = j.results?.[0]?.market?.find((m) => m.commodity === c.name);
      c.category = !row ? "Other" : row.is_rare ? "Rare goods" : row.category;
    }
  }),
);

const rows = (list) => `[\n${list.map((x) => `  ${JSON.stringify(x)},`).join("\n")}\n]`;
writeFileSync(
  join(root, "src/shared/lookingForCatalog.gen.ts"),
  `/** AUTO-GENERATED by scripts/gen-looking-for.mjs — do not edit. The names are Spansh's: its search takes no others. */

/** Every station type but fleet carriers. */
export const STATION_TYPES: readonly string[] = ${JSON.stringify(stationTypes)};

/** Goods that can be bought: [name, category, the game's symbol in lower case ("" when not known)]. */
export const GOODS: readonly (readonly [string, string, string])[] = ${rows(commodities.map((c) => [c.name, c.category, c.symbol]))};

export const SHIPS: readonly string[] = ${rows([...shipNames.values.name].sort(byName))};

/** [name, group, its variants: size, class and mount (F fixed, G gimballed, T turreted), "7A" or "2EG", with spaces between]. */
export const MODULES: readonly (readonly [string, string, string])[] = ${rows([...modules].sort(([a], [b]) => byName(a, b)).map(([name, m]) => [name, m.group, [...m.variants].sort().join(" ")]))};
`,
  "utf8",
);
console.log(`${commodities.length} goods, ${shipNames.values.name.length} ships, ${modules.size} modules${missing.length ? `; no station found for: ${missing.join(", ")}` : ""}`);
