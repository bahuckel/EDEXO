/** The gas giant scanner's receiving side (src/server/giantScans.ts, giantScanFile.ts) and its notices. */
import { appendFileSync, existsSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ExplorationScanRecord } from "../src/shared/types.js";
import { createGiantScans, type GiantScans, type GreenPicture } from "../src/server/giantScans.js";
import { parseDrawnGiant } from "../src/server/giantScanFile.js";
import { pictureNumber } from "../src/server/giantPicture.js";
import { createNoticesService } from "../src/server/notices.js";
import { greenGiantForRecord, greenMarkToAsk } from "../src/server/greenGiants.js";
import { BROWN, GREEN, giantPalette, type Rgb } from "./helpers/giantPalette.js";

const giant = (systemAddress: number, bodyId: number): ExplorationScanRecord => ({
  systemAddress,
  bodyId,
  bodyName: `Test ${systemAddress} ${bodyId}`,
  starSystem: `Test ${systemAddress}`,
  updatedAt: "2026-12-01T00:00:00Z",
  planetClass: "Sudarsky class II gas giant",
  massEM: 634.423096,
  radius: 77225608,
  surfaceTemperature: 260.1234,
  rotationPeriod: 30000,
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
    here: 1 as number | null,
    scans,
    told: [] as GreenPicture[],
    booted: true,
    keepFile,
    session: (name = "one") => writeFileSync(drawnFile, `edexo_hud gas giants\t${name}\n`),
    draw: (b: ExplorationScanRecord, colours: Rgb[] = BROWN, at?: number): void => {
      const hex = Buffer.from(giantPalette(colours)).toString("hex");
      appendFileSync(drawnFile, `${new Date(at ?? r.now).toISOString()}\t${pictureNumber(b.systemAddress, b.bodyId).toString(16).toUpperCase().padStart(8, "0")}\t${hex}\n`);
    },
    /** Lets `ms` go by, then reads. */
    after: (ms: number): void => {
      r.now += ms;
      service.tick();
    },
    make: (timers = false): GiantScans =>
      createGiantScans({
        drawnFile,
        keepFile,
        here: () => r.here,
        booted: () => r.booted,
        scansInSystem: (a) => r.scans.filter((s) => s.systemAddress === a),
        allScans: () => r.scans,
        onGreen: (g) => r.told.push(g),
        now: () => r.now,
        noTimers: !timers,
      }),
  };
  r.session();
  const service = r.make();
  return { r, service };
}

describe("the DLL's lines", () => {
  it("the first line, a cut line and a broken one are no picture", () => {
    const hex = Buffer.from(giantPalette(BROWN)).toString("hex");
    expect(parseDrawnGiant(`2026-12-23T12:00:00.000Z\t0A1B2C3D\t${hex}\r`)).toMatchObject({ at: T0, number: 0x0a1b2c3d });
    expect(parseDrawnGiant("edexo_hud gas giants\tone")).toBeNull();
    expect(parseDrawnGiant(`2026-12-23T12:00:00.000Z\t0A1B2C3D\t${hex.slice(4)}`)).toBeNull();
    expect(parseDrawnGiant(`2026-12-23T12:00:00.000Z\t\t${hex}`)).toBeNull();
    expect(parseDrawnGiant(`2026-12-23T12:00:00.000Z\t0.044147\t${hex}`)).toBeNull(); // a DLL from before the number
    expect(parseDrawnGiant(`2026-12-23T12:00:00.000Z\t0A1B2C3D\t${"zz".repeat(768)}`)).toBeNull();
  });
});

describe("whose body a picture is given to", () => {
  it("the scanned one here, kept with its colours over a restart", () => {
    const [a, b] = [giant(1, 5), giant(1, 6)];
    const { r, service } = rig([a, b]);
    r.draw(a, GREEN);
    r.after(2000);
    expect(service.greenOf("1:5")).toBe("green");
    expect(service.greenOf("1:6")).toBeNull();
    r.draw(b);
    r.after(4000);
    expect(service.greenOf("1:6")).toBe("notGreen");
    expect(r.told.map((g) => g.body?.bodyId)).toEqual([5]);
    const row = r.make().rows().get("1:5")!;
    expect(row).toMatchObject({ body: "Test 1 5", system: "Test 1", green: true, at: "2026-12-23T12:00:00.000Z" });
    expect(row.colours[3]![1]).toBeGreaterThan(200);
  });

  it("waits for a scan that comes after the picture, and tells a green one meanwhile only after a while", () => {
    const { r, service } = rig([]);
    const a = giant(1, 5);
    r.draw(a, GREEN);
    r.after(4000);
    expect(r.told).toEqual([]);
    r.after(20_000);
    expect(r.told.map((g) => g.body)).toEqual([null]);
    r.draw(a, GREEN); // looked at again
    r.after(40_000);
    expect(r.told).toHaveLength(1);
    r.scans.push(a);
    r.after(2000);
    expect(service.greenOf("1:5")).toBe("green");
    expect(r.told.map((g) => g.body?.bodyId)).toEqual([undefined, 5]);
  });

  /** Told apart by nothing but the number: before it, both were named and nothing was kept. */
  it("two alike in every other way, each its own", () => {
    const { r, service } = rig([giant(1, 5), giant(1, 6)]);
    r.draw(r.scans[1]!, GREEN);
    r.draw(r.scans[0]!);
    r.after(2000);
    expect([service.greenOf("1:5"), service.greenOf("1:6")]).toEqual(["notGreen", "green"]);
    expect(r.told.map((g) => g.body?.bodyId)).toEqual([6]);
  });

  it("another system's map, a single giant of it too", () => {
    const { r, service } = rig([giant(1, 5), giant(2, 1), giant(2, 2)]);
    r.draw(r.scans[2]!);
    r.after(2000);
    expect([...service.rows().keys()]).toEqual(["2:2"]);
  });

  it("the map of a system he scanned this session and has left", () => {
    const { r, service } = rig([giant(1, 5)]);
    r.draw(r.scans[0]!);
    r.after(2000);
    r.here = 2;
    r.scans.push(giant(2, 1));
    r.after(2000);
    r.here = 3;
    r.after(2000);
    r.draw(giant(2, 1));
    r.after(2000);
    expect([...service.rows().keys()]).toEqual(["1:5", "2:1"]);
  });

  it("nothing is read before the journals are: the giants drawn meanwhile are not lost", () => {
    const { r, service } = rig([]);
    r.here = null;
    r.booted = false;
    r.draw(giant(2, 1), GREEN);
    r.after(30_000);
    expect(r.told).toEqual([]); // not "among no scans": those are not read yet
    r.scans.push(giant(2, 1));
    r.here = 1;
    r.booted = true;
    r.after(2000);
    expect(r.told.map((g) => g.body?.bodyId)).toEqual([1]);
    expect([...service.rows().keys()]).toEqual(["2:1"]);
  });

  it("a map never scanned gives nothing to a body here", () => {
    const { r, service } = rig([giant(1, 5), giant(1, 6)]);
    for (const id of [5, 6, 7]) r.draw(giant(9, id));
    r.after(4000);
    expect(service.rows().size).toBe(0);
  });

  it("a newer reading that differs takes the older one's place, and is sent anew", () => {
    const a = giant(1, 5);
    const { r, service } = rig([a]);
    r.draw(a);
    r.after(2000);
    service.markSent(new Map([["1:5", []]]));
    r.draw(a, BROWN.map(([x, y, z]): Rgb => [x, y, z + 1])); // rounding: the same
    r.after(2000);
    expect(service.rows().get("1:5")?.sent).toBeDefined();
    r.draw(a, GREEN);
    r.after(2000);
    expect(service.greenOf("1:5")).toBe("green");
    expect(service.rows().get("1:5")?.sent).toBeUndefined();
    expect(r.told).toHaveLength(1);
  });

  it("the colours by body: none known at all, not for this one, and its seven", () => {
    const { r, service } = rig([giant(1, 5)]);
    expect(service.coloursOf("1:5")).toBeUndefined();
    r.draw(r.scans[0]!, GREEN);
    r.after(2000);
    expect(service.coloursOf("1:6")).toBeNull();
    expect(service.coloursOf("1:5")).toEqual(service.rows().get("1:5")!.colours);
  });

  describe("pictures read earlier, from outside", () => {
    const seven = (v: number) => Array.from({ length: 7 }, (): [number, number, number] => [v, v, v]);
    const earlier = (b: ExplorationScanRecord, v: number, at: number, green = false) => ({ at, number: pictureNumber(b.systemAddress, b.bodyId), colours: seven(v), green });

    it("wait for the journals, then go to their bodies, kept with the day they were drawn", () => {
      const { r, service } = rig([giant(1, 5), giant(2, 1)]);
      r.booted = false;
      service.add([earlier(r.scans[0]!, 10, T0 - 86_400_000), earlier(r.scans[1]!, 20, T0 - 3_600_000, true), earlier(giant(9, 9), 30, T0)]);
      r.after(2000);
      expect(service.rows().size).toBe(0);
      r.booted = true;
      r.after(2000);
      expect([...r.make().rows()].map(([k, v]) => [k, v.colours[0]![0], v.green, v.at])).toEqual([
        ["1:5", 10, false, "2026-12-22T12:00:00.000Z"],
        ["2:1", 20, true, "2026-12-23T11:00:00.000Z"],
      ]);
    });

    it("more than may wait: all that have a body are kept", () => {
      const all = Array.from({ length: 1_100 }, (_, i) => giant(i + 1, 1));
      const { r, service } = rig(all);
      service.add(all.map((b) => earlier(b, 10, T0 - 1000)));
      r.after(2000);
      expect(service.rows().size).toBe(1_100);
    });

    it("never in place of a newer one, kept or still waiting", () => {
      const [a, b] = [giant(1, 5), giant(1, 6)];
      const { r, service } = rig([a]);
      r.draw(a, GREEN);
      r.after(2000);
      service.markSent(new Map([["1:5", ["d3d11"]]]));
      r.draw(b, GREEN);
      r.after(2000);
      service.add([earlier(a, 10, T0 - 1000), earlier(b, 10, T0 - 1000)]);
      r.scans.push(b);
      r.after(2000);
      expect([service.greenOf("1:5"), service.greenOf("1:6")]).toEqual(["green", "green"]);
      expect(service.rows().get("1:5")?.sent).toBeDefined();
    });

    it("a broken one is left out", () => {
      const a = giant(1, 5);
      const { r, service } = rig([a]);
      service.add([
        { ...earlier(a, 10, T0), at: NaN },
        { ...earlier(a, 10, T0), colours: seven(10).slice(1) },
        { ...earlier(a, 10, T0), colours: seven(NaN) },
      ]);
      r.after(2000);
      expect(service.rows().size).toBe(0);
    });
  });

  it("a new game session's file is read from its start", () => {
    const [a, b] = [giant(1, 5), giant(1, 6)];
    const { r, service } = rig([a, b]);
    r.draw(a);
    r.after(4000);
    r.session("two");
    r.draw(b);
    r.after(4000);
    expect([...service.rows().keys()]).toEqual(["1:5", "1:6"]);
  });

  it("a line the DLL is still writing is read once it is whole", () => {
    const a = giant(1, 5);
    const { r, service } = rig([a]);
    const file = join(dir, "giant_scans.tsv");
    r.draw(a);
    const whole = readFileSync(file, "utf8");
    writeFileSync(file, whole.slice(0, -700));
    r.after(4000);
    expect(service.rows().size).toBe(0);
    writeFileSync(file, whole);
    r.after(4000);
    expect(service.greenOf("1:5")).toBe("notGreen");
  });

  it("a body only a site or the generator knows is not one he scanned", () => {
    for (const from of [{ edsmHydrated: true }, { isSynthetic: true }]) {
      const a = { ...giant(1, 5), ...from } as ExplorationScanRecord;
      const { r, service } = rig([a]);
      r.draw(a);
      r.after(4000);
      expect(service.rows().size).toBe(0);
    }
  });

  it("what was read a moment before EDEXO closes is kept", () => {
    vi.useFakeTimers({ now: T0 });
    try {
      const a = giant(1, 5);
      const { r } = rig([a]);
      const service = r.make(true);
      r.draw(a);
      r.now += 60_000;
      service.tick();
      expect(service.rows().size).toBe(1);
      expect(existsSync(r.keepFile)).toBe(false); // written a little later, several at once
      service.stop();
      expect([...r.make().rows().keys()]).toEqual(["1:5"]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("a kept file that cannot be read is put aside, not written over", () => {
    const { r } = rig([]);
    writeFileSync(r.keepFile, '{"giants":{"1:5":');
    expect(r.make().rows().size).toBe(0);
    const aside = readdirSync(dir).filter((f) => f.startsWith("edexo-giant-scans") && join(dir, f) !== r.keepFile);
    expect(aside).toHaveLength(1);
    expect(readFileSync(join(dir, aside[0]!), "utf8")).toBe('{"giants":{"1:5":');
  });

  it("keeps what EDEXO-API was told", () => {
    const a = giant(1, 5);
    const { r, service } = rig([a]);
    r.draw(a);
    r.after(4000);
    service.markSent(new Map([["1:5", []]]));
    expect(JSON.parse(readFileSync(r.keepFile, "utf8")).giants["1:5"].sent).toEqual({ sources: [], at: new Date(r.now).toISOString() });
  });

  it("a kept file with broken colours: that giant is read anew, and nothing stops", () => {
    const [a, b] = [giant(1, 5), giant(1, 6)];
    const { r, service } = rig([a, b]);
    for (const g of [a, b]) r.draw(g);
    r.after(4000);
    service.stop();
    const raw = JSON.parse(readFileSync(r.keepFile, "utf8")) as { giants: Record<string, { colours: unknown[] }> };
    raw.giants["1:5"]!.colours[3] = 7;
    writeFileSync(r.keepFile, JSON.stringify(raw));
    expect([...r.make().rows().keys()]).toEqual(["1:6"]);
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
    const a = giant(1, 5);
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
    expect(greenGiantForRecord(a, src)).toMatchObject({ level: "confirmed", sources: ["d3d11"] });
  });

  it("one notice per body, named (d3d11), behind the green gas giants' switch", () => {
    const n = createNoticesService({ filePath: null });
    const a = giant(1, 5);
    const g = { body: a, colours: GREEN, at: "2026-12-23T12:00:00.000Z" };
    expect(n.announceGreenPicture(g)).toBe(true);
    expect(n.announceGreenPicture(g)).toBe(false);
    expect(n.list()[0]).toMatchObject({ id: "ggg-d3d11:1:5", title: "Body 5 - Green Gas Giant (d3d11)", body: "5", bodyKey: "1:5" });
    expect(n.announceGreenPicture({ ...g, body: null })).toBe(true);
    expect(n.announceGreenPicture({ ...g, body: null })).toBe(false);
    n.setPrefs({ notable: { green: false } });
    expect(n.announceGreenPicture({ ...g, body: giant(1, 7) })).toBe(false);
  });
});
