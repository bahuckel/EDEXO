/**
 * The QR codes of Options › Phone and screens (src/client/qrCode.ts). The codes below, one for each size, were read back
 * exactly by an outside reader when they were written down; a changed module in any of them fails here.
 */
import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { qrMatrix, qrPath } from "../src/client/qrCode";

const link = (n: number) => ("http://192.168.1.20:7111/?k=" + "abcdefghijklmnopqrstuvwxyz0123456789".repeat(8)).slice(0, n);
/** Bytes, modules a side, the code's fingerprint. */
const READ_BACK: [number, number, string][] = [
  [5, 21, "d274be62e2b9b1d4"],
  [20, 25, "29af9935ad5e5967"],
  [40, 29, "0c90f31807b2df08"],
  [60, 33, "9856e29149a61381"],
  [80, 37, "18f5accb71cd68e9"],
  [100, 41, "d2fc932ebafb5ca1"],
  [120, 45, "7c529f3cca26a108"],
  [150, 49, "2c4d4dc47cffd127"],
  [175, 53, "7a726d92462b9011"],
  [205, 57, "106a06a909fdd3d9"],
  [213, 57, "b9e51e9f8a20d077"],
];

describe("qrMatrix", () => {
  it.each(READ_BACK)("draws %i bytes on %i modules as read back", (bytes, size, print) => {
    const m = qrMatrix(link(bytes))!;
    expect([m.length, new Set(m.map((r) => r.length))]).toEqual([size, new Set([size])]);
    const rows = m.map((r) => r.map((on) => (on ? 1 : 0)).join("")).join("\n");
    expect(createHash("sha256").update(rows).digest("hex").slice(0, 16)).toBe(print);
  });

  it("counts bytes, not letters, and gives up past its largest size", () => {
    expect(qrMatrix("ü".repeat(106))).not.toBeNull();
    expect(qrMatrix("ü".repeat(107))).toBeNull();
    expect(qrMatrix(link(214))).toBeNull();
  });
});

describe("qrPath", () => {
  it("covers every dark module once, inside its light edge", () => {
    const m = qrMatrix(link(40))!;
    const drawn = m.map((r) => r.map(() => 0));
    for (const [, x, y, w] of qrPath(m, 4).matchAll(/M(\d+)[ ,](\d+)h(\d+)/g))
      for (let i = 0; i < Number(w); i++) drawn[Number(y) - 4]![Number(x) - 4 + i]! += 1;
    expect(drawn).toEqual(m.map((r) => r.map(Number)));
  });
});
