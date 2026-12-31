import { describe, expect, it } from "vitest";
import type { BodyComputed } from "../src/shared/types.js";
import { arrivalOrder } from "../src/server/bodyOrder.js";

function body(key: string, bodyId: number): BodyComputed {
  return { state: { key, bodyId } } as unknown as BodyComputed;
}

const A = body("a", 1);
const B = body("b", 2);
const C = body("c", 3);

describe("arrivalOrder", () => {
  it("takes journal order on a system change, whatever was there before", () => {
    expect(arrivalOrder(["c", "b"], [A, B, C], true)).toEqual(["a", "b", "c"]);
  });

  it("takes journal order from nothing", () => {
    expect(arrivalOrder([], [A, B], false)).toEqual(["a", "b"]);
  });

  /** The whole point: a body scanned mid-system must not shuffle the strip. */
  it("keeps the established order and appends new bodies by bodyId", () => {
    expect(arrivalOrder(["c", "a"], [A, B, C], false)).toEqual(["c", "a", "b"]);
  });

  it("drops bodies that are gone", () => {
    expect(arrivalOrder(["a", "b", "c"], [A, C], false)).toEqual(["a", "c"]);
  });

  it("appends several new bodies in bodyId order, not journal order", () => {
    expect(arrivalOrder(["a"], [C, B, A], false)).toEqual(["a", "b", "c"]);
  });
});
