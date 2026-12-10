/**
 * The System card's chips stay as they are while a newer ask runs and change only when the answer differs (owner
 * 2026-12-10: the card "gets refreshed on every body scan ... only change it if values change").
 */
import { describe, expect, it } from "vitest";
import { keepIfSame } from "../src/client/SystemMetalChip";

describe("the System card keeps its chips", () => {
  it("the same answer for the same system keeps the very object (nothing redraws)", () => {
    const a = keepIfSame(null, "Sol|1", { age: { text: "4,600 My" } });
    expect(keepIfSame(a, "Sol|1", { age: { text: "4,600 My" } })).toBe(a);
  });

  it("a changed answer or another system replaces it", () => {
    const a = keepIfSame(null, "Sol|1", { bodies: { text: "12" } });
    const b = keepIfSame(a, "Sol|1", { bodies: { text: "40" } });
    expect(b).not.toBe(a);
    expect(b.value).toEqual({ bodies: { text: "40" } });
    expect(keepIfSame(b, "Achenar|2", { bodies: { text: "40" } }).sys).toBe("Achenar|2");
  });
});
