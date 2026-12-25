/** Which of the commander's colonies a site is in (shared/colonize/ownColony.ts). */
import { describe, expect, it } from "vitest";
import { colonyOf } from "../../src/shared/colonize/ownColony";

const colonies = [
  { name: "Synuefue KI-E b4-9", systemAddress: 20429682779169, claimedAt: "2026-05-01T12:00:00Z" },
  { name: "Col 173 Sector DR-C c13-20", systemAddress: 5577384137210, claimedAt: "2025-09-01T12:00:00Z" },
];

describe("colonyOf", () => {
  it("matches by system address, else by name in any case, else none", () => {
    expect(colonyOf({ starSystem: "renamed?", systemAddress: 20429682779169 }, colonies)?.name).toBe("Synuefue KI-E b4-9");
    expect(colonyOf({ starSystem: "col 173 sector dr-c c13-20", systemAddress: null }, colonies)?.systemAddress).toBe(5577384137210);
    expect(colonyOf({ starSystem: "Col 173 Sector AK-W b16-5", systemAddress: 99 }, colonies)).toBeNull();
    expect(colonyOf({ starSystem: null, systemAddress: null }, colonies)).toBeNull();
    expect(colonyOf({ starSystem: "Synuefue KI-E b4-9", systemAddress: 1 }, [])).toBeNull();
  });
});
