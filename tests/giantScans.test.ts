/** The gas giant scanner's receiving side (src/server/giantScans.ts, giantScanFile.ts) and its notices. */
import { appendFileSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import type { ExplorationScanRecord } from "../src/shared/types.js";
import { createGiantScans, type GiantScans, type GreenPicture } from "../src/server/giantScans.js";
import { parseDrawnGiant } from "../src/server/giantScanFile.js";
import { flatteningOf } from "../src/server/giantPicture.js";
import { createNoticesService } from "../src/server/notices.js";
import { greenGiantForRecord, greenMarkToAsk } from "../src/server/greenGiants.js";
import { BROWN, GREEN, giantPalette, type Rgb } from "./helpers/giantPalette.js";

const giant = (systemAddress: number, bodyId: number, rotationPeriod: number): ExplorationScanRecord => ({
  systemAddress,
  bodyId,
  bodyName: `Test ${systemAddress} ${bodyId}`,
  starSystem: `Test ${systemAddress}`,
  updatedAt: "2026-12-01T00:00:00Z",
  planetClass: "Sudarsky class II gas giant",
  massEM: 634.423096,
  radius: 77225608,
  surfaceTemperature: 260.1234,
  rotationPeriod,
});

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "edexo-giants-"));
});

const T0 = Date.parse("2026-12-23T12:00:00Z");

/** A game session at T0 in system 1, with its clock, its scans and the DLL's file. */
function rig(scans: ExplorationScanRecord[]) {
  const drawnFile = join(dir, "giant_scans.tsv");
  const keepFile = join(dir, "edexo-giant-scans.json");
  const r = {
    now: T0,
    here: { systemAddress: 1, since: T0 - 60_000 } as { systemAddress: number; since: number } | null,
    scans,
    told: [] as GreenPicture[],
    keepFile,
    session: (name = "one") => writeFileSync(drawnFile, `edexo_hud gas giants\t${name}\n`),
    draw: (b: ExplorationScanRecord, colours: Rgb[] = BROWN, at?: number): void => {
      const hex = Buffer.from(giantPalette(colours)).toString("hex");
      appendFileSync(drawnFile, `${new Date(at ?? r.now).toISOString()}\t${flatteningOf(b)!.toPrecision(9)}\t${hex}\n`);
    },
    /** Lets `ms` go by, then reads. */
    after: (ms: number): void => {
      r.now += ms;
      service.tick();
    },
    make: (): GiantScans =>
      createGiantScans({
        drawnFile,
        keepFile,
        here: () => r.here,
        scansInSystem: (a) => r.scans.filter((s) => s.systemAddress === a),
        allScans: () => r.scans,
        onGreen: (g) => r.told.push(g),
        now: () => r.now,
        noTimers: true,
      }),
  };
  r.session();
  const service = r.make();
  return { r, service };
}

describe("the DLL's lines", () => {
  it("the first line, a cut line and a broken one are no picture", () => {
    const hex = Buffer.from(giantPalette(BROWN)).toString("hex");
    expect(parseDrawnGiant(`2026-12-23T12:00:00.000Z\t0.02\t${hex}\r`)).toMatchObject({ at: T0, flattening: 0.02 });
    expect(parseDrawnGiant("edexo_hud gas giants\tone")).toBeNull();
    expect(parseDrawnGiant(`2026-12-23T12:00:00.000Z\t0.02\t${hex.slice(4)}`)).toBeNull();
    expect(parseDrawnGiant(`2026-12-23T12:00:00.000Z\t\t${hex}`)).toBeNull();
    expect(parseDrawnGiant(`2026-12-23T12:00:00.000Z\t0.02\t${"zz".repeat(768)}`)).toBeNull();
  });
});

describe("whose body a picture is given to", () => {
  it("the scanned one here, kept with its colours over a restart", () => {
    const [a, b] = [giant(1, 5, 30000), giant(1, 6, 41000)];
    const { r, service } = rig([a, b]);
    r.draw(a, GREEN);
    r.after(500);
    expect(service.greenOf("1:5")).toBeNull(); // more of the same map may follow
    r.after(4000);
    expect(service.greenOf("1:5")).toBe("green");
    expect(service.greenOf("1:6")).toBeNull();
    r.draw(b);
    r.after(4000);
    expect(service.greenOf("1:6")).toBe("notGreen");
    expect(r.told.map((g) => g.bodies.map((x) => x.bodyId))).toEqual([[5]]);
    const row = r.make().rows().get("1:5")!;
    expect(row).toMatchObject({ body: "Test 1 5", system: "Test 1", green: true, at: "2026-12-23T12:00:00.000Z" });
    expect(row.colours[3]![1]).toBeGreaterThan(200);
  });

  it("waits for a scan that comes after the picture, and tells a green one meanwhile only after a while", () => {
    const { r, service } = rig([]);
    const a = giant(1, 5, 30000);
    r.draw(a, GREEN);
    r.after(4000);
    expect(r.told).toEqual([]);
    r.after(20_000);
    expect(r.told.map((g) => g.bodies.length)).toEqual([0]);
    r.after(20_000);
    expect(r.told).toHaveLength(1);
    r.scans.push(a);
    r.after(2000);
    expect(service.greenOf("1:5")).toBe("green");
    expect(r.told.map((g) => g.bodies.length)).toEqual([0, 1]);
  });

  it("two that spin alike: both named, nothing kept", () => {
    const { r, service } = rig([giant(1, 5, 30000), giant(1, 6, 30010)]);
    r.draw(r.scans[0]!, GREEN);
    r.after(4000);
    expect(service.rows().size).toBe(0);
    expect(r.told.map((g) => g.bodies.map((b) => b.bodyId))).toEqual([[5, 6]]);
  });

  it("another system's map, by three of its giants", () => {
    const there = [giant(2, 1, 30000), giant(2, 2, 34000), giant(2, 3, 41000), giant(2, 4, 90000)];
    const { r, service } = rig([giant(1, 5, 25000), ...there]);
    for (const b of there) r.draw(b);
    r.after(4000);
    expect([...service.rows().keys()]).toEqual(["2:1", "2:2", "2:3", "2:4"]);
  });

  it("a map never scanned gives nothing to a body here that one of its giants happens to match", () => {
    const { r, service } = rig([giant(1, 5, 30000), giant(1, 6, 36000)]);
    for (const p of [30000, 34000, 41000, 52000]) r.draw(giant(9, 1, p));
    r.after(4000);
    expect(service.rows().size).toBe(0);
  });

  it("not one drawn before the jump here, nor once the commander has left", () => {
    const a = giant(1, 5, 30000);
    const { r, service } = rig([a]);
    r.draw(a, BROWN, r.here!.since - 5000);
    r.after(4000);
    expect(service.rows().size).toBe(0);
    r.scans = [];
    r.draw(a);
    r.after(4000);
    r.here = { systemAddress: 2, since: r.now };
    r.after(2000);
    r.scans = [a, giant(1, 6, 50000)];
    r.here = { systemAddress: 1, since: r.now };
    r.after(2000);
    expect(service.rows().size).toBe(0);
  });

  it("two readings that disagree: neither is kept, the next one decides", () => {
    const a = giant(1, 5, 30000);
    const { r, service } = rig([a]);
    r.draw(a);
    r.after(4000);
    r.draw(a, BROWN.map(([x, y, z]): Rgb => [x, y, z + 20]));
    r.after(4000);
    expect(service.rows().size).toBe(0);
    r.draw(a);
    r.after(4000);
    expect(service.greenOf("1:5")).toBe("notGreen");
  });

  it("a new game session's file is read from its start", () => {
    const [a, b] = [giant(1, 5, 30000), giant(1, 6, 41000)];
    const { r, service } = rig([a, b]);
    r.draw(a);
    r.after(4000);
    r.session("two");
    r.draw(b);
    r.after(4000);
    expect([...service.rows().keys()]).toEqual(["1:5", "1:6"]);
  });

  it("keeps what EDEXO-API was told", () => {
    const a = giant(1, 5, 30000);
    const { r, service } = rig([a]);
    r.draw(a);
    r.after(4000);
    service.markSent(new Map([["1:5", []]]));
    expect(JSON.parse(readFileSync(r.keepFile, "utf8")).giants["1:5"].sent).toEqual({ sources: [], at: new Date(r.now).toISOString() });
  });

  it("a kept file with an unreadable note of what was sent: the giant stays, to be sent again", () => {
    const { r } = rig([]);
    const row = { body: "A", system: "S", colours: BROWN, green: false, at: "2026-12-23T12:00:00.000Z" };
    const sent = { sources: [], at: row.at };
    writeFileSync(r.keepFile, JSON.stringify({ giants: { "1:5": { ...row, sent: { green: true } }, "1:6": { ...row, sent }, "1:7": null } }));
    expect(Object.fromEntries(r.make().rows())).toEqual({ "1:5": row, "1:6": { ...row, sent } });
  });
});

describe("what the rest of EDEXO makes of it", () => {
  it("the verdict and the question read the kept picture", () => {
    const a = giant(1, 5, 30000);
    const { r, service } = rig([a]);
    const src = { greenCodexBodies: new Map<string, string>(), k10Systems: new Set([1]), marks: { get: () => null }, pictures: service };
    expect(greenGiantForRecord(a, src)?.level).toBe("possible");
    expect(greenMarkToAsk(a, null, src)).toBeNull();
    r.draw(a);
    r.after(4000);
    expect(greenGiantForRecord(a, src)).toBeNull();
    expect(greenMarkToAsk(a, null, src)).toBeUndefined();
    r.draw(a, GREEN);
    r.after(4000);
    r.draw(a, GREEN);
    r.after(4000);
    expect(greenGiantForRecord(a, src)).toMatchObject({ level: "confirmed", sources: ["d3d11"] });
  });

  it("one notice per body, named (d3d11), behind the green gas giants' switch", () => {
    const n = createNoticesService({ filePath: null });
    const a = giant(1, 5, 30000);
    const g = { bodies: [a], colours: GREEN, at: "2026-12-23T12:00:00.000Z" };
    expect(n.announceGreenPicture(g)).toBe(true);
    expect(n.announceGreenPicture(g)).toBe(false);
    expect(n.list()[0]).toMatchObject({ id: "ggg-d3d11:1:5", title: "Body 5 - Green Gas Giant (d3d11)", body: "5", bodyKey: "1:5" });
    expect(n.announceGreenPicture({ ...g, bodies: [a, giant(1, 6, 30010)] })).toBe(true);
    expect(n.list()[0]!.title).toBe("Body 5 or Body 6 - Green Gas Giant (d3d11)");
    expect(n.announceGreenPicture({ ...g, bodies: [] })).toBe(true);
    expect(n.announceGreenPicture({ ...g, bodies: [] })).toBe(false);
    n.setPrefs({ notable: { green: false } });
    expect(n.announceGreenPicture({ ...g, bodies: [giant(1, 7, 1)] })).toBe(false);
  });
});
