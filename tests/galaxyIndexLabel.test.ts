/**
 * The galaxy index download says how big it is in systems, not megabytes; and an open map notices when another index took
 * its place.
 */
import { describe, expect, it } from "vitest";
import { sameIndex } from "../src/client/galaxy3d/engineLabels";
import { fmtSystems } from "../src/client/GalaxyIndexDownload";

describe("galaxy index label", () => {
  it("writes counts short", () => {
    expect(fmtSystems(5_337_927)).toBe("5.3 million");
    expect(fmtSystems(10_300)).toBe("10.3k");
    expect(fmtSystems(250_000)).toBe("250k");
    expect(fmtSystems(870)).toBe("870");
  });

  it("a map is drawn again when the names come from an index with another number of systems", () => {
    const drawn = { overviewPoints: 5_337_927, stride: 1 };
    expect(sameIndex(drawn, "5337927")).toBe(true);
    expect(sameIndex(drawn, "5348227")).toBe(false);
    expect(sameIndex({ overviewPoints: Math.ceil(5_337_927 / 16), stride: 16 }, "5337927")).toBe(true); // drawn thinner
    expect(sameIndex(drawn, null)).toBe(true); // a server from before 1.4.10
    expect(sameIndex({ overviewPoints: 0, stride: 1 }, "5337927")).toBe(true); // still loading
  });
});
