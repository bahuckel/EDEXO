import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { loadEngStations, nearestEngStations } from "../src/server/engineeringStations.js";
import { engineeringLine, newEngineering } from "../src/shared/engineeringState.js";

const FIELDS = ["name", "system", "x", "y", "z", "marketId", "type", "pad", "ls", "primary", "secondary", "kind", "updated", "state"];
const row = (name: string, x: number, marketId: number, pad: string, kind: string) => [name, `${name} sys`, x, 0, 0, marketId, "Outpost", pad, 100, "", "", kind, "2026-10-12", "DamagedHuman"];

describe("nearest trader / broker of a kind (server/engineeringStations.ts)", () => {
  it("reads the file, filters by kind and pad, nearest first, and lets the commander's own word win", async () => {
    const dir = mkdtempSync(path.join(tmpdir(), "edexo-engst-"));
    try {
      const file = path.join(dir, "stations.json");
      writeFileSync(
        file,
        JSON.stringify({
          format: 1,
          source: { dumpDate: "2026-10-12" },
          fields: FIELDS,
          traders: [row("Far", 50, 1, "L", "encoded"), row("Near", 5, 2, "M", "encoded"), row("Raw", 1, 3, "L", "raw"), row("Small", 2, 4, "S", "encoded")],
          brokers: [row("Broker", 3, 9, "L", "human")],
          engineerSystems: { "6681123623626": [10, 20, 30, "Deciat"] },
        }),
      );
      const data = await loadEngStations(file);
      const from = { x: 0, y: 0, z: 0 };
      expect(nearestEngStations(data, { what: "trader", kind: "encoded", from }).map((s) => s.name)).toEqual(["Small", "Near", "Far"]);
      expect(nearestEngStations(data, { what: "trader", kind: "encoded", from, pad: "L" }).map((s) => s.name)).toEqual(["Far"]);
      // The commander traded at "Raw" and the game said manufactured: that beats the economy rule.
      const own = nearestEngStations(data, { what: "trader", kind: "manufactured", from, known: { "3": "manufactured" } });
      expect(own).toMatchObject([{ name: "Raw", kind: "manufactured", kindConfirmed: true, distanceLy: 1 }]);
      // The file calls them all damaged: Spansh keeps that long after the repair, so it is not taken.
      expect(nearestEngStations(data, { what: "broker", kind: null, from })[0]).toMatchObject({ name: "Broker", kindConfirmed: false, state: null });
      expect(data.engineerSystems["6681123623626"]).toEqual({ x: 10, y: 20, z: 30, system: "Deciat" });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("keeps the kind the game named at each market and the broker items unlocked", () => {
    const st = newEngineering();
    const T = "2026-12-13T10:00:00Z";
    engineeringLine(st, { timestamp: T, event: "MaterialTrade", MarketID: 3229660928, TraderType: "manufactured", Paid: {}, Received: {} });
    engineeringLine(st, {
      timestamp: T,
      event: "TechnologyBroker",
      BrokerType: "human",
      MarketID: 3227493632,
      ItemsUnlocked: [{ Name: "Int_CorrosionProofCargoRack_Size4_Class1", Name_Localised: "Corrosion Resistant Cargo Rack" }],
      Commodities: [],
      Materials: [],
    });
    expect(st.traderKinds).toEqual({ "3229660928": "manufactured" });
    expect(st.brokerKinds).toEqual({ "3227493632": "human" });
    expect(st.brokerUnlocked).toEqual({ int_corrosionproofcargorack_size4_class1: T });
    // The same trade again changes nothing.
    expect(engineeringLine(st, { timestamp: T, event: "MaterialTrade", MarketID: 3229660928, TraderType: "manufactured" })).toBe(false);
  });
});
