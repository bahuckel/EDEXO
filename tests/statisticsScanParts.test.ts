/**
 * The statistics scan caches one part per journal (UI review P7, 2026-09-29): a line written to the
 * current journal re-reads that file only, and the merged parts must equal a scan from nothing.
 */
import { appendFileSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

/** Journals that cannot be opened now, as one another program holds. */
const held = vi.hoisted(() => new Set<string>());
vi.mock("node:fs", async (original) => {
  const fs = await original<typeof import("node:fs")>();
  const createReadStream = ((p: string, o: never) => {
    if (held.has(String(p))) throw Object.assign(new Error("EBUSY"), { code: "EBUSY" });
    return fs.createReadStream(p, o);
  }) as typeof fs.createReadStream;
  return { ...fs, createReadStream, default: { ...fs, createReadStream } };
});

import { clearStatisticsCache, scanJournalsForStatistics, type JournalScan } from "../src/server/statisticsScan.js";
import { statisticsOf } from "../src/server/statistics.js";
import { sliceStatistics } from "../src/shared/statisticsWindows.js";

const dirs: string[] = [];
afterEach(() => {
  held.clear();
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
  clearStatisticsCache();
});

const line = (o: Record<string, unknown>) => JSON.stringify(o) + "\n";

function journals(): string[] {
  const d = mkdtempSync(join(tmpdir(), "edexo-stats-"));
  dirs.push(d);
  const a = join(d, "Journal.2026-09-01T100000.01.log");
  const b = join(d, "Journal.2026-09-02T100000.01.log");
  const c = join(d, "Journal.2026-09-02T180000.01.log");
  writeFileSync(
    a,
    line({ timestamp: "2026-09-01T10:00:00Z", event: "LoadGame", Credits: 1000 }) +
      line({ timestamp: "2026-09-01T10:05:00Z", event: "CarrierBuy", CarrierID: 7, Callsign: "ABC-123" }) +
      line({ timestamp: "2026-09-01T10:10:00Z", event: "FSDJump" }) +
      line({ timestamp: "2026-09-01T10:20:00Z", event: "SellOrganicData", BioData: [{ Value: 500, Bonus: 0 }] }),
  );
  writeFileSync(
    b,
    line({ timestamp: "2026-09-02T10:00:00Z", event: "CarrierFinance", CarrierID: 7, CarrierBalance: 5e9 }) +
      line({ timestamp: "2026-09-02T10:01:00Z", event: "FSDJump" }),
  );
  writeFileSync(c, line({ timestamp: "2026-09-02T18:00:00Z", event: "FSDJump" }));
  return [a, b, c];
}

const onDay = (scan: JournalScan, day: string) =>
  sliceStatistics(statisticsOf(scan), Date.parse(`${day}T00:00:00Z`), Date.parse(`${day}T24:00:00Z`)).counts;

describe("statistics scan, one cached part per journal", () => {
  it("merges parts into the same scan a cold pass gives, after the current journal grows", async () => {
    const files = journals();
    clearStatisticsCache();
    const first = await scanJournalsForStatistics(files);
    expect(onDay(first, "2026-09-02").jumps).toBe(2);
    expect(first.filesRead).toBe(3);

    appendFileSync(files[2]!, line({ timestamp: "2026-09-02T18:30:00Z", event: "FSDJump" }));
    const warm = await scanJournalsForStatistics(files);
    clearStatisticsCache();
    const cold = await scanJournalsForStatistics(files);
    expect(warm).toEqual(cold);
    expect(onDay(warm, "2026-09-02").jumps).toBe(3);
    expect(warm.sessions.at(-1)).toEqual({ from: "2026-09-02T18:00:00Z", to: "2026-09-02T18:30:00Z" });
  });

  it("reads a journal it could not open again on the next open, and shows the others until then", async () => {
    const files = journals();
    clearStatisticsCache();
    held.add(files[0]!);
    const without = await scanJournalsForStatistics(files);
    expect([without.filesRead, onDay(without, "2026-09-01").jumps, onDay(without, "2026-09-02").jumps]).toEqual([2, 0, 2]);
    held.clear();
    expect(onDay(await scanJournalsForStatistics(files), "2026-09-01").jumps).toBe(1);

    // One that was read before stands in as it was, and catches up afterwards.
    appendFileSync(files[2]!, line({ timestamp: "2026-09-02T18:30:00Z", event: "FSDJump" }));
    held.add(files[2]!);
    expect(onDay(await scanJournalsForStatistics(files), "2026-09-02").jumps).toBe(2);
    held.clear();
    expect(onDay(await scanJournalsForStatistics(files), "2026-09-02").jumps).toBe(3);
  });

  it("finds a first footfall across journals, once per body", async () => {
    const files = journals();
    // `Landable` says nothing: a scan in Horizons has false for a body Odyssey lets you walk on.
    const scan = (BodyID: number, WasFootfalled?: boolean) =>
      line({ timestamp: "2026-09-01T10:30:00Z", event: "Scan", SystemAddress: 1, BodyID, PlanetClass: "Icy body", Landable: false, WasFootfalled });
    const step = (day: number, BodyID: number) =>
      line({ timestamp: `2026-09-0${day}T18:40:00Z`, event: "Disembark", OnPlanet: true, SystemAddress: 1, BodyID });
    // 1: scanned, walked on in the next journal. 2: walked on here and in the next, whose scan still says nobody was.
    // 3: somebody else was there before the step. 4: nothing ever said nobody was.
    appendFileSync(files[0]!, scan(1, false) + scan(2, false) + step(1, 2) + scan(3, false));
    appendFileSync(files[1]!, step(2, 1) + scan(2, false) + step(2, 2) + scan(3, true) + scan(4));
    appendFileSync(files[2]!, step(2, 1) + step(2, 3) + step(2, 4));
    clearStatisticsCache();
    for (let i = 0; i < 2; i++) {
      const all = await scanJournalsForStatistics(files);
      expect([onDay(all, "2026-09-01").footfalls, onDay(all, "2026-09-02").footfalls]).toEqual([1, 1]);
    }
  });

  it("keeps a carrier's callsign from an older journal when a newer one does not state it", async () => {
    const scan = await scanJournalsForStatistics(journals());
    expect(scan.carrierIdentities["7"]).toMatchObject({ carrierId: 7, callsign: "ABC-123" });
  });
});
