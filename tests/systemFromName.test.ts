/**
 * A procedural system name placed offline (owner 2026-12-01, docs/plan-01122026-queue.md item 5: "a procedural name
 * given to a planner gets its position from its address, marked ≈"; src/server/systemFromName.ts): the address from
 * the name, the position from the address, else the boxel's centre. Checked against Spansh's addresses and positions.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import path from "node:path";
import { systemFromName } from "../src/server/systemFromName.js";
import { setBoxelLookupSource, setBoxelSectorSource } from "../src/server/boxelPositions.js";
import { loadSectorNames } from "../src/server/expedition.js";
import { fromNameTitle } from "../src/shared/fromNameWords.js";

const cells = new Map<string, readonly [number, number, number] | null>();
beforeEach(() => {
  if (!cells.size)
    for (const [cell, { name }] of loadSectorNames(path.resolve(__dirname, "..")).byCell) {
      const k = name.toLowerCase();
      const [x, y, z] = cell.split(",").map(Number) as [number, number, number];
      cells.set(k, cells.has(k) ? null : [x, y, z]);
    }
  setBoxelSectorSource((s) => cells.get(s.toLowerCase()) ?? null);
  setBoxelLookupSource(null);
});
afterEach(() => setBoxelSectorSource(null));

// Spansh: name, id64, position.
const SPANSH: [string, bigint, [number, number, number]][] = [
  ["Byoomi WP-V d3-4012", 137861345022755n, [-1984.15625, -161.0, 24857.5]],
  ["Phraa Blao ED-Q d6-1", 47018104507n, [10379.875, -237.125, 34111.78125]],
  ["Eembaids EG-Y g12", 827982510n, [5272.46875, 509.28125, 30742.59375]],
  ["Aaesoa AA-A h0", 1734887n, [-15964.15625, -2468.28125, 12998.125]],
  // A boxel numbered 0: no hyphen in the name.
  ["Eol Prou AA-A d0", 8329629955n, [-10296.59375, -1296.84375, 19417.53125]],
];

describe("a procedural name placed from its address", () => {
  it("gives the system's address, whatever the boxel, the hyphen or the letter case", () => {
    for (const [name, id64] of SPANSH) expect(systemFromName(name)?.address, name).toBe(id64);
    expect(systemFromName("  byoomi wp-v d3-4012 ")?.address).toBe(137861345022755n);
  });

  it("puts it where it is: its own predicted place, else the boxel's centre within half the diagonal", () => {
    for (const [name, , real] of SPANSH) {
      const s = systemFromName(name)!;
      const off = Math.hypot(s.pos[0] - real[0], s.pos[1] - real[1], s.pos[2] - real[2]);
      if (s.how === "boxel") expect(off, name).toBeLessThanOrEqual(s.withinLy + 0.01);
      else expect(s.how).toBe("predicted");
      if (s.how === "predicted") expect(off, `${name} ${off}`).toBeLessThan(80);
    }
    // At least the d and e systems are placed exactly (their placements are known).
    const d = systemFromName("Byoomi WP-V d3-4012")!;
    expect(d.how).toBe("predicted");
    expect(d.exact).toBeGreaterThan(0.5);
  });

  it("answers nothing for a catalogue name, an unknown sector or a name with no system number", () => {
    expect(systemFromName("Sol")).toBeNull();
    expect(systemFromName("HIP 12345")).toBeNull();
    expect(systemFromName("Qqqqzzzz AB-C d1-5")).toBeNull();
    expect(systemFromName("Byoomi WP-V d3-")).toBeNull();
  });

  it("says how sure it is", () => {
    expect(fromNameTitle({ how: "predicted", exact: 0.83, withinLy: 0 })).toContain("exact for about 83 % of such systems");
    expect(fromNameTitle({ how: "boxel", exact: null, withinLy: 1109 })).toContain("the boxel's centre (up to 1109 ly off)");
  });
});
