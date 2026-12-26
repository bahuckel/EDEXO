/**
 * The Statistics screen's answer: the whole scan (statisticsScan.ts) in the compact rows the browser cuts into windows,
 * days and quarters of an hour (shared/statisticsWindows.ts).
 */
import type { IncomeCategory } from "../shared/incomeCategories.js";
import type { JournalHistoryPreset } from "../shared/journalHistoryPreset.js";
import { QUARTER_MS, type CarrierAccountDTO, type StatisticsDTO } from "../shared/statisticsWindows.js";
import type { JournalScan } from "./statisticsScan.js";
import { estimateCarrierUpkeep } from "../shared/carrierUpkeep.js";
import { estimateRank } from "../shared/rankProgress.js";
import { gameEnglishNames, journalSymbolKey } from "./journalEnglish.js";
import { speciesEntryMatchesOrganicLabel } from "./organicTracking.js";
import { lookupPrice } from "./priceList.js";
import { getCachedPrices, getCachedSpeciesDatabase } from "./speciesDb.js";

/** A finished species' own name, genus and price, from the game's symbol and the name the journal gave. */
export type SpeciesNames = (symbol: string, label: string) => { name: string; genus: string; credits: number | null };

/** The game's English for the symbol (a French journal says "Touradon"), with the species tree's genus and price. */
export function speciesNamesOf(projectRoot: string): SpeciesNames {
  const english = gameEnglishNames(projectRoot);
  return (symbol, label) => {
    const key = journalSymbolKey(symbol);
    const name = english?.game.get(key) ?? english?.edsm.get(key) ?? label;
    const entry = getCachedSpeciesDatabase().species.find((e) => speciesEntryMatchesOrganicLabel(e, name));
    return { name, genus: entry?.genus ?? name.split(" ")[0] ?? "", credits: lookupPrice(getCachedPrices(), name, name) };
  };
}

/** Numbers each distinct thing in the order first met. */
function indexer<T>(make: (key: string) => T): { names: T[]; of: (key: string) => number } {
  const at = new Map<string, number>();
  const names: T[] = [];
  return {
    names,
    of(key) {
      let i = at.get(key);
      if (i === undefined) {
        at.set(key, (i = names.length));
        names.push(make(key));
      }
      return i;
    },
  };
}

/**
 * Which of the finished species paid the first-footfall bonus, or will. A sold one is what Vista Genomics paid: the sale
 * names the species, not the body, so it takes one finished before it, by choice one whose body says the same. The
 * rest are not sold yet and go by their body.
 */
export function withBonus(scan: Pick<JournalScan, "species" | "bioSold">, firstFootfall: (body: string) => boolean): boolean[] {
  const first = scan.species.map(([, , , body]) => body !== "" && firstFootfall(body));
  const waiting = new Map<string, number[]>();
  let next = 0;
  for (const [before, symbol, bonus] of scan.bioSold) {
    for (; next < before && next < scan.species.length; next++) {
      const list = waiting.get(scan.species[next]![1]);
      if (list) list.push(next);
      else waiting.set(scan.species[next]![1], [next]);
    }
    const list = waiting.get(symbol);
    if (!list?.length) continue; // finished in a journal that is not read
    const same = list.findIndex((i) => first[i] === (bonus === 1));
    const [i] = list.splice(Math.max(0, same), 1);
    first[i!] = bonus === 1;
  }
  return first;
}

export function statisticsOf(
  scan: JournalScan,
  speciesName: SpeciesNames = (_symbol, label) => ({ name: label, genus: label.split(" ")[0] ?? "", credits: null }),
  history: JournalHistoryPreset = "all",
  nowMs: number = Date.now(),
  /** Whether a body gives this commander the first-footfall bonus, for what is not sold yet. */
  firstFootfall: (body: string) => boolean = () => false,
): StatisticsDTO {
  // A clock that ran ahead must not put anything into the future.
  const last = Math.floor(nowMs / QUARTER_MS);

  const quarters: number[][] = [];
  const worldNames = indexer((k) => (k.startsWith("*") ? { name: k.slice(1), star: true } : { name: k, star: false }));
  const worldRows: [number, number, number][] = [];
  for (const [key, t] of Object.entries(scan.quarters).sort((a, b) => Number(a[0]) - Number(b[0]))) {
    const q = Number(key);
    if (q > last) continue;
    quarters.push([q, ...t.n.map((v) => Math.round(v * 100) / 100)]);
    for (const [cls, n] of Object.entries(t.w ?? {})) worldRows.push([q, worldNames.of(cls), n]);
  }

  const labels = new Map<string, string>();
  for (const [, symbol, label] of scan.species) if (label || !labels.has(symbol)) labels.set(symbol, label);
  const species = indexer((symbol) => speciesName(symbol, labels.get(symbol) || symbol));
  const bonus = withBonus(scan, firstFootfall);
  const speciesRows = scan.species.flatMap(([q, symbol], i): [number, number, 0 | 1][] => (q <= last ? [[q, species.of(symbol), bonus[i] ? 1 : 0]] : []));

  const income = new Map<string, [number, IncomeCategory, number, number]>();
  for (const r of scan.income) {
    const q = Math.floor(Date.parse(r.at) / QUARTER_MS);
    if (!(q <= last)) continue;
    const key = `${q}|${r.category}`;
    let row = income.get(key);
    if (!row) income.set(key, (row = [q, r.category, 0, 0]));
    row[2] += r.credits;
    // A MarketBuy is a cost line inside trading, not a sale.
    if (r.credits > 0) row[3] += 1;
  }

  const sessions = scan.sessions
    .map((s): [number, number] => [Date.parse(s.from), Math.min(nowMs, Date.parse(s.to))])
    .filter(([a, b]) => b > a);

  return {
    quarters,
    worlds: { names: worldNames.names, rows: worldRows },
    species: { names: species.names, rows: speciesRows },
    income: [...income.values()],
    bioSales: scan.bioSales.filter(([q]) => q <= last),
    sessions,
    commanderBalance: scan.balances.flatMap((b) => (b.commander != null && Date.parse(b.at) <= nowMs ? [{ at: b.at, credits: b.commander }] : [])),
    carriers: carrierAccounts(scan),
    ranks: {
      explore: estimateRank(scan.ranks ?? [], scan.income, "explore"),
      exobio: estimateRank(scan.ranks ?? [], scan.income, "exobio"),
    },
    filesRead: scan.filesRead,
    history,
  };
}

/**
 * One account per carrier, the one looked at last first. Two carriers in one series would be a confident, wrong number:
 * the weekly charge is measured from the fall between readings, and readings of different accounts have no relation.
 */
function carrierAccounts(scan: JournalScan): CarrierAccountDTO[] {
  const byCarrier = new Map<number, CarrierAccountDTO["balance"]>();
  for (const b of scan.balances) {
    if (b.carrier == null || b.carrierId == null) continue;
    const rows = byCarrier.get(b.carrierId) ?? [];
    rows.push({ at: b.at, balance: b.carrier, reserve: b.carrierReserve, available: b.carrierAvailable });
    byCarrier.set(b.carrierId, rows);
  }
  return [...byCarrier]
    .map(([carrierId, rows]) => {
      const ident = scan.carrierIdentities?.[String(carrierId)];
      const latest = rows.at(-1) ?? null;
      return {
        carrierId,
        name: ident?.name ?? "",
        callsign: ident?.callsign ?? "",
        type: ident?.type ?? "",
        balance: rows,
        latest,
        upkeep: estimateCarrierUpkeep(
          rows,
          scan.carrierBreaks.filter((k) => k.carrierId == null || k.carrierId === carrierId),
          latest?.balance ?? null,
        ),
      };
    })
    .sort((a, b) => Date.parse(b.latest?.at ?? "") - Date.parse(a.latest?.at ?? ""));
}
