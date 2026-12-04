/**
 * Build `data/codex/game-english-names.json`: the game's own English words for its exobiology and codex symbols.
 *
 *   npx tsx scripts/build-game-english-names.ts <journal folder of an English-language game>
 *
 * ## Why (plan-1.4.5.md §4c, owner 2026-12-04)
 *
 * A player reported that Tussock in French "does not properly count" (the French game writes "Touradon"). The journal
 * names every plant twice: a symbol that is the same in every language (`$Codex_Ent_Tussocks_02_Name;`) and its
 * `_Localised` text in the player's language. Parts of EDEXO match the English text, so a French, German, Spanish,
 * Portuguese or Russian journal found nothing there. `server/journalEnglish.ts` puts the English words back on such a
 * line, by symbol, before anything reads it; this file is its table.
 *
 * ## Where the words come from
 *
 * `game`: read from English journals (`Fileheader` language "English/…"): ScanOrganic, SellOrganicData, CodexEntry
 * (any category: stars and giants too, their category, subcategory and region), SAASignalsFound genera and the
signal types of SAASignalsFound / FSSBodySignals. These are
 * the game's exact words. A symbol seen with two texts keeps the more frequent and is printed.
 * `edsm`: the species and variants no English journal here has named, from EDSM's codex id table that ships in
 * `data/codex/edsm-codex-regions.json`. EDSM's words are close but not always the game's ("Bacteria Tela - Orange" for
 * the game's "Bacterium Tela - Orange"), so the game's always win, and the `Bacteria ` slip is mended here.
 *
 * Keys are the symbol lower-cased without `$` and `;` (`codex_ent_tussocks_02_name`). Nothing per system or per
 * commander is written: only symbol → word.
 */
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { getProjectRoot } from "../src/server/paths.js";
import { journalSymbolKey } from "../src/server/journalEnglish.js";

const dir = process.argv[2];
if (!dir) {
  console.error("usage: npx tsx scripts/build-game-english-names.ts <journal folder>");
  process.exit(2);
}
const root = getProjectRoot();

/** symbol key → text → count */
const seen = new Map<string, Map<string, number>>();
function note(sym: unknown, text: unknown): void {
  const k = journalSymbolKey(sym);
  if (!k || typeof text !== "string" || !text.trim()) return;
  let m = seen.get(k);
  if (!m) seen.set(k, (m = new Map()));
  m.set(text, (m.get(text) ?? 0) + 1);
}
function noteItem(o: Record<string, unknown>, fields: readonly string[]): void {
  for (const f of fields) note(o[f], o[`${f}_Localised`]);
}

const files = readdirSync(dir).filter((f) => /^Journal\..*\.log$/.test(f));
let english = 0;
let other = 0;
for (const f of files) {
  const text = readFileSync(path.join(dir, f), "utf8");
  let isEnglish = false;
  for (const raw of text.split("\n")) {
    const t = raw.trim();
    if (!t.startsWith("{")) continue;
    let o: Record<string, unknown>;
    try {
      o = JSON.parse(t) as Record<string, unknown>;
    } catch {
      continue;
    }
    const ev = o.event;
    if (ev === "Fileheader" || ev === "LoadGame") {
      if (typeof o.language === "string") isEnglish = o.language.startsWith("English");
      continue;
    }
    if (!isEnglish) continue;
    if (ev === "ScanOrganic") noteItem(o, ["Genus", "Species", "Variant"]);
    else if (ev === "CodexEntry") noteItem(o, ["Name", "Category", "SubCategory", "Region"]);
    else if (ev === "SellOrganicData" && Array.isArray(o.BioData)) {
      for (const b of o.BioData) if (b && typeof b === "object") noteItem(b as Record<string, unknown>, ["Genus", "Species", "Variant"]);
    } else if (ev === "SAASignalsFound" || ev === "FSSBodySignals") {
      for (const g of Array.isArray(o.Genuses) ? o.Genuses : []) if (g && typeof g === "object") noteItem(g as Record<string, unknown>, ["Genus"]);
      for (const s of Array.isArray(o.Signals) ? o.Signals : []) if (s && typeof s === "object") noteItem(s as Record<string, unknown>, ["Type"]);
    }
  }
  if (isEnglish) english++;
  else other++;
}

const game: Record<string, string> = {};
for (const [k, m] of [...seen].sort((a, b) => a[0].localeCompare(b[0]))) {
  const ranked = [...m].sort((a, b) => b[1] - a[1]);
  game[k] = ranked[0]![0];
  if (ranked.length > 1) console.log(`two texts for ${k}: ${ranked.map(([t, n]) => `${t} ×${n}`).join(", ")}`);
}

// EDSM's names for what no English journal here has shown: variants by id, species by the id's base.
const edsmFile = JSON.parse(readFileSync(path.join(root, "data", "codex", "edsm-codex-regions.json"), "utf8")) as {
  types: [string, string, string][];
};
const mend = (s: string): string => s.replace(/^Bacteria /, "Bacterium ");
const edsm: Record<string, string> = {};
for (const [id, name, kind] of edsmFile.types) {
  if (kind !== "bio") continue;
  const vk = `${id}_name`;
  if (!game[vk]) edsm[vk] = mend(name);
  const base = id.replace(/_[a-z0-9]+$/, "");
  const sk = `${base}_name`;
  const species = mend((name.split(" - ")[0] ?? "").trim());
  if (!game[sk] && !edsm[sk] && species.split(/\s+/).length >= 2) edsm[sk] = species;
}

const out = {
  formatVersion: 1,
  note: "The game's English words per journal symbol (lower-cased, no $ or ;). game: from English journals; edsm: EDSM's codex names for the rest. scripts/build-game-english-names.ts; plan-1.4.5.md §4c.",
  game,
  edsm,
};
const file = path.join(root, "data", "codex", "game-english-names.json");
writeFileSync(file, `${JSON.stringify(out, null, 1)}\n`);
console.log(
  `${files.length} journals (${english} English, ${other} other): ${Object.keys(game).length} game words, ${Object.keys(edsm).length} from EDSM -> data/codex/game-english-names.json`,
);
