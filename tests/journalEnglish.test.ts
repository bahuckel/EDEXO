/**
 * A journal from a game in another language (plan-1.4.5.md §4c, owner 2026-12-04: "Tussock in French gets logged in
 * the journal as something else and it does not properly count"). The French game writes the Tussock genus as
 * "Touradon" (the reporter's words); the other French texts here only stand in for whatever the game writes: the
 * point is that every `$…;` symbol is the same in every language, and the game's English goes back on by symbol.
 */
import path from "node:path";
import { describe, expect, it } from "vitest";
import { GameStateStore } from "../src/server/gameState.js";
import { englishJournalLine, gameEnglishNames, journalSymbolKey } from "../src/server/journalEnglish.js";
import type { JournalLine, SpeciesEntry } from "../src/shared/types.js";

const root = path.resolve(__dirname, "..");
const names = gameEnglishNames(root);
const SA = 917076777362;

const tussock = (scanType: string, lang: "en" | "fr", t = 1) =>
  ({
    timestamp: `2026-12-04T10:0${t}:00Z`,
    event: "ScanOrganic",
    ScanType: scanType,
    Genus: "$Codex_Ent_Tussocks_Genus_Name;",
    Genus_Localised: lang === "en" ? "Tussock" : "Touradon",
    Species: "$Codex_Ent_Tussocks_02_Name;",
    Species_Localised: lang === "en" ? "Tussock Ventusa" : "Touradon ventusa",
    Variant: "$Codex_Ent_Tussocks_02_K_Name;",
    Variant_Localised: lang === "en" ? "Tussock Ventusa - Green" : "Touradon ventusa - Vert",
    WasLogged: false,
    SystemAddress: SA,
    Body: 26,
  }) as unknown as JournalLine;

describe("the table", () => {
  it("is shipped and holds the game's English", () => {
    expect(names).not.toBeNull();
    expect(names!.game.get("codex_ent_tussocks_02_k_name")).toBe("Tussock Ventusa - Green");
    expect(names!.game.get("codex_ent_tussocks_genus_name")).toBe("Tussock");
    expect(names!.game.get("codex_category_biology")).toBe("Biological and Geological");
  });

  it("mends EDSM's 'Bacteria' to the game's 'Bacterium'", () => {
    for (const [k, v] of names!.edsm) if (k.startsWith("codex_ent_bacterial_")) expect(v).not.toMatch(/^Bacteria /);
  });

  it("keys a symbol without its $ and ;", () => {
    expect(journalSymbolKey("$Codex_Ent_Tussocks_02_Name;")).toBe("codex_ent_tussocks_02_name");
    expect(journalSymbolKey("Tussock")).toBe("");
    expect(journalSymbolKey(7)).toBe("");
  });
});

describe("a line from a game in another language", () => {
  it("leaves an English line as the very same object", () => {
    const en = tussock("Sample", "en");
    expect(englishJournalLine(en, names)).toBe(en);
  });

  it("puts the English words back on a French ScanOrganic, and leaves the line passed in alone", () => {
    const fr = tussock("Sample", "fr");
    const out = englishJournalLine(fr, names);
    expect(out).not.toBe(fr);
    expect([out.Genus_Localised, out.Species_Localised, out.Variant_Localised]).toEqual([
      "Tussock",
      "Tussock Ventusa",
      "Tussock Ventusa - Green",
    ]);
    expect(fr.Genus_Localised).toBe("Touradon");
  });

  it("keeps a text whose symbol the table does not know", () => {
    const fr = { ...tussock("Sample", "fr"), Variant: "$Codex_Ent_Tussocks_99_Q_Name;" } as JournalLine;
    const out = englishJournalLine(fr, names);
    expect(out.Genus_Localised).toBe("Tussock");
    expect(out.Variant_Localised).toBe("Touradon ventusa - Vert");
  });

  it("does nothing without a table", () => {
    const fr = tussock("Sample", "fr");
    expect(englishJournalLine(fr, null)).toBe(fr);
  });

  it("covers a sale's BioData, a DSS's genera and signals, and a codex entry", () => {
    const sale = {
      event: "SellOrganicData",
      BioData: [
        {
          Genus: "$Codex_Ent_Tussocks_Genus_Name;",
          Genus_Localised: "Touradon",
          Species: "$Codex_Ent_Tussocks_02_Name;",
          Species_Localised: "Touradon ventusa",
          Variant: "$Codex_Ent_Tussocks_02_K_Name;",
          Variant_Localised: "Touradon ventusa - Vert",
          Value: 3227800,
          Bonus: 0,
        },
      ],
    } as unknown as JournalLine;
    const bio = (englishJournalLine(sale, names).BioData as Record<string, unknown>[])[0]!;
    expect(bio.Species_Localised).toBe("Tussock Ventusa");
    expect(bio.Value).toBe(3227800);

    const dss = {
      event: "SAASignalsFound",
      Signals: [{ Type: "$SAA_SignalType_Biological;", Type_Localised: "Biologique", Count: 3 }],
      Genuses: [{ Genus: "$Codex_Ent_Tussocks_Genus_Name;", Genus_Localised: "Touradon" }],
    } as unknown as JournalLine;
    const d = englishJournalLine(dss, names);
    expect((d.Signals as Record<string, unknown>[])[0]!.Type_Localised).toBe("Biological");
    expect((d.Genuses as Record<string, unknown>[])[0]!.Genus_Localised).toBe("Tussock");

    const codex = {
      event: "CodexEntry",
      Name: "$Codex_Ent_Tussocks_02_K_Name;",
      Name_Localised: "Touradon ventusa - Vert",
      Category: "$Codex_Category_Biology;",
      Category_Localised: "Biologique et géologique",
      SubCategory: "$Codex_SubCategory_Organic_Structures;",
      SubCategory_Localised: "Structures organiques",
      Region: "$Codex_RegionName_18;",
      Region_Localised: "Bras intérieur d'Orion",
    } as unknown as JournalLine;
    const c = englishJournalLine(codex, names);
    expect([c.Name_Localised, c.Category_Localised, c.SubCategory_Localised]).toEqual([
      "Tussock Ventusa - Green",
      "Biological and Geological",
      "Organic structures",
    ]);
    expect(c.Region_Localised).toBe("Inner Orion Spur");
  });
});

describe("the reported miscount", () => {
  const entry = { id: "tussock-ventusa", displayName: "Tussock Ventusa", genus: "Tussock" } as SpeciesEntry;
  const sample = (s: GameStateStore, toEnglish: boolean) => {
    ["Log", "Sample", "Sample", "Analyse"].forEach((st, i) => {
      const fr = tussock(st, "fr", i + 1);
      s.apply(toEnglish ? englishJournalLine(fr, names) : fr);
    });
  };

  it("a French Tussock read as it is written never completes", () => {
    const s = new GameStateStore();
    sample(s, false);
    expect(s.isOrganicAnalysisCompleteForEntry(`${SA}:26`, entry)).toBe(false);
  });

  it("read through englishJournalLine it completes, as in English", () => {
    const s = new GameStateStore();
    sample(s, true);
    expect(s.isOrganicAnalysisCompleteForEntry(`${SA}:26`, entry)).toBe(true);
  });
});
