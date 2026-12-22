/**
 * Colonize's ship hold from Cargo.json (colonizeStoreSidecars.ts): the SRV's file and a half-written one leave it as it is.
 */
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";
import { loadShipCargoFromDisk } from "../../../src/server/colonize/colonizeStoreSidecars";
import type { ColonizeStore } from "../../../src/server/colonize/colonizeStore";

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), "edexo-cargo-"));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

it("keeps the ship's hold while the file is the SRV's or half written, and empties it when the file is gone", async () => {
  const file = path.join(dir, "Cargo.json");
  const s = {
    journal: { shipCargoByName: new Map(), shipCargoTimestamp: null },
    getJournalDir: () => dir,
    bumpVolatile() {},
  } as unknown as ColonizeStore;
  const cargo = (Vessel: string, Inventory: unknown[]) => JSON.stringify({ timestamp: "2026-12-22T10:00:00Z", event: "Cargo", Vessel, Inventory });

  writeFileSync(file, cargo("Ship", [{ Name: "steel", Count: 700, Stolen: 0 }]));
  await loadShipCargoFromDisk(s);
  expect(s.journal.shipCargoByName.size).toBe(1);

  writeFileSync(file, cargo("SRV", []));
  await loadShipCargoFromDisk(s);
  expect(s.journal.shipCargoByName.size).toBe(1);

  writeFileSync(file, cargo("Ship", []).slice(0, 40));
  await loadShipCargoFromDisk(s);
  expect(s.journal.shipCargoByName.size).toBe(1);

  writeFileSync(file, cargo("Ship", []));
  await loadShipCargoFromDisk(s);
  expect(s.journal.shipCargoByName.size).toBe(0);
});
