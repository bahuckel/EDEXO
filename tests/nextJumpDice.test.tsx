/**
 * @vitest-environment jsdom
 *
 * The next jump's dice on the HUD (owner 2026-12-10, plan-1.4.6 §89): age, bodies, metallicity and birth mass of the
 * system the Next jump section names, real values first and the dice as the backup ("Real first. Dice backup"), in a
 * 2×2 grid under the route line, off unless chosen in the launcher.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createRoot, type Root } from "react-dom/client";
import { act } from "react";
import { GameStateStore } from "../src/server/gameState.js";
import { nextJumpDice } from "../src/server/nextJumpDice.js";
import { jump } from "../src/client/hud/sections/jump";
import type { HudSnapshot } from "../src/client/hud/types";
import type { NextJumpDiceDTO } from "../src/shared/nextJumpDice.js";
import type { JournalLine } from "../src/shared/types.js";

// A real procedural pair: the name rebuilds this address (mass code d, system 201).
const NAME = "Eorgh Prou KN-A d14-201";
const ADDR = 6914570015099;
const ROOT = process.cwd();
const j = (o: Record<string, unknown>) => o as unknown as JournalLine;

describe("the next jump's dice on the server", () => {
  it("a system not flown: the dice for age, bodies and birth mass, the boxel for metallicity", () => {
    const d = nextJumpDice(new GameStateStore(), ROOT, NAME, ADDR, null);
    expect(d.dice).toBe(true);
    expect(d.age).toMatchObject({ text: "young", from: "dice" });
    // A dice age path has no number: no band (owner 2026-12-11: coloured by where it sits in the galaxy).
    expect(d.age?.band).toBeUndefined();
    expect(d.bodies).toMatchObject({ text: "≈ 11", from: "dice" });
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

  it("a hand-named system has no dice: nothing to show without his own data", () => {
    const d = nextJumpDice(new GameStateStore(), ROOT, "Sol", 10477373803, null);
    expect(d).toMatchObject({ dice: false, age: null, bodies: null, birthMass: null, metal: null });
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
  };

  it("off by default: asks nothing, shows nothing", async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify(answer)));
    vi.stubGlobal("fetch", fetchMock);
    await act(async () => root.render(<>{jump.render(snap(NAME))}</>));
    expect(fetchMock).not.toHaveBeenCalled();
    expect(host.querySelector<HTMLElement>('[data-f="dice"]')!.hidden).toBe(true);
  });

  it("on: asks once for the system and shows four cells, the dice's dimmer", async () => {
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
    // The four cells, and the planetary nebula across both columns (owner 2026-12-11).
    expect(grid.querySelectorAll(".jump__dice-c")).toHaveLength(5);
    expect(grid.querySelector(".jump__dice-c--wide")?.textContent).toContain("Lazurite Nebula");
    expect(grid.textContent).toContain("4,210 My");
    expect(grid.textContent).toContain("1.21 M☉");
    expect(grid.querySelectorAll(".jump__dice-c--dice")).toHaveLength(2);
    // Coloured as on the System card (owner 2026-12-11): each cell with a band carries it; bodies has none.
    expect(grid.querySelector(".jump__dice-c--band-mid")?.textContent).toContain("4,210 My");
    expect(grid.querySelector(".jump__dice-c--band-high")?.textContent).toContain("High metal");
    expect(grid.querySelector(".jump__dice-c--band-highest")?.textContent).toContain("1.21 M☉");
    expect(grid.querySelectorAll('[class*="jump__dice-c--band-"]')).toHaveLength(4);
  });
});
