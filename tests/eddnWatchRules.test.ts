/**
 * EDDN watch, step 3 (docs/plan-01122026-eddn-watch.md; owner, 2026-12-01: "custom rules on what to follow and notify
 * you for (GGGs, Helium gas giants, custom codex entries and so on"): the setting, the ready-made rules, his own body
 * rules, codex rules, the range, the hourly cap, and the way finds reach the bell.
 */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  DEFAULT_EDDN_WATCH_PREFS,
  EDDN_CODEX_RULES_MAX,
  eddnBodyFinds,
  eddnCodexFinds,
  eddnNspFinds,
  EDDN_NSP_NAME_WAIT_MS,
  EddnFindGate,
  boxelNameOf,
  EDDN_HELIUM_RICH_FROM,
  mergeEddnWatchPrefs,
  type EddnBodyFacts,
  type EddnCodexFacts,
  type EddnFind,
  type EddnWatchPrefsDTO,
} from "../src/shared/eddnWatchRules.js";
import { createEddnWatchNotices } from "../src/server/eddn/eddnWatchNotices.js";
import { createNoticesService } from "../src/server/notices.js";
import type { CustomBodyRule } from "../src/shared/customBodyRules.js";

const ON: EddnWatchPrefsDTO = { ...DEFAULT_EDDN_WATCH_PREFS, on: true };
const with_ = (over: Partial<EddnWatchPrefsDTO>, presets: Partial<EddnWatchPrefsDTO["presets"]> = {}): EddnWatchPrefsDTO => ({
  ...ON,
  ...over,
  presets: { ...ON.presets, ...presets },
});
const body = (scan: EddnBodyFacts["scan"], over: Partial<EddnBodyFacts> = {}): EddnBodyFacts => ({
  key: "123:7",
  systemId64: "123",
  system: "Test Sector AB-C d1-2",
  body: "Test Sector AB-C d1-2 7",
  pos: { x: 100, y: 0, z: 0 },
  scan,
  bio: null,
  at: "2026-12-01T10:00:00Z",
  software: "EDMC",
  ...over,
});
const ctx = { here: { x: 0, y: 0, z: 0 }, customRules: [] as CustomBodyRule[] };
const keys = (f: EddnFind[]) => f.map((x) => x.ruleKey);

describe("the setting", () => {
  it("defaults to off, with green and Helium gas giants ticked, anywhere, ten an hour", () => {
    expect(DEFAULT_EDDN_WATCH_PREFS).toMatchObject({ on: false, bioMin: null, myRules: false, codexRules: [], maxLy: null, perHour: 10 });
    expect(Object.entries(DEFAULT_EDDN_WATCH_PREFS.presets).filter(([, v]) => v).map(([k]) => k)).toEqual(["ggg", "helium"]);
    expect(mergeEddnWatchPrefs(undefined, undefined)).toEqual(DEFAULT_EDDN_WATCH_PREFS);
  });

  it("takes what is well formed, keeps the rest, and clamps numbers", () => {
    const p = mergeEddnWatchPrefs(DEFAULT_EDDN_WATCH_PREFS, {
      on: true,
      presets: { wolfRayet: true, helium: false, nonsense: true },
      bioMin: 3.4,
      maxLy: 5_000_000,
      perHour: 0,
      myRules: true,
    });
    expect(p).toMatchObject({ on: true, bioMin: 3, maxLy: 100_000, perHour: 1, myRules: true });
    expect(p.presets).toMatchObject({ wolfRayet: true, helium: false, ggg: true });
    expect("nonsense" in p.presets).toBe(false);
    // null switches a number off; a missing one keeps it.
    expect(mergeEddnWatchPrefs(p, { bioMin: null, maxLy: null })).toMatchObject({ bioMin: null, maxLy: null });
    expect(mergeEddnWatchPrefs(p, {})).toMatchObject({ bioMin: 3, maxLy: 100_000 });
    expect(mergeEddnWatchPrefs(p, { perHour: "lots" }).perHour).toBe(1);
  });

  it("keeps codex rules with a text, at most twenty, each with its own id", () => {
    const rules = mergeEddnWatchPrefs(undefined, {
      codexRules: [
        { id: "a", name: "Amphora", text: "Amphora", on: true },
        { id: "a", text: "Brain" },
        { text: "   " },
        { id: "bad id!", text: "K10", on: false },
        ...Array.from({ length: 30 }, (_, i) => ({ text: `x${i}` })),
      ],
    }).codexRules;
    expect(rules).toHaveLength(EDDN_CODEX_RULES_MAX);
    expect(rules.slice(0, 3).map((r) => [r.name, r.text, r.on])).toEqual([
      ["Amphora", "Amphora", true],
      ["", "Brain", true],
      ["", "K10", false],
    ]);
    expect(new Set(rules.map((r) => r.id)).size).toBe(rules.length);
  });

  it("never makes up an id another rule already carries (review R20)", () => {
    const keep = { id: "c1-crystalline-shards-t", name: "", text: "Crystalline Shards Teal", on: true };
    const before = mergeEddnWatchPrefs(undefined, { codexRules: [{ id: "", text: "Crystalline Shards Turquoise" }, keep] }).codexRules;
    const after = mergeEddnWatchPrefs(undefined, { codexRules: [keep, { id: "", text: "Crystalline Shards Turquoise" }] }).codexRules;
    for (const rules of [before, after]) {
      expect(rules.find((r) => r.text.endsWith("Teal"))!.id).toBe("c1-crystalline-shards-t");
      expect(new Set(rules.map((r) => r.id)).size).toBe(2);
    }
  });
});

describe("a body's finds", () => {
  it("finds nothing while the watch is off, and each ticked rule once", () => {
    const helium = body({ planetClass: "Helium gas giant" });
    expect(eddnBodyFinds(helium, DEFAULT_EDDN_WATCH_PREFS, ctx)).toEqual([]);
    const f = eddnBodyFinds(helium, ON, ctx);
    expect(f).toEqual([
      expect.objectContaining({ ruleKey: "preset:helium", label: "Helium gas giants", why: "Helium gas giant", subject: "123:7", distanceLy: 100, software: "EDMC" }),
    ]);
    // A Helium-rich gas giant is not a Helium gas giant.
    expect(eddnBodyFinds(body({ planetClass: "Helium rich gas giant" }), ON, ctx)).toEqual([]);
    // Earth-like worlds only when ticked.
    expect(eddnBodyFinds(body({ planetClass: "Earthlike body" }), ON, ctx)).toEqual([]);
    expect(keys(eddnBodyFinds(body({ planetClass: "Earthlike body", terraformState: "Terraformable" }), with_({}, { earthlike: true, terraformable: true }), ctx))).toEqual([
      "preset:earthlike",
      "preset:terraformable",
    ]);
  });

  it("finds a catalogued green gas giant, and the cloud ladder's likely ones only on their own tick", () => {
    const ggg = body({ planetClass: "Sudarsky class I gas giant", surfaceTemperature: 128.90947 }, { body: "Eafoff LN-Q d6-0 1" });
    expect(eddnBodyFinds(ggg, ON, ctx)).toEqual([expect.objectContaining({ ruleKey: "preset:ggg", why: "edGGG catalogue #7" })]);
    expect(eddnBodyFinds(ggg, with_({}, { ggg: false }), ctx)).toEqual([]);
  });

  it("finds a Wolf-Rayet, Herbig or black hole scanned, when ticked", () => {
    const star = (t: string) => body({ starType: t });
    const p = with_({}, { wolfRayet: true, herbig: true, blackHole: true });
    expect(keys(eddnBodyFinds(star("WO"), p, ctx))).toEqual(["preset:wolfRayet"]);
    expect(keys(eddnBodyFinds(star("AeBe"), p, ctx))).toEqual(["preset:herbig"]);
    expect(keys(eddnBodyFinds(star("H"), p, ctx))).toEqual(["preset:blackHole"]);
    expect(keys(eddnBodyFinds(star("K"), p, ctx))).toEqual([]);
    expect(eddnBodyFinds(star("WC"), p, ctx)[0]!.why).toBe("Wolf-Rayet star (WC)");
  });

  it("finds the rare classes the letter keys do not tell apart (owner 2026-12-05)", () => {
    const star = (t: string, subclass?: number) => body({ starType: t, ...(subclass != null ? { subclass } : {}) });
    const p = with_({}, { supergiant: true, giant: true, oStar: true, blackHole: true, exotic: true });
    expect(keys(eddnBodyFinds(star("M_RedSuperGiant"), p, ctx))).toEqual(["preset:supergiant"]);
    expect(eddnBodyFinds(star("M_RedGiant", 4), p, ctx)).toEqual([expect.objectContaining({ ruleKey: "preset:giant", why: "M4 red giant" })]);
    expect(keys(eddnBodyFinds(star("O"), p, ctx))).toEqual(["preset:oStar"]);
    // White dwarfs are not a rare class (owner 2026-12-05).
    expect(keys(eddnBodyFinds(star("DAV"), p, ctx))).toEqual([]);
    expect(keys(eddnBodyFinds(star("SupermassiveBlackHole"), p, ctx))).toEqual(["preset:blackHole"]);
    expect(keys(eddnBodyFinds(star("X"), p, ctx))).toEqual(["preset:exotic"]);
    // A neutron star is not rare; a plain M is not a giant.
    expect(keys(eddnBodyFinds(star("N"), p, ctx))).toEqual([]);
    expect(keys(eddnBodyFinds(star("M"), p, ctx))).toEqual([]);
    expect(keys(eddnBodyFinds(star("M_RedGiant"), with_({}, {}), ctx))).toEqual([]);
  });

  it("runs his own body rules when he says so, and counts biological signals from his number up", () => {
    const rule: CustomBodyRule = { id: "low-g", name: "Low gravity landable", on: true, conds: [{ field: "landable", op: "yes" }, { field: "gravityG", op: "lt", value: 0.1 }] };
    const light = body({ planetClass: "Icy body", landable: true, surfaceGravity: 0.5 });
    expect(eddnBodyFinds(light, ON, { ...ctx, customRules: [rule] })).toEqual([]);
    expect(eddnBodyFinds(light, with_({ myRules: true }), { ...ctx, customRules: [rule] })).toEqual([
      expect.objectContaining({ ruleKey: "rule:low-g", label: "Low gravity landable", why: expect.stringMatching(/^Landable, .*0\.05\d? g$/) }),
    ]);
    expect(keys(eddnBodyFinds(body(null, { bio: 4 }), with_({ bioMin: 3 }), ctx))).toEqual(["preset:bio"]);
    expect(eddnBodyFinds(body(null, { bio: 2 }), with_({ bioMin: 3 }), ctx)).toEqual([]);
  });

  it("keeps to his range, and lets a find through when his position or the body's is not known", () => {
    const helium = body({ planetClass: "Helium gas giant" });
    expect(eddnBodyFinds(helium, with_({ maxLy: 50 }), ctx)).toEqual([]);
    expect(eddnBodyFinds(helium, with_({ maxLy: 150 }), ctx)).toHaveLength(1);
    expect(eddnBodyFinds(helium, with_({ maxLy: 50 }), { ...ctx, here: null })[0]!.distanceLy).toBeNull();
    expect(eddnBodyFinds(body({ planetClass: "Helium gas giant" }, { pos: null }), with_({ maxLy: 50 }), ctx)).toHaveLength(1);
  });
});

describe("helium-rich boxels (owner 2026-12-02: off by default)", () => {
  const gg = (he: number | undefined, planetClass = "Sudarsky class I gas giant") => ({ planetClass, heliumPct: he });
  it("is off by default, and on only fires for a gas giant reading 31 % helium or more", () => {
    expect(DEFAULT_EDDN_WATCH_PREFS.presets.heliumRich).toBe(false);
    expect(EDDN_HELIUM_RICH_FROM).toBe(31);
    expect(eddnBodyFinds(body(gg(32.4)), ON, ctx)).toEqual([]);
    const on = with_({}, { heliumRich: true, ggg: false, helium: false });
    const f = eddnBodyFinds(body(gg(32.4)), on, ctx);
    expect(keys(f)).toEqual(["preset:heliumRich"]);
    expect(f[0]!.label).toBe("Helium-rich boxel");
    // One system read, 32.4 %: the curve's 32 % band (71 %).
    expect(f[0]!.why).toBe("Test Sector AB-C d1: a gas giant reads 32.4 % helium; about 71 % of the boxel's systems with a gas giant hold a helium-rich one");
    expect(eddnBodyFinds(body(gg(30.9)), on, ctx)).toEqual([]);
    expect(eddnBodyFinds(body(gg(undefined)), on, ctx)).toEqual([]);
    expect(eddnBodyFinds(body(gg(40, "Icy body")), on, ctx)).toEqual([]);
    expect(keys(eddnBodyFinds(body(gg(31, "Helium rich gas giant")), on, ctx))).toEqual(["preset:heliumRich"]);
  });

  it("leaves out the pure Helium gas giant class and hand-placed systems (live trial: 52 Herculis, 97 % helium)", () => {
    const on = with_({}, { heliumRich: true, helium: false });
    expect(eddnBodyFinds(body(gg(97.1, "Helium gas giant")), on, ctx)).toEqual([]);
    expect(eddnBodyFinds(body(gg(33), { system: "52 Herculis", body: "52 Herculis 3" }), on, ctx)).toEqual([]);
  });

  it("finds the boxel, not the body: two systems of one boxel are one thing to tell", () => {
    const on = with_({}, { heliumRich: true });
    // Mass code d (123 & 7 = 3): system n adds n << 35.
    const other = String(123n + (5n << 35n));
    const a = eddnBodyFinds(body(gg(33)), on, ctx).find((x) => x.ruleKey === "preset:heliumRich")!;
    const b = eddnBodyFinds(body(gg(31.2), { key: `${other}:3`, systemId64: other, system: "Test Sector AB-C d1-7" }), on, ctx).find(
      (x) => x.ruleKey === "preset:heliumRich",
    )!;
    expect(a.subject).toBe(b.subject);
    expect(a.subject.startsWith("boxel:")).toBe(true);
  });

  it("names the boxel from the system's name, a boxel numbered 0 included", () => {
    expect(boxelNameOf("Eol Prou AB-C d1-23")).toBe("Eol Prou AB-C d1");
    expect(boxelNameOf("Aaesoa AA-A h12")).toBe("Aaesoa AA-A h");
    expect(boxelNameOf("Sol")).toBeNull();
  });
});

describe("a codex entry's finds", () => {
  const entry = (token: string, name: string): EddnCodexFacts => ({
    systemId64: "456",
    system: "Codex System",
    bodyId: 3,
    body: "Codex System 3",
    pos: { x: 0, y: 0, z: 10 },
    token,
    name,
    at: "2026-12-01T11:00:00Z",
    software: "EDDiscovery",
  });
  const english = (t: string) => (t === "$Codex_Ent_Green_Sudarsky_Class_I_Name;" ? "Green Gas Giant" : t.includes("Seed") ? "Roseum Brain Tree" : null);

  it("finds a green gas giant's codex entry, and a K10 anomaly when ticked", () => {
    const green = entry("$Codex_Ent_Green_Sudarsky_Class_I_Name;", "green sudarsky class i");
    expect(eddnCodexFinds(green, ON, { ...ctx, codexName: english })).toEqual([
      expect.objectContaining({ ruleKey: "preset:ggg", why: "Codex: Green Gas Giant", subject: "456:3:$Codex_Ent_Green_Sudarsky_Class_I_Name;", distanceLy: 10 }),
    ]);
    const k10 = entry("$Codex_Ent_L_Phn_Part_Cld_011_Name;", "l phn part cld 011");
    expect(eddnCodexFinds(k10, ON, ctx)).toEqual([]);
    expect(keys(eddnCodexFinds(k10, with_({}, { k10: true }), ctx))).toEqual(["preset:k10"]);
  });

  it("matches his codex rules in the English name, else the token's words", () => {
    const p = with_({ codexRules: [{ id: "brain", name: "", text: "brain tree", on: true }, { id: "seed", name: "Seeds", text: "seed", on: true }, { id: "off", name: "", text: "brain", on: false }] });
    const tree = entry("$Codex_Ent_Seed_Name;", "seed");
    expect(eddnCodexFinds(tree, p, { ...ctx, codexName: english }).map((f) => [f.ruleKey, f.label, f.why])).toEqual([
      ["codex:brain", "brain tree", "Codex: Roseum Brain Tree"],
      ["codex:seed", "Seeds", "Codex: Roseum Brain Tree"],
    ]);
    // With no English name known, the token's words still match.
    expect(keys(eddnCodexFinds(tree, p, ctx))).toEqual(["codex:seed"]);
    expect(eddnCodexFinds(tree, { ...p, on: false }, ctx)).toEqual([]);
  });
});

describe("the hourly cap", () => {
  const find = (rule: string, i: number): EddnFind => ({
    ruleKey: rule,
    label: rule,
    why: "",
    subject: `s${i}`,
    systemId64: "1",
    system: null,
    body: null,
    distanceLy: null,
    at: "",
    software: null,
  });

  it("lets so many an hour through per rule, counts the rest, and tells the count once the hour has closed", () => {
    let t = Date.parse("2026-12-01T10:05:00Z");
    const gate = new EddnFindGate(() => t);
    expect(gate.admit([find("a", 1), find("a", 2), find("b", 1)], 2).pass).toHaveLength(3);
    const third = gate.admit([find("a", 3), find("a", 4)], 2);
    expect(third).toEqual({ pass: [], heldBack: [] });
    t = Date.parse("2026-12-01T11:01:00Z");
    expect(gate.close()).toEqual([{ ruleKey: "a", label: "a", count: 2, hour: "2026-12-01T10" }]);
    expect(gate.close()).toEqual([]);
    expect(gate.admit([find("a", 5)], 2).pass).toHaveLength(1);
  });
});

describe("finds into the bell", () => {
  it("announces each rule's find once, pushes when something was added, and nothing while off", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "edexo-eddn-notices-"));
    try {
      const notices = createNoticesService({ filePath: path.join(dir, "edexo-notices.json") });
      notices.setPrefs({ eddnWatch: { on: true } });
      let pushes = 0;
      const glue = createEddnWatchNotices({ notices, here: () => ({ x: 0, y: 0, z: 0 }), push: () => pushes++ });
      const b = {
        key: "123:7",
        systemId64: "123",
        bodyId: 7,
        system: "Test Sector AB-C d1-2",
        body: "Test Sector AB-C d1-2 7",
        pos: { x: 3, y: 4, z: 0 },
        scan: { planetClass: "Helium gas giant" },
        discovered: false,
        mapped: null,
        footfall: null,
        bio: null,
        geo: null,
        genuses: [],
        species: [],
        firstAt: "2026-12-01T10:00:00Z",
        lastAt: "2026-12-01T10:00:00Z",
        software: "EDMC",
        heardAt: 0,
      };
      glue.onBody(b);
      glue.onBody({ ...b, bio: 2 });
      expect(pushes).toBe(1);
      const list = notices.list().filter((n) => n.kind === "eddn");
      expect(list).toHaveLength(1);
      expect(list[0]).toMatchObject({
        id: "eddn:preset:helium:123:7",
        kind: "eddn",
        title: "Seen on EDDN: Helium gas giants",
        text: "Helium gas giant, Test Sector AB-C d1-2 7, 5 ly from you (uploaded with EDMC)",
        system: "Test Sector AB-C d1-2",
        systemAddress: 123,
        body: "7",
        bodyKey: "123:7",
      });
      notices.setPrefs({ eddnWatch: { on: false } });
      glue.onBody({ ...b, key: "123:8", bodyId: 8 });
      expect(notices.list().filter((n) => n.kind === "eddn")).toHaveLength(1);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("only new discoveries (owner 2026-12-05)", () => {
  it("is off by default and kept when saved", () => {
    expect(DEFAULT_EDDN_WATCH_PREFS.newOnly).toBe(false);
    expect(mergeEddnWatchPrefs(undefined, { newOnly: true }).newOnly).toBe(true);
    expect(mergeEddnWatchPrefs({ ...DEFAULT_EDDN_WATCH_PREFS, newOnly: true }, { newOnly: "yes" }).newOnly).toBe(true);
  });

  it("a body counts only when its scan says nobody had discovered it", () => {
    const p = with_({ newOnly: true });
    const he = { planetClass: "Helium gas giant" };
    expect(keys(eddnBodyFinds(body(he, { discovered: false }), p, ctx))).toEqual(["preset:helium"]);
    expect(eddnBodyFinds(body(he, { discovered: true }), p, ctx)).toEqual([]);
    expect(eddnBodyFinds(body(he, { discovered: null }), p, ctx)).toEqual([]);
    expect(eddnBodyFinds(body(he), p, ctx)).toEqual([]);
    expect(keys(eddnBodyFinds(body(he, { discovered: true }), ON, ctx))).toEqual(["preset:helium"]);
  });

  it("a codex entry waits for a body of its system heard undiscovered, and is dropped after the wait", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "edexo-eddn-new-"));
    try {
      const notices = createNoticesService({ filePath: path.join(dir, "edexo-notices.json") });
      notices.setPrefs({ eddnWatch: { on: true, newOnly: true } });
      let t = Date.parse("2026-12-05T20:00:00Z");
      const glue = createEddnWatchNotices({ notices, here: () => null, push: () => undefined, now: () => t });
      const codex = (sys: string) => ({
        kind: "codex" as const,
        systemId64: sys,
        system: `Sys ${sys}`,
        bodyId: 0,
        body: null,
        pos: null,
        token: "$Codex_Ent_Green_Sudarsky_Class_II_Name;",
        name: "green sudarsky class ii",
        entryId: null,
        category: null,
        subCategory: null,
        region: null,
        at: "2026-12-05T20:00:00Z",
        software: "EDMC",
      });
      const scanned = (sys: string, discovered: boolean | null) => ({
        key: `${sys}:5`,
        systemId64: sys,
        bodyId: 5,
        system: `Sys ${sys}`,
        body: `Sys ${sys} 5`,
        pos: null,
        scan: { planetClass: "Sudarsky class II gas giant" },
        discovered,
        mapped: null,
        footfall: null,
        bio: null,
        geo: null,
        genuses: [],
        species: [],
        firstAt: "2026-12-05T20:00:00Z",
        lastAt: "2026-12-05T20:00:00Z",
        scanAts: ["2026-12-05T20:00:00Z"],
        software: "EDMC",
        heardAt: 0,
      });
      const ggg = () => notices.list().filter((n) => n.kind === "eddn").map((n) => n.system);
      // Codex first, then an undiscovered body of that system: told.
      glue.onCodex(codex("1"));
      expect(ggg()).toEqual([]);
      t += 60_000;
      glue.onBody(scanned("1", false));
      expect(ggg()).toEqual(["Sys 1"]);
      // A body heard undiscovered first: its system's codex entry is told at once.
      glue.onBody(scanned("2", false));
      glue.onCodex(codex("2"));
      expect(ggg().sort()).toEqual(["Sys 1", "Sys 2"]);
      // An already-discovered system: never told.
      glue.onCodex(codex("3"));
      glue.onBody(scanned("3", true));
      // Too late: the undiscovered body comes after the wait.
      glue.onCodex(codex("4"));
      t += 6 * 60_000;
      glue.tick();
      glue.onBody(scanned("4", false));
      expect(ggg().sort()).toEqual(["Sys 1", "Sys 2"]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("only new discoveries: the night review's holes (2026-12-05)", () => {
  const base = (sys: string, over: Record<string, unknown> = {}) => ({
    key: `${sys}:5`,
    systemId64: sys,
    bodyId: 5,
    system: `Sys ${sys}`,
    body: `Sys ${sys} 5`,
    pos: null,
    scan: { planetClass: "Sudarsky class II gas giant" },
    discovered: false as boolean | null,
    mapped: null,
    footfall: null,
    bio: null,
    geo: null,
    genuses: [],
    species: [],
    firstAt: "2026-12-05T20:00:00Z",
    lastAt: "2026-12-05T20:00:00Z",
    scanAts: ["2026-12-05T20:00:00Z"],
    software: "EDMC",
    heardAt: 0,
    ...over,
  });
  const codexAt = (sys: string, token: string) => ({
    kind: "codex" as const,
    systemId64: sys,
    system: `Sys ${sys}`,
    bodyId: 0,
    body: null,
    pos: null,
    token,
    name: token,
    entryId: null,
    category: null,
    subCategory: null,
    region: null,
    at: "2026-12-05T20:00:00Z",
    software: "EDMC",
  });
  const setup = () => {
    const dir = mkdtempSync(path.join(tmpdir(), "edexo-eddn-new2-"));
    const notices = createNoticesService({ filePath: path.join(dir, "edexo-notices.json") });
    notices.setPrefs({ eddnWatch: { on: true, newOnly: true, codexRules: [{ id: "amph", name: "", text: "Amphora", on: true }] } });
    const clock = { t: Date.parse("2026-12-05T20:00:00Z") };
    const glue = createEddnWatchNotices({ notices, here: () => null, push: () => undefined, now: () => clock.t });
    const told = () => notices.list().filter((n) => n.kind === "eddn").map((n) => n.id);
    return { dir, glue, clock, told };
  };

  it("each waiting codex entry has its own five minutes", () => {
    const { dir, glue, clock, told } = setup();
    try {
      glue.onCodex(codexAt("1", "$Codex_Ent_Green_Sudarsky_Class_II_Name;"));
      clock.t += 4 * 60_000;
      glue.onCodex(codexAt("1", "$Codex_Ent_Amphora_Plant_Name;"));
      clock.t += 2 * 60_000;
      glue.onBody(base("1", { lastAt: "2026-12-05T20:06:00Z", scanAts: ["2026-12-05T20:06:00Z"] }));
      expect(told()).toEqual(["eddn:codex:amph:1:0:$Codex_Ent_Amphora_Plant_Name;"]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("a body scanned undiscovered an hour ago does not make its system new for a later codex entry", () => {
    const { dir, glue, told } = setup();
    try {
      glue.onCodex(codexAt("2", "$Codex_Ent_Amphora_Plant_Name;"));
      glue.onBody(base("2", { lastAt: "2026-12-05T20:00:00Z", scanAts: ["2026-12-05T19:00:00Z"], bio: 2 }));
      expect(told()).toEqual([]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("NSP signals nobody has named (owner 2026-12-21)", () => {
  const nsp = (over: Partial<Parameters<typeof eddnNspFinds>[0]> = {}) => ({
    systemId64: "500",
    system: "Myriesly AB-C d1-2",
    pos: { x: -630, y: 116, z: 25563 },
    ring: true,
    at: "2026-12-21T10:00:00Z",
    software: "EDMC",
    ...over,
  });
  const gc = (p: { z: number }) => (p.z > 25000 ? "Galactic Centre" : "Inner Orion Spur");

  it("is off by default; on, one find per system, with the K10 hint in its two regions only", () => {
    expect(DEFAULT_EDDN_WATCH_PREFS.presets.nsp).toBe(false);
    expect(eddnNspFinds(nsp(), ON, ctx)).toEqual([]);
    const p = with_({}, { nsp: true });
    const [f] = eddnNspFinds(nsp(), p, { ...ctx, regionAt: gc });
    expect(f).toMatchObject({ ruleKey: "preset:nsp", subject: "500:nsp", body: null, label: "Notable stellar phenomena nobody has named yet" });
    expect(f!.why).toBe("NSP signal in a planet's ring, not named yet (Galactic Centre: could be a K10, a green gas giant's sign)");
    expect(eddnNspFinds(nsp({ ring: false, pos: { x: 0, y: 0, z: 10 } }), p, { ...ctx, regionAt: gc })[0]!.why).toBe("NSP signal, not named yet");
    // Named already (EDAstro, or the watch heard its codex entry), or out of range: none.
    expect(eddnNspFinds(nsp(), p, { ...ctx, nspKnown: (s) => s === "500" })).toEqual([]);
    expect(eddnNspFinds(nsp(), with_({ maxLy: 1000 }, { nsp: true }), ctx)).toEqual([]);
  });

  it("waits for a codex entry naming it: told only when none came in the wait, once per system", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "edexo-eddn-nsp-"));
    try {
      const notices = createNoticesService({ filePath: path.join(dir, "edexo-notices.json") });
      notices.setPrefs({ eddnWatch: { on: true, presets: { nsp: true } } });
      let t = Date.parse("2026-12-21T10:00:00Z");
      const glue = createEddnWatchNotices({
        notices,
        here: () => null,
        push: () => undefined,
        now: () => t,
        nspKnown: (s) => s === "9",
      });
      const signal = (sys: string) => ({ kind: "nsp" as const, systemId64: sys, system: `Sys ${sys}`, pos: null, ring: false, at: "2026-12-21T10:00:00Z", software: "EDMC" });
      const named = (sys: string) => ({
        kind: "codex" as const,
        systemId64: sys,
        system: `Sys ${sys}`,
        bodyId: null,
        body: null,
        pos: null,
        token: "$Codex_Ent_L_Phn_Part_Orb_006_Name;",
        name: "l phn part orb 006",
        entryId: null,
        category: null,
        subCategory: null,
        region: null,
        at: "2026-12-21T10:02:00Z",
        software: "EDMC",
      });
      const told = () => notices.list().filter((n) => n.kind === "eddn").map((n) => n.system).sort();
      glue.onNsp(signal("1"));
      glue.onNsp(signal("2"));
      glue.onNsp(signal("9")); // EDAstro knows one there
      glue.onCodex(named("2")); // a commander dropped at it
      t += EDDN_NSP_NAME_WAIT_MS - 1;
      glue.tick();
      expect(told()).toEqual([]);
      t += 1;
      glue.tick();
      expect(told()).toEqual(["Sys 1"]);
      // Another arrival in the same systems: nothing new.
      glue.onNsp(signal("1"));
      glue.onNsp(signal("2"));
      t += EDDN_NSP_NAME_WAIT_MS;
      glue.tick();
      expect(told()).toEqual(["Sys 1"]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
