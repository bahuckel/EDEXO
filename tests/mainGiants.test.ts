/**
 * Systems whose main star is a giant (src/server/mainGiants.ts; owner 2026-12-05: "do the galaxy index giant file";
 * VY Canis Majoris is a red supergiant).
 */
import { describe, expect, it } from "vitest";
import path from "node:path";
import { loadMainGiants, mainGiantOf, parseMainGiants } from "../src/server/mainGiants.js";
import { starTypeLabel } from "../src/shared/starTypeNames.js";

function file(entries: [bigint, number][]): Buffer {
  const b = Buffer.alloc(12 + entries.length * 9);
  b.write("EDXGNT01", 0, "ascii");
  b.writeUInt32LE(entries.length, 8);
  entries.forEach(([id], i) => b.writeBigUInt64LE(id, 12 + i * 8));
  entries.forEach(([, k], i) => (b[12 + entries.length * 8 + i] = k));
  return b;
}

describe("the main-star giants file", () => {
  it("finds a giant by id64 in any spelling, and nothing for the rest", () => {
    const g = parseMainGiants(file([[5n, 1], [9n, 3], [2n ** 55n + 7n, 7]]));
    expect(mainGiantOf(g, 5)).toBe("M_RedGiant");
    expect(mainGiantOf(g, "9")).toBe("M_RedSuperGiant");
    expect(mainGiantOf(g, 2n ** 55n + 7n)).toBe("G_WhiteSuperGiant");
    expect(mainGiantOf(g, 6n)).toBeNull();
    expect(mainGiantOf(g, null)).toBeNull();
    expect(parseMainGiants(Buffer.from("nope"))).toBeNull();
  });

  it("the shipped file names VY Canis Majoris a red supergiant", () => {
    const g = loadMainGiants(path.resolve("."));
    expect(g?.ids.length).toBeGreaterThan(250_000);
    const t = mainGiantOf(g, 423754022n);
    expect(t).toBe("M_RedSuperGiant");
    expect(starTypeLabel(t!)).toBe("M red supergiant");
  });
});
