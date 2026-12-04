/**
 * The Redemption Office in the Carriers and Stations filters (owner 2026-12-04, plan-1.4.5.md §4d: "Redemption office
 * for carriers and stations in filters"). Carriers: EDAstro's key is `voucherredemption` (17,845 of 92,381 carriers in
 * the 2026-12 file). Stations: Spansh lists "Redemption Office" on fleet carriers only (0 of 800,709 stations in the
 * 2026-10-12 dump), so Stations has no such chip. What stays from the attempt: a station file names its services, and a
 * release that can filter by a service the file here cannot is offered as a download (tested with a made-up one).
 */
import { describe, expect, it } from "vitest";
import { CARRIER_SERVICE_OPTIONS, carrierHasServices, parseCarrierServices } from "../src/shared/carrierServices.js";
import { stationsReleaseIsNewer, type StationsStatus } from "../src/server/stationsFile.js";

describe("carriers", () => {
  it("offer the Redemption Office under EDAstro's key", () => {
    const o = CARRIER_SERVICE_OPTIONS.find((x) => x.label === "Redemption Office");
    expect(o?.key).toBe("voucherredemption");
    const row = parseCarrierServices("dock;refuel;voucherredemption;vistagenomics");
    expect(carrierHasServices(row, ["voucherredemption", "vistagenomics"])).toBe(true);
    expect(carrierHasServices(parseCarrierServices("dock;refuel"), ["voucherredemption"])).toBe(false);
  });
});

describe("stations: a release with a service the file here lacks", () => {
  const OLD = ["Refuel", "Repair", "Vista Genomics"];
  const status = (release: StationsStatus["release"], services: string[] | null = OLD): StationsStatus => ({
    present: true,
    stations: 800_709,
    builtAt: "2026-10-13",
    dump: "2026-10-12",
    bytes: 35_863_683,
    downloading: null,
    error: null,
    release,
    services,
  });

  it("is newer, though the dump and the count are the same", () => {
    const rel = { stations: 800_709, dump: "2026-10-12", bytes: 15_600_000, services: [...OLD, "Fleet Carrier Fuel"] };
    expect(stationsReleaseIsNewer(status(rel))).toBe(true);
    expect(stationsReleaseIsNewer(status(rel, [...OLD, "Fleet Carrier Fuel"]))).toBe(false);
  });

  it("is not newer when the release names no services (an older release)", () => {
    expect(stationsReleaseIsNewer(status({ stations: 800_709, dump: "2026-10-12", bytes: 15_572_470 }))).toBe(false);
  });
});
