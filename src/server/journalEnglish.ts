/**
 * A journal line from a game in another language, with the game's English words put back (plan-1.4.5.md §4c,
 * owner 2026-12-04: "Tussock in French gets logged in the journal as something else and it does not properly count
 * ... I want all exobio on every language to be properly translated for edexo from the journals").
 *
 * The journal names a plant twice: a symbol that is the same in every language (`"Species":"$Codex_Ent_Tussocks_02_Name;"`)
 * and its text in the player's language (`"Species_Localised":"Tussock Ventusa"` in English, "Touradon …" in French).
 * EDEXO keys its records by the symbols, but several places still read the English text: the analysis that completes a
 * species, the pending sale's price and photo, the sample ring, the live run. In French they found nothing. Rather than
 * teach each of them every language, the line is given the English text here, once, before anything reads it.
 *
 * Which line is foreign: an item whose text differs from the game's own English for that symbol (the table's `game`
 * part, read from English journals), on any field the table has. An English line therefore comes back as the very
 * same object. The words are `data/codex/game-english-names.json` (scripts/build-game-english-names.ts): the game's
 * English from English journals, EDSM's codex names for the rest; regions by number from the region map.
 *
 * Covers: ScanOrganic, SellOrganicData (BioData), CodexEntry (name, category, subcategory, region: any category),
 * SAASignalsFound (genera and signal types), FSSBodySignals (signal types). Uploads keep the game's own line (callers
 * pass them the original).
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import type { JournalLine } from "../shared/types.js";
import { regionName } from "./galaxyBodyScanRows.js";

/** `$Codex_Ent_Tussocks_02_Name;` → `codex_ent_tussocks_02_name`; "" for anything that is not a `$…;` symbol. */
export function journalSymbolKey(sym: unknown): string {
  if (typeof sym !== "string") return "";
  const t = sym.trim();
  if (!t.startsWith("$")) return "";
  return t.slice(1).replace(/;$/, "").toLowerCase();
}

export interface GameEnglishNames {
  /** The game's own English (from an English journal), else null. */
  game: ReadonlyMap<string, string>;
  /** EDSM's name for a symbol no English journal here showed. */
  edsm: ReadonlyMap<string, string>;
}

let memo: { root: string; names: GameEnglishNames | null } | null = null;

/** The table, read once per project root; null when the file is missing or unreadable. */
export function gameEnglishNames(projectRoot: string): GameEnglishNames | null {
  if (memo?.root === projectRoot) return memo.names;
  let names: GameEnglishNames | null = null;
  try {
    const j = JSON.parse(readFileSync(path.join(projectRoot, "data", "codex", "game-english-names.json"), "utf8")) as {
      game?: Record<string, string>;
      edsm?: Record<string, string>;
    };
    names = { game: new Map(Object.entries(j.game ?? {})), edsm: new Map(Object.entries(j.edsm ?? {})) };
  } catch {
    names = null;
  }
  memo = { root: projectRoot, names };
  return names;
}

/** The table as last read (the boot's journal replay reads it): for code with no project root at hand; null before. */
export function lastGameEnglishNames(): GameEnglishNames | null {
  return memo?.names ?? null;
}

/** Refresh exomastery (speciesCacheReload.ts) and tests: the table is read again. */
export function clearGameEnglishNames(): void {
  memo = null;
}

function englishFor(names: GameEnglishNames, key: string): string | null {
  const w = names.game.get(key) ?? names.edsm.get(key);
  if (w) return w;
  const region = /^codex_regionname_(\d+)$/.exec(key);
  return region ? regionName(Number(region[1])) : null;
}

type Item = Record<string, unknown>;

/** Some `field` of the item carries a text that is not the game's English for its symbol. */
function isForeign(names: GameEnglishNames, o: Item, fields: readonly string[]): boolean {
  for (const f of fields) {
    const text = o[`${f}_Localised`];
    if (typeof text !== "string") continue;
    const en = names.game.get(journalSymbolKey(o[f]));
    if (en != null && en !== text) return true;
  }
  return false;
}

/** The item with the English text on every field the table knows, or the same item when nothing changes. */
function englishItem(names: GameEnglishNames, o: Item, fields: readonly string[]): Item {
  if (!isForeign(names, o, fields)) return o;
  let out: Item | null = null;
  for (const f of fields) {
    const loc = `${f}_Localised`;
    if (typeof o[loc] !== "string") continue;
    const en = englishFor(names, journalSymbolKey(o[f]));
    if (en == null || en === o[loc]) continue;
    out ??= { ...o };
    out[loc] = en;
  }
  return out ?? o;
}

function englishList(names: GameEnglishNames, list: unknown, fields: readonly string[]): unknown[] | null {
  if (!Array.isArray(list)) return null;
  let changed = false;
  const out = list.map((x: unknown) => {
    if (!x || typeof x !== "object") return x;
    const y = englishItem(names, x as Item, fields);
    if (y !== x) changed = true;
    return y;
  });
  return changed ? out : null;
}

const ORGANIC = ["Genus", "Species", "Variant"] as const;
const CODEX = ["Name", "Category", "SubCategory", "Region"] as const;
const GENUS = ["Genus"] as const;
const SIGNAL = ["Type"] as const;

/**
 * The line with the game's English words, or the same object when it is English already (or names nothing the table
 * knows). Never changes the line passed in.
 */
export function englishJournalLine(line: JournalLine, names: GameEnglishNames | null): JournalLine {
  if (!names) return line;
  switch (line.event) {
    case "ScanOrganic":
      return englishItem(names, line as Item, ORGANIC) as JournalLine;
    case "CodexEntry":
      return englishItem(names, line as Item, CODEX) as JournalLine;
    case "SellOrganicData": {
      const bio = englishList(names, line.BioData, ORGANIC);
      return bio ? ({ ...line, BioData: bio } as JournalLine) : line;
    }
    case "SAASignalsFound":
    case "FSSBodySignals": {
      const genuses = line.event === "SAASignalsFound" ? englishList(names, line.Genuses, GENUS) : null;
      const signals = englishList(names, line.Signals, SIGNAL);
      if (!genuses && !signals) return line;
      return { ...line, ...(genuses ? { Genuses: genuses } : {}), ...(signals ? { Signals: signals } : {}) } as JournalLine;
    }
    default:
      return line;
  }
}
