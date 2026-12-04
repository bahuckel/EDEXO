/**
 * The route log (owner 2026-12-04: a route being flown vanished at a middle stop, and nothing said why): every change
 * of the route being flown is one line, and a stop says who stopped it (server/neutronLive.ts).
 */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { createNeutronLive, neutronLiveLogger, type LiveHop } from "../src/server/neutronLive.js";

const hop = (name: string, x: number): LiveHop => ({
  name,
  x,
  y: 0,
  z: 0,
  kind: "waypoint",
  jumps: 1,
  boosted: 0,
  refuel: false,
  scoopLs: null,
  scoopOnWay: false,
  inject: null,
});
const hops = [{ ...hop("Sol", 0), kind: "start" as const, jumps: 0 }, hop("Alpha Centauri", 4), hop("Wolf 359", 8), hop("Ross 128", 11)];

describe("the route log", () => {
  it("tells the start, each stop reached, and who stopped it", () => {
    const lines: string[] = [];
    const live = createNeutronLive({ filePath: null, deliver: () => undefined, log: (l) => lines.push(l) });
    live.start(hops, { name: "Sol", pos: null });
    live.onJump({ name: "Alpha Centauri", pos: null });
    live.stop("Stop: Neutron drawer");
    expect(lines).toEqual([
      "started: 4 hops, Sol to Ross 128, at stop 0",
      "reached stop 1/3 (Alpha Centauri)",
      "stopped at stop 1/3 (Alpha Centauri): Stop: Neutron drawer",
    ]);
  });

  it("tells an arrival, and a route read back at start-up", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "edexo-live-log-"));
    try {
      const filePath = path.join(dir, "edexo-neutron-live.json");
      const lines: string[] = [];
      const a = createNeutronLive({ filePath, deliver: () => undefined, log: (l) => lines.push(l) });
      a.start(hops, { name: "Sol", pos: null });
      a.onJump({ name: "Wolf 359", pos: null });
      createNeutronLive({ filePath, deliver: () => undefined, log: (l) => lines.push(l) });
      expect(lines.at(-1)).toBe("read at start-up: 4 hops, at stop 2 (Wolf 359)");
      a.onJump({ name: "Ross 128", pos: null });
      expect(lines.at(-1)).toBe("arrived: Ross 128 (stop 3)");
      // A file that cannot be read says so.
      writeFileSync(filePath, "{ not json", "utf8");
      createNeutronLive({ filePath, deliver: () => undefined, log: (l) => lines.push(l) });
      expect(lines.at(-1)).toBe("the route's file could not be read at start-up");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("writes a UTC time and one line each, and keeps the newer half past its size", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "edexo-live-log-"));
    try {
      const file = path.join(dir, "edexo-neutron-live.log");
      const log = neutronLiveLogger(file, () => new Date("2026-12-04T05:00:00Z"));
      log("started:\nnot two lines");
      expect(readFileSync(file, "utf8")).toBe("2026-12-04T05:00:00.000Z started: not two lines\n");
      const long = "x".repeat(1000);
      for (let i = 0; i < 400; i++) log(`${i} ${long}`);
      const text = readFileSync(file, "utf8");
      expect(text.length).toBeLessThan(256 * 1024);
      expect(text.endsWith(`399 ${long}\n`)).toBe(true);
      expect(text.startsWith("2026-12-04T05:00:00.000Z ")).toBe(true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
