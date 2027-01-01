/**
 * @vitest-environment jsdom
 *
 * The next jump's dice on the HUD (owner 2026-12-10, plan-1.4.6 §89): age, bodies, metallicity and birth mass of the
 * system the Next jump section names, real values first and the dice as the backup ("Real first. Dice backup"), in a
 * 2×2 grid under the route line, off unless chosen in the launcher.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createRoot, type Root } from "react-dom/client";
import { act } from "react";
import { GameStateStore } from "../src/server/gameState.js";
import { nextJumpDice } from "../src/server/nextJumpDice.js";
import { setBoxelLookupSource, setBoxelSectorSource } from "../src/server/boxelPositions.js";
import type { BoxelLookupRecord } from "../src/server/boxelLookup.js";
import { boxelStarSet } from "../src/server/boxelStars.js";
import { ageClassLine, BODY_AGE_FACTORS, bodyFactorsByAge } from "../src/shared/systemAgeClass.js";
import { boxelFrame } from "../src/shared/stellarPlacement.js";
import { jump } from "../src/client/hud/sections/jump";
import type { HudSnapshot } from "../src/client/hud/types";
import type { NextJumpDiceDTO } from "../src/shared/nextJumpDice.js";
import type { JournalLine } from "../src/shared/types.js";

// A procedural pair: the name rebuilds this address (mass code d, system 1126).
const NAME = "Dehau CG-V d3-1126";
const ADDR = 38697563000099;
const ROOT = process.cwd();
const j = (o: Record<string, unknown>) => o as unknown as JournalLine;

describe("the next jump's dice on the server", () => {
  it("a system not flown: the dice for age, bodies and birth mass, the boxel for metallicity", () => {
    const d = nextJumpDice(new GameStateStore(), ROOT, NAME, ADDR, null);
    expect(d.dice).toBe(true);
    expect(d.age).toMatchObject({ text: "young", from: "dice" });
    // A dice age path has no number: no band (owner 2026-12-11: coloured by where it sits in the galaxy).
    expect(d.age?.band).toBeUndefined();
    expect(d.bodies).toMatchObject({ text: "≈ 16 · 28 % none", from: "dice" });
    expect(d.bodies!.title).toMatch(/^72 % of such systems have planets, about 16 bodies when they do; the rest hold only their stars/);
    expect(d.birthMass).toMatchObject({ text: "1.21 M☉", from: "dice", band: "high" });
    expect(d.birthMass?.title).toMatch(/Heavier at birth than 8\d % of arrival stars/);
    expect(d.metal?.from).toBe("boxel");
    // A read level carries its band for the HUD grid's colour ("No data" none).
    const levelBand: Record<string, string | undefined> = {
      "Metal-poor": "lowest",
      "Low metal": "low",
      "Average metal": "mid",
      "Metal-rich": "high",
      "Very metal-rich": "highest",
      "No data": undefined,
    };
    expect(Object.keys(levelBand)).toContain(d.metal!.text);
    expect(d.metal!.band).toBe(levelBand[d.metal!.text]);
  });

  it("a system he has flown: his scan's age and his honk's body count come first", () => {
    const s = new GameStateStore();
    s.apply(j({ timestamp: "2026-12-10T10:00:00Z", event: "FSDJump", StarSystem: NAME, SystemAddress: ADDR, StarPos: [0, 0, 0] }));
    s.apply(
      j({ timestamp: "2026-12-10T10:01:00Z", event: "FSSDiscoveryScan", Progress: 0.2, BodyCount: 14, NonBodyCount: 0, SystemName: NAME, SystemAddress: ADDR }),
    );
    s.apply(
      j({
        timestamp: "2026-12-10T10:02:00Z",
        event: "Scan",
        ScanType: "AutoScan",
        StarSystem: NAME,
        SystemAddress: ADDR,
        BodyName: `${NAME} A`,
        BodyID: 0,
        DistanceFromArrivalLS: 0,
        StarType: "K",
        Subclass: 4,
        Luminosity: "V",
        StellarMass: 0.72,
        SurfaceTemperature: 4600,
        Age_MY: 4210,
      }),
    );
    const d = nextJumpDice(s, ROOT, NAME, ADDR, null);
    expect(d.age).toMatchObject({ text: "4,210 My", from: "scan", band: "mid" });
    expect(d.bodies).toMatchObject({ text: "14", from: "honk" });
    // Birth mass stays the dice's: a scan gives the star's mass now, not at its birth.
    expect(d.birthMass?.from).toBe("dice");
  });

  it("the chances of biology and of a valuable world: by the star the game names, then the honk, gone once all is scanned", () => {
    const pct = (c: { text: string } | null | undefined) => Number(/≈ (?:< )?([\d.]+) %/.exec(c?.text ?? "")?.[1]);
    const s = new GameStateStore();
    const plain = nextJumpDice(s, ROOT, NAME, ADDR, null);
    expect(plain.biology).toMatchObject({ from: "dice" });
    expect(plain.biology!.title).not.toContain("main star");
    s.apply(j({ timestamp: "2026-12-10T09:59:00Z", event: "FSDTarget", Name: NAME, SystemAddress: ADDR, StarClass: "TTS" }));
    const named = nextJumpDice(s, ROOT, NAME, ADDR, null);
    expect(named.biology!.title).toContain("(a T Tauri star)");
    expect(pct(named.biology)).toBeLessThan(pct(plain.biology));
    // Honked: a lone star.
    s.apply(j({ timestamp: "2026-12-10T10:00:00Z", event: "FSDJump", StarSystem: NAME, SystemAddress: ADDR, StarPos: [0, 0, 0] }));
    s.apply(j({ timestamp: "2026-12-10T10:01:00Z", event: "FSSDiscoveryScan", Progress: 0.5, BodyCount: 2, NonBodyCount: 0, SystemName: NAME, SystemAddress: ADDR }));
    const honked = nextJumpDice(s, ROOT, NAME, ADDR, null);
    expect(honked.biology!.title).toContain("its honk (2 bodies, 0 rings and belts)");
    expect(honked.tectonicas).toBeNull();
    expect(honked.biology).toMatchObject({ text: "< 1 %", band: "low" });
    // Every body scanned: the system says it itself.
    for (const [id, name] of [[0, `${NAME} A`], [1, `${NAME} B`]] as const)
      s.apply(j({ timestamp: "2026-12-10T10:02:00Z", event: "Scan", ScanType: "Detailed", StarSystem: NAME, SystemAddress: ADDR, BodyName: name, BodyID: id, DistanceFromArrivalLS: id * 900, StarType: "TTS", StellarMass: 0.5, SurfaceTemperature: 3300 }));
    expect(nextJumpDice(s, ROOT, NAME, ADDR, null)).toMatchObject({ biology: null, worlds: null });
  });

  it("a star scanned but not honked: its age moves the bodies, most of all at 200 to 500 My", () => {
    const bodies = (age: number) => {
      const s = new GameStateStore();
      s.apply(j({ timestamp: "2026-12-10T10:00:00Z", event: "FSDJump", StarSystem: NAME, SystemAddress: ADDR, StarPos: [0, 0, 0] }));
      s.apply(j({ timestamp: "2026-12-10T10:02:00Z", event: "Scan", ScanType: "AutoScan", StarSystem: NAME, SystemAddress: ADDR, BodyName: `${NAME} A`, BodyID: 0, DistanceFromArrivalLS: 0, StarType: "F", Subclass: 4, Luminosity: "V", StellarMass: 1.2, SurfaceTemperature: 6400, Age_MY: age }));
      const d = nextJumpDice(s, ROOT, NAME, ADDR, null);
      const [, some, none] = /^≈ (\d+) · (\d+) % none$/.exec(d.bodies!.text)!;
      return { some: Number(some), none: Number(none), title: d.bodies!.title, biology: d.biology!.title };
    };
    const [baby, full, later] = [bodies(30), bodies(300), bodies(6000)];
    expect(baby.some).toBeLessThan(later.some * 0.7);
    expect(baby.none).toBeGreaterThan(later.none);
    expect(full.some).toBeGreaterThan(later.some);
    expect(baby.title).toContain("Very young (about 30 My old by its star's scan)");
    expect(baby.biology).toContain("Very young (about 30 My old by its star's scan)");
    expect(full.title).toContain("systems of 200 to 500 My hold the most bodies");
  });

  it("a system not flown: its age by its dice moves the bodies, as in the Boxels table", () => {
    const golden = JSON.parse(readFileSync(path.join(__dirname, "fixtures", "stellar-class-golden.json"), "utf8")) as { boxels: { kind: string; systems: { address: string }[] }[] };
    const first = Number(golden.boxels.find((b) => b.kind === "low")!.systems[0]!.address);
    const prefix = "Test Sector AA-A d1-";
    const frame = boxelFrame(first)!;
    const steps = new Map<string, number[]>();
    try {
      setBoxelSectorSource(null);
      setBoxelLookupSource(() => ({ systems: { 0: { id64: first } } }) as unknown as BoxelLookupRecord);
      for (let n = 0; n < 400; n++) {
        const address = Number(frame.base | (BigInt(n) << frame.shift));
        const age = boxelStarSet(prefix, n, null, new Map())?.stars.get(n)?.ageClass;
        const d = nextJumpDice(new GameStateStore(), ROOT, prefix + n, address, null);
        if (!age || !ageClassLine(age)) continue;
        expect(d.bodies!.title).toContain(ageClassLine(age));
        const step = age.age == null ? "untold" : bodyFactorsByAge("d", age) === BODY_AGE_FACTORS.d.told[0] ? "bare" : "later";
        steps.set(step, [...(steps.get(step) ?? []), Number(/^≈ (\d+) ·/.exec(d.bodies!.text)![1])]);
      }
    } finally {
      setBoxelLookupSource(null);
    }
    expect(steps.get("later")!.length).toBeGreaterThan(50);
    expect(Math.max(...steps.get("bare")!)).toBeLessThan(Math.min(...steps.get("later")!));
  });

  it("a system not flown: the systems of its boxel he honked move the bodies", () => {
    const frame = boxelFrame(ADDR)!;
    const bodies = (honk: number) => {
      const s = new GameStateStore();
      for (let n = 0; honk && n < 20; n++) {
        const at = Number(frame.base | (BigInt(n) << frame.shift));
        s.apply(j({ timestamp: "2026-12-10T10:00:00Z", event: "FSDJump", StarSystem: `Dehau CG-V d3-${n}`, SystemAddress: at, StarPos: [0, 0, 0] }));
        s.apply(j({ timestamp: "2026-12-10T10:01:00Z", event: "FSSDiscoveryScan", Progress: 0.2, BodyCount: honk, NonBodyCount: 0, SystemName: `Dehau CG-V d3-${n}`, SystemAddress: at }));
      }
      const c = nextJumpDice(s, ROOT, NAME, ADDR, null).bodies!;
      return { some: Number(/^≈ (\d+) ·/.exec(c.text)![1]), title: c.title };
    };
    const [none, bare, full] = [bodies(0), bodies(1), bodies(50)];
    expect(none.title).not.toContain("Sharpened");
    expect(bare.some).toBeLessThan(none.some);
    expect(full.some).toBeGreaterThan(none.some);
    expect(full.title).toMatch(/Sharpened by 20 systems of this boxel whose bodies are known: boxels hold alike \(\+[\d.]+ bodies\)\./);
  });

  it("names Stratum Tectonicas only where one such system in ten or more holds it", () => {
    const s = new GameStateStore();
    s.apply(j({ timestamp: "2026-12-10T09:59:00Z", event: "FSDTarget", Name: NAME, SystemAddress: ADDR, StarClass: "K" }));
    const honk = (BodyCount: number) =>
      s.apply(j({ timestamp: "2026-12-10T10:01:00Z", event: "FSSDiscoveryScan", Progress: 0.1, BodyCount, NonBodyCount: 3, SystemName: NAME, SystemAddress: ADDR }));
    honk(2);
    expect(nextJumpDice(s, ROOT, NAME, ADDR, null).tectonicas).toBeNull();
    honk(30);
    const cell = nextJumpDice(s, ROOT, NAME, ADDR, null).tectonicas!;
    expect(cell).toMatchObject({ from: "dice", band: "high" });
    expect(cell.title).toContain("Stratum Tectonicas");
  });

  it("while he scans, the chance is that of the bodies left, and gone for what he has found", () => {
    const pct = (c: { text: string } | null | undefined) => Number(/≈ ([\d.]+) %/.exec(c?.text ?? "")?.[1]);
    const s = new GameStateStore();
    const at = () => nextJumpDice(s, ROOT, NAME, ADDR, null);
    const scan = (id: number, more: Record<string, unknown>) =>
      s.apply(j({ timestamp: "2026-12-10T10:02:00Z", event: "Scan", ScanType: "Detailed", StarSystem: NAME, SystemAddress: ADDR, BodyName: `${NAME} ${id}`, BodyID: id, DistanceFromArrivalLS: id * 90, ...more }));
    s.apply(j({ timestamp: "2026-12-10T10:00:00Z", event: "FSDJump", StarSystem: NAME, SystemAddress: ADDR, StarPos: [0, 0, 0] }));
    s.apply(j({ timestamp: "2026-12-10T10:01:00Z", event: "FSSDiscoveryScan", Progress: 0.1, BodyCount: 21, NonBodyCount: 3, SystemName: NAME, SystemAddress: ADDR }));
    scan(0, { StarType: "K", StellarMass: 0.7, SurfaceTemperature: 4600 });
    const whole = at();
    expect(whole.biology!.title).not.toContain("bodies scanned");
    for (let id = 1; id <= 10; id++) scan(id, { PlanetClass: "Icy body", Landable: true, AtmosphereType: "None", TerraformState: "" });
    const half = at();
    expect(half.biology!.title).toContain("11 of 21 bodies scanned.");
    expect(pct(half.biology)).toBeLessThan(pct(whole.biology));
    expect(pct(half.worlds)).toBeLessThan(pct(whole.worlds));
    // A water world, and signals on another: nothing left to guess for these.
    scan(11, { PlanetClass: "Water world", Landable: false, AtmosphereType: "Nitrogen", TerraformState: "" });
    expect(at().worlds).toBeNull();
    expect(at().biology).not.toBeNull();
    s.apply(j({ timestamp: "2026-12-10T10:03:00Z", event: "FSSBodySignals", BodyName: `${NAME} 12`, BodyID: 12, SystemAddress: ADDR, Signals: [{ Type: "$SAA_SignalType_Biological;", Type_Localised: "Biological", Count: 2 }] }));
    scan(12, { PlanetClass: "Rocky body", Landable: true, AtmosphereType: "CarbonDioxide", TerraformState: "" });
    expect(at().biology).toBeNull();
  });

  it("a hand-named system has no dice: nothing to show without his own data", () => {
    const d = nextJumpDice(new GameStateStore(), ROOT, "Sol", 10477373803, null);
    expect(d).toMatchObject({ dice: false, age: null, bodies: null, birthMass: null, metal: null, biology: null, worlds: null });
  });
});

describe("the grid on the Next jump HUD", () => {
  let host: HTMLDivElement;
  let root: Root;
  beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
  });
  afterEach(() => {
    act(() => root.unmount());
    host.remove();
    localStorage.removeItem("edexoHudNextDice");
    vi.unstubAllGlobals();
  });
  const snap = (name: string) =>
    ({ jumpTarget: { starSystem: name, systemAddress: ADDR, starClass: "K", at: "", arrived: false, source: "route", likelyFirstFootfall: null } }) as unknown as HudSnapshot;
  const answer: NextJumpDiceDTO = {
    system: NAME,
    dice: true,
    age: { text: "4,210 My", title: "scan", from: "scan", band: "mid" },
    bodies: { text: "≈ 11", title: "dice", from: "dice" },
    metal: { text: "High metal", title: "boxel", from: "boxel", band: "high" },
    birthMass: { text: "1.21 M☉", title: "dice", from: "dice", band: "highest" },
    nebula: { text: "Lazurite Nebula", title: "list", from: "list", band: "highest" },
    biology: { text: "≈ 42 %", title: "odds", from: "dice", band: "high" },
    worlds: { text: "≈ 9.1 %", title: "odds", from: "dice" },
    tectonicas: { text: "≈ 18 %", title: "odds", from: "dice", band: "high" },
  };

  it("off by default: asks nothing, shows nothing", async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify(answer)));
    vi.stubGlobal("fetch", fetchMock);
    await act(async () => root.render(<>{jump.render(snap(NAME))}</>));
    expect(fetchMock).not.toHaveBeenCalled();
    expect(host.querySelector<HTMLElement>('[data-f="dice"]')!.hidden).toBe(true);
  });

  it("keeps showing while the same system is asked again: on arrival, at the honk and with each scan", async () => {
    localStorage.setItem("edexoHudNextDice", "1");
    const name = "Kept AB-C d1-4";
    let release: (() => void)[] = [];
    vi.stubGlobal("fetch", vi.fn(() => new Promise((res) => release.push(() => res(new Response(JSON.stringify(answer)))))));
    const grid = () => host.querySelector<HTMLElement>('[data-f="dice"]')!;
    const draw = (s: HudSnapshot) => act(async () => root.render(<>{jump.render(s)}</>));
    const answered = () =>
      act(async () => {
        for (const r of release.splice(0)) r();
        await new Promise((r) => setTimeout(r, 0));
      });
    await draw(snap(name));
    expect(grid().hidden).toBe(true);
    await answered();
    expect(grid().hidden).toBe(false);
    const here = { ...(snap(name) as unknown as { jumpTarget: object }).jumpTarget, arrived: true };
    for (const found of [null, 0, 4]) {
      await draw({ jumpTarget: here, dScanBodies: found == null ? null : { systemName: name, found, total: 16 } } as unknown as HudSnapshot);
      expect(release).toHaveLength(1);
      expect(grid().hidden).toBe(false);
      await answered();
    }
    // Another system: nothing of the last one's.
    await draw(snap("Other Kept AB-C d1-5"));
    expect(grid().hidden).toBe(true);
    release = [];
  });

  it("on: asks once for the system and shows its cells, the dice's dimmer", async () => {
    localStorage.setItem("edexoHudNextDice", "1");
    const fetchMock = vi.fn(async () => new Response(JSON.stringify(answer)));
    vi.stubGlobal("fetch", fetchMock);
    await act(async () => {
      root.render(<>{jump.render(snap("Other AB-C d1-2"))}</>);
      await new Promise((r) => setTimeout(r, 0));
    });
    await act(async () => {
      root.render(<>{jump.render(snap("Other AB-C d1-2"))}</>);
      await new Promise((r) => setTimeout(r, 0));
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String((fetchMock.mock.calls[0] as unknown as [string])[0])).toContain("/api/hud/next-dice?name=Other%20AB-C%20d1-2");
    const grid = host.querySelector<HTMLElement>('[data-f="dice"]')!;
    expect(grid.hidden).toBe(false);
    // Six cells, then Stratum Tectonicas and the planetary nebula across both columns.
    expect(grid.querySelectorAll(".jump__dice-c")).toHaveLength(8);
    expect(grid.textContent).toContain("Biology ≈ 42 %");
    expect(grid.textContent).toContain("ELW/WW/AW ≈ 9.1 %");
    expect([...grid.querySelectorAll(".jump__dice-c--wide")].map((c) => c.textContent)).toEqual([expect.stringContaining("Stratum Tectonicas"), expect.stringContaining("Lazurite Nebula")]);
    expect(grid.textContent).toContain("4,210 My");
    expect(grid.textContent).toContain("1.21 M☉");
    expect(grid.querySelectorAll(".jump__dice-c--dice")).toHaveLength(5);
    // Coloured as on the System card (owner 2026-12-11): each cell with a band carries it; bodies has none.
    expect(grid.querySelector(".jump__dice-c--band-mid")?.textContent).toContain("4,210 My");
    expect(grid.querySelector(".jump__dice-c--band-high")?.textContent).toContain("High metal");
    expect(grid.querySelector(".jump__dice-c--band-highest")?.textContent).toContain("1.21 M☉");
    expect(grid.querySelectorAll('[class*="jump__dice-c--band-"]')).toHaveLength(6);
  });
});
