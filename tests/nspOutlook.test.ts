/**
 * The phenomena card (src/shared/nspOutlook.ts, src/server/nspOutlook.ts; owner 2026-09-30): what the
 * journals saw, what EDAstro logged, and the prediction from region, main star and phenomena nearby.
 */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  isNspCodexName,
  nspCardWorthShowing,
  nspChanceWord,
  nspCodexLine,
  nspGuessWhy,
  nspOdds,
  nspPredict,
  nspStarKey,
} from "../src/shared/nspOutlook.js";
import { readNspStatus, resetNspMemo, startNspDownload } from "../src/server/edastroNsp.js";
import { nspCodexNote, nspOutlook, nspRegionOnce } from "../src/server/nspOutlook.js";
import { GameStateStore } from "../src/server/gameState.js";
import { regionJoinKey } from "../src/shared/regionMap.js";
import type { NspOutlookDTO } from "../src/shared/nspOutlook.js";

const NONE: ReadonlySet<string> = new Set();

describe("which codex entries are phenomena", () => {
  it("the NSP families, never an L- or S-type star", () => {
    expect(isNspCodexName("$Codex_Ent_Gas_Clds_Light_Name;")).toBe(true);
    expect(isNspCodexName("$Codex_Ent_L_Cry_MetCry_Gr_Name;")).toBe(true);
    expect(isNspCodexName("codex_ent_small_org_moll01_v6_def")).toBe(true);
    expect(isNspCodexName("codex_ent_s_seed_sdtp01_def")).toBe(true);
    for (const star of ["L_Type", "S_Type", "S_TypeGiant", "MS_TypeGiant"]) expect(isNspCodexName(`$Codex_Ent_${star}_Name;`)).toBe(false);
    expect(isNspCodexName("$Codex_Ent_Standard_Rocky_No_Atmos_Name;")).toBe(false);
  });
});

describe("the prediction", () => {
  it("maps journal star types onto the model's names", () => {
    expect(nspStarKey("H")).toBe("Black Hole");
    expect(nspStarKey("N")).toBe("Neutron Star");
    expect(nspStarKey("DA")).toBe("White Dwarf");
    expect(nspStarKey("M_RedGiant")).toBe("M");
    expect(nspStarKey("A_BlueWhiteSuperGiant")).toBe("A");
    expect(nspStarKey("WNC")).toBe("Wolf-Rayet NC Star");
    expect(nspStarKey("")).toBeNull();
  });

  it("region leads: Dryman's Point likely, Ryker's Hope not worth a card", () => {
    const dry = nspPredict({ region: "Dryman's Point", starType: "K", nearby: null });
    expect(dry.p).toBeGreaterThan(0.3);
    expect(dry.reasons[0]).toMatch(/Dryman's Point is rich in phenomena/);
    expect(nspChanceWord(dry.p)).toBe("Likely");
    const ryk = nspPredict({ region: "Ryker's Hope", starType: "A", nearby: null });
    expect(ryk.p).toBeLessThan(0.03);
    // A reason that raises the chance leads, even when a lowering one weighs more.
    const mixed = nspPredict({ region: "Inner Orion Spur", starType: "A", nearby: 0 });
    expect(mixed.reasons[0]).toMatch(/rich in phenomena|A-type/);
    // A black hole lifts, a neutron star lowers.
    const inner = (st: string) => nspPredict({ region: "Inner Orion Spur", starType: st, nearby: null }).p;
    expect(inner("H")).toBeGreaterThan(inner("K"));
    expect(inner("N")).toBeLessThan(inner("K"));
  });

  it("phenomena nearby move it, and the card only shows from 10 %", () => {
    const none = nspPredict({ region: "Inner Orion Spur", starType: "M", nearby: 0 }).p;
    const many = nspPredict({ region: "Inner Orion Spur", starType: "M", nearby: 150 }).p;
    expect(many).toBeGreaterThan(none * 5);
    const base = { systemAddress: 1, seen: [], logged: [], loggedDetail: [], nearest: [], region: null };
    expect(nspCardWorthShowing({ ...base, guess: { p: 0.06, reasons: [] } })).toBe(false);
    expect(nspCardWorthShowing({ ...base, guess: { p: 0.12, reasons: [] } })).toBe(true);
    expect(nspCardWorthShowing({ ...base, guess: null, seen: [""] })).toBe(true);
    expect(nspOdds(0.08)).toBe("about 1 in 13");
    expect(nspOdds(0.7)).toBe("about 2 in 3");
  });
});

describe("the journals", () => {
  it("remember a phenomenon's FSS signal, then its codex name, through the merge cache", () => {
    const s = new GameStateStore();
    const t = "2026-09-30T12:00:00Z";
    s.apply({ timestamp: t, event: "FSSSignalDiscovered", SystemAddress: 9, SignalName: "$Fixed_Event_Life_Cloud;", SignalType: "Codex" } as never);
    s.apply({ timestamp: t, event: "FSSSignalDiscovered", SystemAddress: 9, SignalName: "$MULTIPLAYER_SCENARIO42_TITLE;" } as never);
    expect(s.nspSeen.get(9)).toEqual([""]);
    s.apply({
      timestamp: t,
      event: "CodexEntry",
      Name: "$Codex_Ent_Gas_Clds_Light_Name;",
      Name_Localised: "Proto-Lagrange Cloud",
      Region_Localised: "Inner Orion Spur",
      System: "Nine",
      SystemAddress: 9,
    } as never);
    s.apply({ timestamp: t, event: "CodexEntry", Name: "$Codex_Ent_L_Type_Name;", Name_Localised: "L Type Star", SystemAddress: 8 } as never);
    expect(s.nspSeen.get(9)).toEqual(["Proto-Lagrange Cloud"]);
    expect(s.nspSeen.has(8)).toBe(false);
    const b = new GameStateStore();
    b.hydrateJournalMergePayload(s.serializeJournalMergePayload());
    expect(b.nspSeen.get(9)).toEqual(["Proto-Lagrange Cloud"]);
  });
});

describe("the outlook", () => {
  let dir: string;
  const saved = process.env.EDEXO_USER_DATA_DIR;
  beforeEach(() => {
    dir = mkdtempSync(path.join(tmpdir(), "edexo-nspo-"));
    process.env.EDEXO_USER_DATA_DIR = dir;
    resetNspMemo();
  });
  afterEach(() => {
    if (saved === undefined) delete process.env.EDEXO_USER_DATA_DIR;
    else process.env.EDEXO_USER_DATA_DIR = saved;
    resetNspMemo();
    rmSync(dir, { recursive: true, force: true });
  });

  it("without the EDAstro list: his own sightings and the region-and-star prediction", () => {
    const o = nspOutlook({ systemAddress: 1, position: { x: 0, y: 0, z: 0 }, seen: [], region: "Dryman's Point", starType: "M", codexLogged: NONE });
    expect(o.guess!.p).toBeGreaterThan(0.3);
    expect(o.nearest).toEqual([]);
    expect(nspOutlook({ systemAddress: 2, position: null, seen: [""], region: null, starType: null, codexLogged: NONE })).toMatchObject({ seen: [""], guess: null });
  });

  it("with it: logged here, the nearest kinds, and the nearby count in the prediction", async () => {
    const csv = [
      'Codex Entry,Codex ID,First Reported,Odyssey,Region,System,X,Y,Z,Main Star Type,"System Address / ID64"',
      'Proto-Lagrange Cloud,codex_ent_gas_clds_light,"2025",0,R,Here,0,0,0,"K",1',
      'Albens Bell Mollusc,codex_ent_small_org_moll01_v6_def,"2025",0,R,Near,30,0,0,"K",2',
      'Metallic Crystals,codex_ent_l_cry_metcry_gr,"2025",0,R,Far,400,0,0,"K",3',
    ].join("\r\n");
    const body = new TextEncoder().encode(csv);
    startNspDownload({
      fetchImpl: (async () =>
        new Response(new Blob([body]).stream(), { status: 200, headers: { "content-length": String(body.length) } })) as typeof fetch,
    });
    for (let i = 0; i < 400 && readNspStatus().running; i++) await new Promise((r) => setTimeout(r, 5));
    const here = nspOutlook({ systemAddress: 1, position: { x: 0, y: 0, z: 0 }, seen: [], region: "Inner Orion Spur", starType: "K", codexLogged: NONE });
    expect(here.logged).toEqual(["Lagrange cloud"]);
    expect(here.loggedDetail).toEqual(["Proto-Lagrange Cloud"]);
    expect(here.nearest.map((n) => [n.name, n.distanceLy])).toEqual([
      ["Space mollusc", 30],
      ["Metallic crystals", 400],
    ]);
    // The Codex is kept per region: the same cloud logged elsewhere does not count here.
    const codexIn = (...keys: string[]) => nspOutlook({ systemAddress: 1, position: null, seen: [], region: "Inner Orion Spur", starType: "K", codexLogged: new Set(keys) }).codex;
    const cloud = "codex_ent_gas_clds_light";
    expect(codexIn(`${regionJoinKey("Izanami")}|${cloud}`)).toEqual({ have: [], missing: ["Proto-Lagrange Cloud"], inRegion: 0 });
    const ios = regionJoinKey("Inner Orion Spur");
    expect(codexIn(`${ios}|${cloud}`, `${ios}|codex_ent_l_type`)).toEqual({ have: ["Proto-Lagrange Cloud"], missing: [], inRegion: 1 });
    expect(nspCodexNote(1, "Inner Orion Spur", NONE)).toBe("EDAstro has Proto-Lagrange Cloud here: not in your Codex yet");
    expect(nspCodexNote(1, "Inner Orion Spur", new Set([`${ios}|${cloud}`]))).toBe("EDAstro has Proto-Lagrange Cloud here: in your Codex");
    expect(nspCodexNote(99, "Inner Orion Spur", NONE)).toBe("your Codex has none from Inner Orion Spur yet");
    expect(nspCodexNote(99, "Inner Orion Spur", new Set([`${ios}|${cloud}`]))).toBeNull();
    const empty = nspOutlook({ systemAddress: 7, position: { x: 10, y: 0, z: 0 }, seen: [], region: "Inner Orion Spur", starType: "K", codexLogged: NONE });
    expect(empty.nearest[0]).toMatchObject({ name: "Lagrange cloud", distanceLy: 10 });
    expect(empty.guess!.reasons.join(" ")).toMatch(/2 known within 100 ly/);
  });
});

describe("in the Codex or not", () => {
  const line = (seen: string[], logged: string[], have: string[], missing: string[], inRegion: number) =>
    nspCodexLine({ seen, logged, codex: { have, missing, inRegion } });

  it("says it of what was detected, in the region's own Codex", () => {
    expect(line([], ["Lagrange cloud"], [], ["Proto-Lagrange Cloud"], 4)).toEqual({ missing: true, text: "Not in your Codex" });
    expect(line([], ["Crystals"], [], ["A", "B"], 0)).toEqual({ missing: true, text: "None of the 2 in your Codex" });
    expect(line([], ["Crystals"], ["A"], ["B"], 1)).toEqual({ missing: true, text: "1 more here not in your Codex" });
    expect(line([], ["Crystals"], ["A", "B"], [], 2)).toEqual({ missing: false, text: "In your Codex" });
    // Met and named: the codex line is where the name came from.
    expect(line(["Proto-Lagrange Cloud"], [], [], [], 1)).toEqual({ missing: false, text: "In your Codex" });
    // A signal nobody named.
    expect(line([""], [], [], [], 0)).toEqual({ missing: true, text: "First of this region for your Codex" });
    expect(line([""], [], [], [], 3)).toEqual({ missing: false, text: "3 from this region in your Codex" });
  });

  it("says nothing of a mere chance, or without a region", () => {
    expect(line([], [], [], [], 0)).toBeNull();
    expect(nspCodexLine({ seen: [""], logged: [], codex: null })).toBeNull();
  });
});

describe("a rich region's chance shows once, on the way in (owner 2026-11-27)", () => {
  const dto = (systemAddress: number, region: string, starType: string, seen: string[] = []): NspOutlookDTO => ({
    systemAddress,
    seen,
    logged: [],
    loggedDetail: [],
    guess: nspPredict({ region, starType, nearby: 2 }),
    nearest: [],
    region,
  });
  const ios = "Inner Orion Spur";

  it("the first system in the region says it, the next ones only for what they add", () => {
    const cmdr = {};
    const a = nspRegionOnce(cmdr, dto(1, ios, "M"), true);
    expect(nspCardWorthShowing(a)).toBe(true);
    expect(nspGuessWhy(a)).toMatch(/Inner Orion Spur is rich in phenomena/);
    // Still the same system: the card stays.
    expect(nspCardWorthShowing(nspRegionOnce(cmdr, dto(1, ios, "M"), true))).toBe(true);
    // The next M star there: the region alone no longer brings the card.
    const b = nspRegionOnce(cmdr, dto(2, ios, "M"), true);
    expect(b.regionKnown).toBe(true);
    expect(nspCardWorthShowing(b)).toBe(false);
    // A black hole there adds its own reason: the card shows, led by it, at the full chance.
    const c = nspRegionOnce(cmdr, dto(3, ios, "H"), true);
    expect(nspCardWorthShowing(c)).toBe(true);
    expect(nspGuessWhy(c)).toMatch(/black hole/);
    expect(c.guess!.p).toBeGreaterThan(c.guess!.pWithoutRegion!);
    // What the journals saw always shows.
    expect(nspCardWorthShowing(nspRegionOnce(cmdr, dto(4, ios, "M", ["Proto-Lagrange Cloud"]), true))).toBe(true);
  });

  it("viewing a system elsewhere moves nothing; leaving and coming back says it again", () => {
    const cmdr = {};
    nspRegionOnce(cmdr, dto(1, ios, "M"), true);
    const viewed = nspRegionOnce(cmdr, dto(9, "Outer Orion Spur", "M"), false);
    expect(viewed.regionKnown).toBeUndefined();
    expect(nspRegionOnce(cmdr, dto(10, ios, "M"), false).regionKnown).toBe(true);
    expect(nspCardWorthShowing(nspRegionOnce(cmdr, dto(5, "Outer Orion Spur", "M"), true))).toBe(true);
    expect(nspRegionOnce(cmdr, dto(6, "Outer Orion Spur", "M"), true).regionKnown).toBe(true);
    expect(nspCardWorthShowing(nspRegionOnce(cmdr, dto(7, ios, "M"), true))).toBe(true);
    // Each commander (store) keeps its own.
    expect(nspRegionOnce({}, dto(8, ios, "M"), true).regionKnown).toBeUndefined();
  });

  it("a card that showed what the journals saw has not said the region's chance yet", () => {
    const cmdr = {};
    expect(nspRegionOnce(cmdr, dto(1, ios, "M", ["Proto-Lagrange Cloud"]), true).regionKnown).toBeUndefined();
    const next = nspRegionOnce(cmdr, dto(2, ios, "M"), true);
    expect(next.regionKnown).toBeUndefined();
    expect(nspGuessWhy(next)).toMatch(/rich in phenomena/);
    expect(nspRegionOnce(cmdr, dto(3, ios, "M"), true).regionKnown).toBe(true);
  });
});
