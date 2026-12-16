/**
 * Planetary nebulae (owner 2026-12-11; docs/research-pn-11122026.md): EDAstro's list (known) and the chance a young
 * dead arrival star's age gives (possible), on the System card / HUD facts, the map layer and the route.
 */
import { describe, expect, it } from "vitest";
import { GameStateStore } from "../src/server/gameState.js";
import { nextJumpDice } from "../src/server/nextJumpDice.js";
import { knownPlanetaryNebula } from "../src/server/planetaryNebulae.js";
import { galaxyLayer } from "../src/server/galaxyLayers.js";
import { pnChanceFromAge, pnChanceFromDice, remnantKind, splitNebulaName } from "../src/shared/planetaryNebula.js";
import type { JournalLine } from "../src/shared/types.js";

const ROOT = process.cwd();
const j = (o: Record<string, unknown>) => o as unknown as JournalLine;

describe("the chance by the arrival star's age", () => {
  it("only a young neutron star or black hole of mass code e", () => {
    expect(remnantKind("N")).toBe("N");
    expect(remnantKind("Neutron Star")).toBe("N");
    expect(remnantKind("H")).toBe("H");
    expect(remnantKind("Black Hole")).toBe("H");
    expect(remnantKind("SupermassiveBlackHole")).toBe("H");
    expect(remnantKind("B")).toBeNull();
    expect(pnChanceFromAge("e", "N", 256)).toBe(16.3);
    expect(pnChanceFromAge("e", "H", 256)).toBe(68.7);
    expect(pnChanceFromAge("e", "Black Hole", 312)).toBe(7.9);
    // None past 400 My (0 of 96,586), none under 250, none outside mass code e or around a living star.
    expect(pnChanceFromAge("e", "N", 400)).toBeNull();
    expect(pnChanceFromAge("e", "N", 8128)).toBeNull();
    expect(pnChanceFromAge("e", "N", 132)).toBeNull();
    expect(pnChanceFromAge("d", "N", 256)).toBeNull();
    expect(pnChanceFromAge("e", "B", 256)).toBeNull();
    expect(pnChanceFromAge("e", "N", null)).toBeNull();
  });

  it("a named nebula's own name comes apart from its system", () => {
    expect(splitNebulaName("Aemonz WZ-Y e6771 (Lazurite Nebula)")).toEqual({ system: "Aemonz WZ-Y e6771", label: "Lazurite Nebula" });
    expect(splitNebulaName("Aemonz EQ-Y e1899")).toEqual({ system: "Aemonz EQ-Y e1899", label: null });
  });
});

describe("EDAstro's list", () => {
  it("knows its systems by name, the nebula's own name with them", () => {
    expect(knownPlanetaryNebula(ROOT, "Aemonz EQ-Y e1899")).toEqual({ label: null });
    expect(knownPlanetaryNebula(ROOT, "aemonz wz-y E6771")).toEqual({ label: "Lazurite Nebula" });
    expect(knownPlanetaryNebula(ROOT, "Aemonz EQ-Y e1898")).toBeNull();
    expect(knownPlanetaryNebula(ROOT, "")).toBeNull();
  });

  it("is the galaxy map's Planetary nebulae layer, a named one labelled by its own name", () => {
    const d = galaxyLayer("planetary", undefined, Date.now(), undefined, ROOT);
    expect(d.available).toBe(true);
    expect(d.points.length).toBeGreaterThan(5000);
    const laz = d.points.find((p) => p[3] === "Lazurite Nebula")!;
    expect(laz[5]).toBe("Aemonz WZ-Y e6771");
    expect(galaxyLayer("planetary", undefined, Date.now(), undefined).available).toBe(false);
  });
});

describe("the System card / HUD facts' nebula cell", () => {
  it("a listed system: known, gold", () => {
    const d = nextJumpDice(new GameStateStore(), ROOT, "Aemonz WZ-Y e6771", 0, null);
    expect(d.nebula).toMatchObject({ text: "Lazurite Nebula", from: "list", band: "highest" });
    expect(d.nebula?.title).toContain("EDAstro");
  });

  it("not listed, his scan of a young black hole: the chance its age gives; an old one: none", () => {
    const name = "Aemonz EQ-Y e1898";
    const scan = (age: number) => {
      const s = new GameStateStore();
      s.apply(
        j({
          timestamp: "2026-12-11T10:02:00Z",
          event: "Scan",
          ScanType: "AutoScan",
          StarSystem: name,
          SystemAddress: 12345,
          BodyName: name,
          BodyID: 0,
          DistanceFromArrivalLS: 0,
          StarType: "H",
          StellarMass: 2.7,
          SurfaceTemperature: 0,
          Age_MY: age,
        }),
      );
      return nextJumpDice(s, ROOT, name, 12345, null);
    };
    const young = scan(262);
    expect(young.nebula).toMatchObject({ text: "≈ 58 %", from: "scan", band: "high" });
    expect(young.nebula?.title).toContain("black hole 262 My old");
    expect(scan(9000).nebula).toBeNull();
  });

  it("nothing known of the arrival star: no cell", () => {
    expect(nextJumpDice(new GameStateStore(), ROOT, "Aemonz EQ-Y e1898", 0, null).nebula).toBeNull();
  });
});

describe("mark C: the chance from the dice alone (docs/perf/1.4.8/pn_dice_c.ts)", () => {
  it("only an old system of mass code e born with 5.46 solar masses or more", () => {
    expect(pnChanceFromDice("e", "old", 5.848)).toBe(6.7);
    expect(pnChanceFromDice("e", "old", 5.57)).toBe(3.8);
    expect(pnChanceFromDice("e", "old", 5.52)).toBe(2.8);
    expect(pnChanceFromDice("e", "old", 5.47)).toBe(1.8);
    // None of 1,641 lighter old-path systems, 17 in 162,831 on path A, none of 80,385 young ones.
    expect(pnChanceFromDice("e", "old", 5.45)).toBeNull();
    expect(pnChanceFromDice("e", "A", 5.9)).toBeNull();
    expect(pnChanceFromDice("e", "young", 5.9)).toBeNull();
    expect(pnChanceFromDice("d", "old", 5.9)).toBeNull();
    expect(pnChanceFromDice("e", "old", null)).toBeNull();
  });

  it("a system nobody scanned: its dice's chance, dimmed as a dice value", () => {
    const d = nextJumpDice(new GameStateStore(), ROOT, "Aemonz NI-B e3947", 16953651489604, null);
    expect(d.nebula).toMatchObject({ text: "≈ 6.7 %", from: "dice" });
    expect(d.nebula?.title).toContain("5.85 solar masses");
    expect(d.nebula?.band).toBeUndefined();
    // Path A, or old but born too light: none.
    expect(nextJumpDice(new GameStateStore(), ROOT, "Aemonz RY-S e3-1362", 5851160972132, null).nebula).toBeNull();
    expect(nextJumpDice(new GameStateStore(), ROOT, "Aemonz RD-T e3-16", 70143388516, null).nebula).toBeNull();
  });

  it("a scan that shows a living arrival star, even without its age: none", () => {
    const name = "Aemonz NI-B e3947";
    const s = new GameStateStore();
    s.apply(
      j({
        timestamp: "2026-12-16T10:02:00Z",
        event: "Scan",
        ScanType: "AutoScan",
        StarSystem: name,
        SystemAddress: 16953651489604,
        BodyName: name,
        BodyID: 0,
        DistanceFromArrivalLS: 0,
        StarType: "B",
        StellarMass: 5.1,
        SurfaceTemperature: 15000,
      }),
    );
    expect(nextJumpDice(s, ROOT, name, 16953651489604, null).nebula).toBeNull();
  });
});
