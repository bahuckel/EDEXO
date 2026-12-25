/** The nearest hundred of 91,000 (server/firstBy.ts): the same list as sorting them all and cutting it. */
import { describe, expect, it } from "vitest";
import { firstBy } from "../src/server/firstBy.js";

type Item = { d: number; i: number };
const cmp = (a: Item, b: Item) => a.d - b.d;
const take = (items: Item[], limit: number) => {
  const f = firstBy(limit, cmp);
  for (const x of items) f.add(x);
  return f.list();
};

describe("firstBy", () => {
  it("gives what a full sort gives, ties in the order they came", () => {
    let seed = 7;
    const rnd = () => (seed = (seed * 16_807) % 2_147_483_647) / 2_147_483_647;
    for (const n of [0, 1, 5, 40, 41, 3_000])
      // Few different values: many ties.
      for (const values of [6, 1e9]) {
        const items = Array.from({ length: n }, (_, i) => ({ d: Math.floor(rnd() * values), i }));
        for (const limit of [1, 3, 10]) expect(take(items, limit)).toEqual([...items].sort(cmp).slice(0, limit));
      }
  });

  it("gives them all when there are fewer than asked for", () => {
    expect(take([{ d: 2, i: 0 }, { d: 1, i: 1 }], 100).map((x) => x.i)).toEqual([1, 0]);
  });
});
