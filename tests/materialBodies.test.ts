/**
 * The shopping list's "bodies near you" for raw materials (materialBodies.ts, owner 2026-12-13): Spansh's answer read
 * by the element's share, and the nearest rich bodies picked, with the nearest of all first when it is poorer.
 */
import { describe, expect, it } from "vitest";
import { materialBodiesFrom, pickMaterialBodies, RICH, type MaterialBody } from "../src/server/materialBodies";
import { bodyPart } from "../src/client/engineering/MaterialBodies";

const spansh = (rows: Array<[string, string, number, Record<string, number>]>) => ({
  results: rows.map(([system, name, distance, mats]) => ({
    system_name: system,
    name,
    distance,
    distance_to_arrival: 100,
    system_x: 1,
    system_y: 2,
    system_z: 3,
    materials: Object.entries(mats).map(([n, share]) => ({ name: n, share })),
  })),
});

const b = (body: string, share: number, distanceLy: number): MaterialBody => ({ system: "S", body, share, distanceLy, distanceLs: null, x: null, y: null, z: null });

describe("bodies for a raw material", () => {
  it("reads each body's share of the element, by name in any case, and skips bodies without it", () => {
    const rows = materialBodiesFrom(
      spansh([
        ["Alpha Centauri", "Alpha Centauri B 1", 4.4, { Iron: 35.2, Polonium: 1.02 }],
        ["Sol", "Mercury", 0, { Iron: 23 }],
        ["Luhman 16", "Luhman 16 A 1", 6.5, { polonium: 0.62 }],
      ]),
      "Polonium",
    );
    expect(rows.map((r) => [r.body, r.share, r.distanceLy])).toEqual([
      ["Alpha Centauri B 1", 1.02, 4.4],
      ["Luhman 16 A 1", 0.62, 6.5],
    ]);
    expect(materialBodiesFrom({ error: "x" }, "Polonium")).toEqual([]);
  });

  it("lists the nearest rich bodies, and the nearest of all first when it is poorer", () => {
    const near = [b("poor", 0.3, 2), b("rich far", 1.9, 30), b("rich", 1.6, 9), b("mid", 1.0, 5), b("rich 3", 1.5, 12), b("rich 4", 1.45, 15)];
    const got = pickMaterialBodies(near);
    expect(got.bestShare).toBe(1.9);
    // 0.75 × 1.9 = 1.425: rich, rich 3, rich 4 (nearest three of those at or above it), after the nearest of all.
    expect(got.bodies.map((x) => x.body)).toEqual(["poor", "rich", "rich 3", "rich 4"]);
    expect(RICH).toBe(0.75);
    const nearestRich = pickMaterialBodies([b("a", 2, 1), b("b", 0.1, 3)]);
    expect(nearestRich.bodies.map((x) => x.body)).toEqual(["a"]);
    expect(pickMaterialBodies([])).toEqual({ bodies: [], bestShare: null });
  });

  it("shows a body by its own part of the name", () => {
    expect(bodyPart("Wregoe AB-C d1", "Wregoe AB-C d1 A 2 a")).toBe("A 2 a");
    expect(bodyPart("Sol", "Mercury")).toBe("Mercury");
  });
});

describe("Look again after a jump (review 2026-12-13)", () => {
  it("asks again for elements found from another place, never asked or failed; all of them when none is", async () => {
    const { posKey, toAsk } = await import("../src/client/engineering/MaterialBodies");
    const here = posKey({ x: 10.2, y: -3.6, z: 400.4 });
    expect(here).toBe("10,-4,400");
    expect(posKey(null)).toBe("");
    const found = {
      iron: { bodies: [], bestShare: null, at: here },
      nickel: { bodies: [], bestShare: null, at: "0,0,0" },
      zinc: { bodies: [], bestShare: null, error: "Spansh did not answer", at: here },
    };
    expect(toAsk(["iron", "nickel", "zinc", "tin"], found, here)).toEqual(["nickel", "zinc", "tin"]);
    expect(toAsk(["iron"], found, here)).toEqual(["iron"]);
    expect(toAsk(["iron", "nickel"], found, "0,0,0")).toEqual(["iron"]);
  });
});
