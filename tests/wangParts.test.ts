/**
 * wang64to32Parts / systemRollsParts (plan 1.4.4 §10a): the system hash on an address split into two 32-bit halves
 * must give exactly what the BigInt form gives, for any 64-bit value and for the addresses the boxel loops build.
 */
import { describe, expect, it } from "vitest";
import { boxelFrame, systemRolls, systemRollsParts, wang64to32, wang64to32Parts } from "../src/shared/stellarPlacement.js";

const halves = (v: bigint): [number, number] => [Number((v >> 32n) & 0xffffffffn), Number(v & 0xffffffffn)];

describe("wang64to32Parts", () => {
  it("matches the BigInt hash on edge values", () => {
    const edges = [0n, 1n, 2n ** 31n, 2n ** 32n - 1n, 2n ** 32n, 2n ** 63n, 2n ** 64n - 1n, 0x5555555555555555n, 0xaaaaaaaaaaaaaaaan];
    for (const v of edges) expect(wang64to32Parts(...halves(v))).toBe(wang64to32(v));
  });

  it("matches the BigInt hash on 200,000 pseudo-random 64-bit values", () => {
    // xorshift64*: the same values every run.
    let x = 0x9e3779b97f4a7c15n;
    for (let i = 0; i < 200_000; i++) {
      x ^= x >> 12n;
      x ^= BigInt.asUintN(64, x << 25n);
      x ^= x >> 27n;
      const v = BigInt.asUintN(64, x * 0x2545f4914f6cdd1dn);
      const [hi, lo] = halves(v);
      if (wang64to32Parts(hi, lo) !== wang64to32(v)) expect({ v: v.toString(), parts: wang64to32Parts(hi, lo) }).toEqual({ v: v.toString(), parts: wang64to32(v) });
    }
  });

  it("gives the same rolls for every system of a mass code d and an e boxel, built as the boxel loop builds them", () => {
    // Real boxel bases: Screakao UT-Z d13 (Spansh's d13-7450 is 255990226244091) and an e boxel's system.
    for (const sample of [255990226244091n, 85050527863291n, 1694098278651n]) {
      const frame = boxelFrame(sample)!;
      expect(["d", "e"]).toContain(frame.code);
      const baseHi = Number(frame.base >> 32n);
      const baseLo = Number(frame.base & 0xffffffffn);
      const shift = Number(frame.shift) - 32;
      for (const n of [0, 1, 2, 77, 1023, 4999, 7450, 20_000]) {
        const address = frame.base | (BigInt(n) << frame.shift);
        expect(systemRollsParts((baseHi | (n << shift)) >>> 0, baseLo, 4)).toEqual(systemRolls(address, 4));
      }
    }
  });
});
