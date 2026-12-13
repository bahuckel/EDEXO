/**
 * The Engineering tab's export for EDSY and Inara (owner 2026-12-13): a journal Loadout read into the tab and written
 * back gives every field EDSY's journal reader takes, as the game wrote it; EDSY's import link decodes to that event
 * the way EDSY decodes it; SLEF has the shape EDSY recognises (header.appName and data.Ship).
 */
import { gunzipSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { engineeringLine, newEngineering } from "../src/shared/engineeringState";
import { loadoutEvent, slefOf, SLEF_APP } from "../src/shared/shipExport";
import { EDSY_IMPORT, edsyImportUrl } from "../src/server/shipLinks";

const T = "2026-12-13T10:00:00Z";
const laser = {
  Slot: "MediumHardpoint1",
  Item: "hpt_pulselaser_gimbal_medium",
  On: true,
  Priority: 1,
  Health: 0.98,
  Value: 33182,
  Engineering: {
    Engineer: "Broo Tarquin",
    EngineerID: 300030,
    BlueprintID: 128673504,
    BlueprintName: "Weapon_Overcharged",
    Level: 3,
    Quality: 0.5,
    Modifiers: [
      { Label: "DamagePerSecond", Value: 12.5, OriginalValue: 10, LessIsGood: 0 },
      { Label: "WeaponMode", ValueStr: "$WeaponMode_Pulse;", ValueStr_Localised: "Pulse" },
    ],
  },
};
const loadout = {
  timestamp: T,
  event: "Loadout",
  Ship: "explorer_nx",
  ShipID: 42,
  ShipName: "Nox Test",
  ShipIdent: "NX-01",
  HullValue: 1000,
  ModulesValue: 500,
  Modules: [
    laser,
    { Slot: "Armour", Item: "explorer_nx_armour_grade1", On: true, Priority: 1, Health: 1 },
    { Slot: "Slot01_Size7", Item: "int_fuelscoop_size7_class5", On: true, Priority: 0, Health: 1, Value: 1000 },
  ],
};

function shipFrom(lo: Record<string, unknown>) {
  const st = newEngineering();
  engineeringLine(st, lo);
  return st.ships[String(lo.ShipID)]!;
}

describe("ship export for EDSY and Inara", () => {
  it("writes the Loadout back with every field EDSY's journal reader takes", () => {
    const lo = loadoutEvent(shipFrom(loadout))!;
    expect(lo).toMatchObject({ event: "Loadout", timestamp: T, Ship: "explorer_nx", ShipID: 42, ShipName: "Nox Test", ShipIdent: "NX-01" });
    const mods = lo.Modules as Record<string, unknown>[];
    expect(mods.map((m) => m.Slot)).toEqual(["MediumHardpoint1", "Armour", "Slot01_Size7"]);
    expect(mods[0]).toEqual({ ...laser, Engineering: { ...laser.Engineering, Modifiers: [laser.Engineering.Modifiers[0], { Label: "WeaponMode", ValueStr: "$WeaponMode_Pulse;" }] } });
    expect(mods[1]).toEqual({ Slot: "Armour", Item: "explorer_nx_armour_grade1", On: true, Priority: 1, Health: 1 });
    expect(mods[2]!.Engineering).toBeUndefined();
  });

  it("gives no event for a ship never boarded", () => {
    const st = newEngineering();
    engineeringLine(st, { timestamp: T, event: "StoredShips", ShipsHere: [{ ShipID: 7, ShipType: "asp", Value: 1 }], ShipsRemote: [] });
    for (const s of Object.values(st.ships)) expect(loadoutEvent(s)).toBeNull();
  });

  it("builds EDSY's import link the way EDSY decodes it", () => {
    const lo = loadoutEvent(shipFrom(loadout))!;
    const url = edsyImportUrl(lo);
    expect(url.startsWith(EDSY_IMPORT)).toBe(true);
    expect(url.slice(EDSY_IMPORT.length)).not.toMatch(/[+/]/);
    // edsy.js importData: decodeURIComponent, base64 (- and _ as + and /), inflate.
    const b64 = decodeURIComponent(url.slice(EDSY_IMPORT.length)).replace(/-/g, "+").replace(/_/g, "/");
    expect(JSON.parse(gunzipSync(Buffer.from(b64, "base64")).toString("utf8"))).toEqual(lo);
  });

  it("writes SLEF as EDSY's export does, one entry per ship with modules", () => {
    const a = shipFrom(loadout);
    const b = shipFrom({ ...loadout, ShipID: 43, ShipName: "Second", Modules: [] });
    const slef = JSON.parse(slefOf([a, b], "1.4.7")) as { header: Record<string, string>; data: Record<string, unknown> }[];
    expect(slef).toHaveLength(1);
    expect(slef[0]!.header).toEqual({ appName: SLEF_APP.appName, appVersion: "1.4.7", appURL: SLEF_APP.appURL });
    // EDSY recognises SLEF by json[0].header.appName and json[0].data.Ship.
    expect(slef[0]!.data.Ship).toBe("explorer_nx");
    // As EDSY's own export (tests/fixtures/edsy-slef-caspian.json): the event name kept, no timestamp.
    expect(slef[0]!.data.event).toBe("Loadout");
    expect(slef[0]!.data.timestamp).toBeUndefined();
    expect((slef[0]!.data.Modules as unknown[]).length).toBe(3);
  });
});
