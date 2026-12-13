/**
 * The Engineering tab's ship picture (owner 2026-12-13: "modules are not set up very well on the picture of the ship"):
 * with a full loadout on every outline no two marks touch, every mark is inside the drawing, the core modules keep their
 * nose-to-tail order, and the Caspian's internals no longer sit on its centre line.
 */
import { describe, expect, it } from "vitest";
import { SHIP_OUTLINES } from "@shared/shipOutlines";
import type { EngModule } from "@shared/engineeringState";
import { halfWidthAt, layoutMarks } from "../src/client/engineering/EngShipOutline";

const mod = (slot: string, item: string, level = 0): EngModule => ({
  slot,
  item,
  on: true,
  priority: 1,
  health: 1,
  value: null,
  engineering: level ? ({ blueprint: "x", level, quality: 1, modifiers: [], engineer: null, effect: null, effectName: null } as never) : null,
});

const CORE = [
  ["Armour", "explorer_nx_armour_grade1"],
  ["Radar", "int_sensors_size8_class4"],
  ["LifeSupport", "int_lifesupport_size5_class4"],
  ["PowerDistributor", "int_powerdistributor_size5_class4"],
  ["PowerPlant", "int_powerplant_size6_class5"],
  ["FrameShiftDrive", "int_hyperdrive_overcharge_size8_class5_overchargebooster_mkii"],
  ["FuelTank", "int_fueltank_size7_class3"],
  ["MainEngines", "int_engine_size7_class5"],
] as const;

/** Core modules, 10 optional internals, and every weapon and utility slot the outline names (or 4 of each where none). */
function fullLoadout(ship: string): EngModule[] {
  const o = SHIP_OUTLINES[ship]!;
  const out = CORE.map(([s, i]) => mod(s, i, s === "FrameShiftDrive" ? 5 : 0));
  for (let n = 1; n <= 10; n++) out.push(mod(`Slot${String(n).padStart(2, "0")}_Size${Math.max(1, 7 - Math.floor(n / 2))}`, "int_shieldgenerator_size5_class2", n % 3 ? 0 : 2));
  const named = Object.keys(o.slots).filter((s) => /Hardpoint\d+$/.test(s));
  const hp = named.length ? named : ["MediumHardpoint1", "MediumHardpoint2", "TinyHardpoint1", "TinyHardpoint2"];
  for (const s of hp) out.push(mod(s, /^Tiny/.test(s) ? "hpt_heatsinklauncher_turret_tiny" : "hpt_pulselaser_fixed_medium"));
  return out;
}

describe("the Engineering ship picture", () => {
  it("lays out a full loadout on every outline with no two marks touching, all inside the drawing", () => {
    const bad: string[] = [];
    for (const ship of Object.keys(SHIP_OUTLINES)) {
      const marks = layoutMarks(SHIP_OUTLINES[ship]!, fullLoadout(ship));
      for (const m of marks) if (m.x < m.r || m.x > 300 - m.r || m.y < m.r || m.y > 360 - m.r) bad.push(`${ship} ${m.slot} outside`);
      for (let i = 0; i < marks.length; i++)
        for (let j = i + 1; j < marks.length; j++) {
          const a = marks[i]!;
          const b = marks[j]!;
          if (Math.hypot(a.x - b.x, a.y - b.y) < a.r + b.r) bad.push(`${ship} ${a.slot} / ${b.slot}`);
        }
    }
    expect(bad).toEqual([]);
  });

  it("keeps the core modules in nose-to-tail order and the internals off the centre line (Caspian Explorer)", () => {
    const marks = layoutMarks(SHIP_OUTLINES.explorer_nx!, fullLoadout("explorer_nx"));
    const y = (slot: string) => marks.find((m) => m.slot === slot)!.y;
    const order = ["Radar", "LifeSupport", "PowerDistributor", "PowerPlant", "FrameShiftDrive", "FuelTank", "MainEngines"].map(y);
    expect(order).toEqual([...order].sort((a, b) => a - b));
    expect(marks.some((m) => m.slot === "Armour")).toBe(false);
    const core = marks.filter((m) => m.group === "core");
    for (const m of marks.filter((x) => x.group === "optional")) {
      const nearest = Math.min(...core.map((c) => Math.hypot(c.x - m.x, c.y - m.y)));
      expect(nearest).toBeGreaterThanOrEqual(m.r + 7);
      expect(Math.abs(m.x - 150)).toBeGreaterThan(12);
    }
    expect(marks.find((m) => m.slot === "FrameShiftDrive")!.grade).toBe(5);
  });

  it("reads the hull's half width from the outline", () => {
    const o = SHIP_OUTLINES.explorer_nx!;
    expect(halfWidthAt(o, 0.5)).toBeCloseTo(0, 0);
    expect(halfWidthAt(o, 50)).toBeCloseTo(36.7, 1);
    expect(halfWidthAt(o, 39)).toBeCloseTo(22.6, 1);
  });
});
