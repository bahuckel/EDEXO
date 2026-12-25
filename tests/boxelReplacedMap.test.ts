/**
 * Boxels that replace their heavy arrival stars, read from the boxels round one (owner, 2026-11-29: "ship the file
 * and my scans override"; server/boxelReplacedMap.ts, boxel-star-placement-23112026 §3w). The shipped file
 * holds the EDDN year's verdicts; his own boxels' go over them.
 *
 * The boxel fixture is Pyramio BW-C d, where the owner's in-game check (2026-11-29) found the two systems the app
 * called neutron stars by their age to be a K2 pair (150) and a K + M pair (86): small stars in a boxel that
 * replaces its heavy stars, which nobody had scanned a heavy star in. Every system Spansh knows in it (address,
 * position, main star) and the EDDN year's two arrival-star scans, standing in for his own.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  boxelCentreOf,
  clearOwnReplaced,
  loadReplacedTable,
  nearReplaced,
  noteOwnReplaced,
  ownReplaced,
  ownReplacedVersion,
  parseReplacedTable,
  REPLACED_RADIUS_LY,
} from "../src/server/boxelReplacedMap.js";
import { boxelStarSet, setBoxelReplacedSource, type BoxelReplacedSource } from "../src/server/boxelStars.js";
import { setBoxelCatalogueSource, setBoxelLookupSource, setBoxelSectorSource } from "../src/server/boxelPositions.js";
import type { BoxelLookupRecord } from "../src/server/boxelLookup.js";
import type { Vec3 } from "../src/shared/boxelOrder.js";
import { boxelFrame } from "../src/shared/stellarPlacement.js";
import type { ArrivalStarScan } from "../src/shared/stellarClass.js";

// The boxel is in the void cross, whose own rule answers first (heavyStarGap.test.ts has it with this boxel). Off here:
// what the neighbours alone say of it.
vi.mock("../src/shared/heavyStarGap.js", async (original) => ({
  ...(await original<typeof import("../src/shared/heavyStarGap.js")>()),
  starGapOf: () => null,
  inInnerGap: () => false,
}));

const root = path.join(__dirname, "..");

/** The file's format, written the way docs/perf/ggg-study-23112026/forge_replaced_export.py writes it. */
function encode(blocks: { mc: number; boxels: [number, boolean][] }[]): Buffer {
  const meta = Buffer.from(JSON.stringify({ test: true }));
  const parts: Buffer[] = [Buffer.from("EDEXOREP", "latin1"), Buffer.alloc(8)];
  parts[1]!.writeUInt32LE(1, 0);
  parts[1]!.writeUInt32LE(meta.length, 4);
  parts.push(meta);
  for (const { mc, boxels } of blocks) {
    const sorted = [...boxels].sort((a, b) => a[0] - b[0]);
    const head = Buffer.alloc(5);
    head.writeUInt8(mc, 0);
    head.writeUInt32LE(sorted.length, 1);
    const bytes: number[] = [];
    let prev = 0;
    for (const [base] of sorted) {
      let gap = Math.floor(base / 8) - prev;
      prev = Math.floor(base / 8);
      do {
        const b = gap % 128;
        gap = Math.floor(gap / 128);
        bytes.push(gap ? b | 0x80 : b);
      } while (gap);
    }
    const bits = Buffer.alloc(Math.ceil(sorted.length / 8));
    sorted.forEach(([, r], i) => {
      if (r) bits[i >> 3]! |= 1 << (i & 7);
    });
    parts.push(head, Buffer.from(bytes), bits);
  }
  return Buffer.concat(parts);
}

/** The address of a mass code d boxel's system 0 from its place on the d grid (shared/stellarPlacement.ts). */
const dBase = (gx: number, gy: number, gz: number) => {
  const per = 16;
  const [sx, bx, sy, by, sz, bz] = [Math.floor(gx / per), gx % per, Math.floor(gy / per), gy % per, Math.floor(gz / per), gz % per];
  return 3 + 8 * (bz + per * (sz + 128 * (by + per * (sy + 64 * (bx + per * sx)))));
};

describe("the replaced-boxel file", () => {
  it("holds the EDDN year's verdicts for mass codes d and e", () => {
    const t = loadReplacedTable(root)!;
    expect(t.bases.length).toBe(621_739 + 86_563);
    expect(t.replaced.reduce((a, b) => a + b, 0)).toBe(67_374 + 3_879);
    expect(t.meta).toMatchObject({ massCoded: { boxels: 621_739, replaced: 67_374 }, massCodee: { boxels: 86_563 } });
  });

  it("puts each boxel where its address does", () => {
    const t = loadReplacedTable(root)!;
    for (const i of [0, 1, 4_321, 300_000, 577_878, 577_879, t.bases.length - 1]) {
      const f = boxelFrame(BigInt(t.bases[i]!))!;
      const half = f.cubeLy / 2;
      expect([t.centres[i * 3], t.centres[i * 3 + 1], t.centres[i * 3 + 2]], `#${i}`).toEqual([
        f.origin[0] + half,
        f.origin[1] + half,
        f.origin[2] + half,
      ]);
      expect(boxelCentreOf(t.bases[i]!)).toEqual([f.origin[0] + half, f.origin[1] + half, f.origin[2] + half]);
    }
  });

  it("refuses what is not one", () => {
    expect(() => parseReplacedTable(Buffer.from("EDEXOCAT00000000"))).toThrow(/not a boxel-replaced file/);
    const good = encode([{ mc: 3, boxels: [[dBase(10, 10, 10), true]] }]);
    expect(() => parseReplacedTable(good.subarray(0, good.length - 1))).toThrow(/truncated/);
  });
});

describe("a place's share from the boxels round it", () => {
  // A row of mass code d boxels 80 ly apart: three that replace their heavy stars, then three that keep them.
  const row = [0, 1, 2, 3, 4, 5].map((i) => dBase(600 + i, 500, 600));
  const table = parseReplacedTable(encode([{ mc: 3, boxels: row.map((b, i) => [b, i < 3] as [number, boolean]) }]));
  const centre = (i: number): Vec3 => boxelCentreOf(row[i]!);

  it("is the tables' share where no boxel with a verdict is within reach", () => {
    const far: Vec3 = [centre(0)[0], centre(0)[1] + REPLACED_RADIUS_LY + 100, centre(0)[2]];
    for (const r of [nearReplaced(table, far, 0.1), nearReplaced(null, centre(0), 0.1)]) {
      expect(r.witnesses).toBe(0);
      expect(r.share).toBeCloseTo(0.1, 12);
    }
  });

  it("follows the nearest boxels, the boxel's own verdict first", () => {
    const among = nearReplaced(table, centre(0), 0.1);
    expect(among.witnesses).toBe(4); // 0 to 240 ly: four of the row within 300 ly
    expect(among.share).toBeGreaterThan(0.6);
    expect(nearReplaced(table, centre(5), 0.1).share).toBeLessThan(0.1);
    // Left out of its own neighbours (the self-check), the boxel goes by the others.
    expect(nearReplaced(table, centre(2), 0.1, { exclude: row[2] }).witnesses).toBe(5);
  });

  it("takes his own verdict over the file's, and his boxels as neighbours", () => {
    const own = new Map([[row[0]!, { at: centre(0), replaced: false }], [row[1]!, { at: centre(1), replaced: false }]]);
    expect(nearReplaced(table, centre(0), 0.1, { own }).share).toBeLessThan(0.5);
    const lone = new Map([[dBase(900, 500, 900), { at: boxelCentreOf(dBase(900, 500, 900)), replaced: true }]]);
    // One verdict of his own, at the boxel itself (weight 1/40 ly) against the tables' 0.1 (weight 1/80 ly): 0.7.
    const alone = nearReplaced(table, boxelCentreOf(dBase(900, 500, 900)), 0.1, { own: lone });
    expect(alone.witnesses).toBe(1);
    expect(alone.share).toBeCloseTo(0.7, 12);
  });
});

const golden = JSON.parse(readFileSync(path.join(__dirname, "fixtures", "replaced-near-golden.json"), "utf8")) as {
  prefix: string;
  base: string;
  top: number;
  systems: Record<string, [number, number, number, number, string | null]>;
  scans: [number, ArrivalStarScan][];
};
const scans = new Map(golden.scans);
const fileSource = (): BoxelReplacedSource => ({
  share: (at, prior, exclude) => nearReplaced(loadReplacedTable(root), at, prior, { exclude, own: ownReplaced() }),
  note: noteOwnReplaced,
  version: ownReplacedVersion,
});

describe("Pyramio BW-C d, a boxel that replaces its heavy stars with no heavy scan in it", () => {
  beforeEach(() => {
    setBoxelSectorSource(null);
    setBoxelCatalogueSource(null);
    const systems = Object.fromEntries(
      Object.entries(golden.systems).map(([n, [id64, x, y, z, mainStar]]) => [n, { id64, pos: [x, y, z], mainStar }]),
    );
    setBoxelLookupSource(() => ({ prefix: golden.prefix, systems }) as unknown as BoxelLookupRecord);
  });
  afterEach(() => {
    setBoxelReplacedSource(null);
    setBoxelLookupSource(null);
    clearOwnReplaced();
  });

  it("was called neutron stars by their age with the distance tables alone", () => {
    expect(golden.systems["150"]).toBeUndefined();
    expect(golden.systems["86"]).toBeUndefined();
    const set = boxelStarSet(golden.prefix, golden.top, null, scans)!;
    expect(set.window).not.toBeNull();
    expect(set.stars.get(150)).toMatchObject({ stage: "neutron", aged: "base" });
    expect(set.stars.get(86)).toMatchObject({ stage: "neutron", aged: "base" });
  });

  it("is called small stars from the boxels round it, as the game has them", () => {
    setBoxelReplacedSource(fileSource());
    const set = boxelStarSet(golden.prefix, golden.top, null, scans)!;
    for (const n of [150, 86]) {
      const p = set.stars.get(n)!;
      expect(p, `-${n}`).toMatchObject({ stage: "small", aged: "near" });
      expect(p.right).toBeGreaterThanOrEqual(0.6);
    }
  });

  it("goes back to the age's answer where his own scans show the boxels round it keep their stars", () => {
    setBoxelReplacedSource(fileSource());
    const t = loadReplacedTable(root)!;
    const here = boxelCentreOf(Number(golden.base));
    for (let i = 0; i < t.bases.length; i++) {
      const c: Vec3 = [t.centres[i * 3]!, t.centres[i * 3 + 1]!, t.centres[i * 3 + 2]!];
      if (Math.hypot(c[0] - here[0], c[1] - here[1], c[2] - here[2]) <= REPLACED_RADIUS_LY) noteOwnReplaced(t.bases[i]!, c, false);
    }
    const set = boxelStarSet(golden.prefix, golden.top, null, scans)!;
    expect(set.stars.get(150)).toMatchObject({ stage: "neutron", aged: "base" });
  });
});
