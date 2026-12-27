/**
 * EDEXO-API's answers for the fronts EDEXO asked Spansh for (plan-1.4.6 §90a): names as typed, Find Tritium's lists,
 * a system's facts for the next-jump grid. Each turns the service's shape into the one the caller already used.
 */
import { beforeEach, describe, expect, it } from "vitest";
import { EdexoApiClient, type EdexoApiReply } from "../src/server/edexoApiClient.js";
import {
  edexoApiNameHits,
  edexoApiSellers,
  edexoApiSystemFacts,
  edexoApiTritiumRings,
  edexoApiTritiumSellers,
  resetEdexoApiFactsCache,
} from "../src/server/edexoApiReads.js";
import { nextJumpDice } from "../src/server/nextJumpDice.js";
import { edexoApiSystemDump } from "../src/server/edexoApiRemoteSystem.js";

function client(answer: (url: string) => EdexoApiReply, enabled = true) {
  const urls: string[] = [];
  const c = new EdexoApiClient({
    base: "http://api.test",
    isEnabled: () => enabled,
    get: async (url) => {
      urls.push(url);
      return answer(url);
    },
  });
  return { c, urls };
}
const ok = (body: unknown): EdexoApiReply => ({ status: 200, body: JSON.stringify(body) });

beforeEach(() => resetEdexoApiFactsCache());

describe("EDEXO-API reads", () => {
  it("names as typed: 3 characters at least, Spansh's hit shape", async () => {
    const { c, urls } = client(() => ok({ q: "eos a", names: [{ name: "Eos Aowsy AA-A h0", id64: "2588935", x: 1, y: 2, z: 3 }] }));
    expect(await edexoApiNameHits("eo", 25, c)).toBeUndefined();
    expect(urls).toHaveLength(0);
    expect(await edexoApiNameHits("eos a", 25, c)).toEqual([{ systemAddress: 2588935, starSystem: "Eos Aowsy AA-A h0", x: 1, y: 2, z: 3 }]);
    expect(urls[0]).toBe("http://api.test/v1/names/prefix?q=eos%20a&limit=25");
  });

  it("not asked while the service is not answering: the caller goes on to Spansh", async () => {
    const { c, urls } = client(() => ok({}), false);
    expect(await edexoApiNameHits("Sol abc", 25, c)).toBeUndefined();
    expect(await edexoApiTritiumRings({ x: 0, y: 0, z: 0 }, 10, c)).toBeUndefined();
    expect(await edexoApiSystemFacts(10477373803, c)).toBeUndefined();
    expect(urls).toHaveLength(0);
  });

  it("Tritium rings and sellers in Find Tritium's shape", async () => {
    const { c, urls } = client((url) =>
      url.includes("/v1/hotspots")
        ? ok({ type: "Tritium", rings: [{ system: "Sol", id64: "10477373803", x: 0, y: 0, z: 0, bodyId: 9, ring: "5 A Ring", count: 3, distanceLy: 0 }] })
        : ok({
            commodity: "tritium",
            mode: "buy",
            stations: [
              { name: "T4W-0XN", system: "Dryau", type: "FleetCarrier", carrier: true, pads: null, distLs: null, stock: 500, buy: 50000, updated: "2026-12-10T10:00:00.000Z", x: 1, y: 2, z: 3, distanceLy: 12.5 },
              { name: "Abraham Lincoln", system: "Sol", type: "Orbis", carrier: false, pads: [8, 12, 8], distLs: 498, stock: 20, buy: 51000, updated: null, x: 0, y: 0, z: 0, distanceLy: 0 },
            ],
          }),
    );
    expect(await edexoApiTritiumRings({ x: 0, y: 0, z: 0 }, 10, c)).toEqual([
      { system: "Sol", body: "Sol 5", ring: "Sol 5 A Ring", ringType: "", hotspots: 3, distanceLy: 0, distanceLs: null, x: 0, y: 0, z: 0 },
    ]);
    const sellers = await edexoApiTritiumSellers({ x: 0, y: 0, z: 0 }, 30, 10, c);
    expect(sellers?.map((s) => [s.station, s.carrier, s.pad, s.supply, s.price, s.distanceLy])).toEqual([
      ["T4W-0XN", true, "", 500, 50000, 12.5],
      ["Abraham Lincoln", false, "L", 20, 51000, 0],
    ]);
    expect(urls[1]).toContain("/v1/commodity/tritium?mode=buy&x=0&y=0&z=0&r=500&limit=10&carriers=1&maxAgeDays=30&sort=distance");
  });

  it("sellers of several goods in one question, and whether the service knew it", async () => {
    const station = { name: "Abraham Lincoln", system: "Sol", type: "Orbis", carrier: false, pads: [8, 12, 8], distLs: 498, stock: 20, buy: 5100, updated: null, x: 0, y: 0, z: 0, distanceLy: 0 };
    const goods = [{ name: "steel", stock: 20, buy: 5100 }, { name: "titanium", stock: 7, buy: 900 }];
    const now = client(() => ok({ commodity: "steel", also: ["titanium"], mode: "buy", stations: [{ ...station, goods }] }));
    const want = { limit: 100, carriers: false, also: ["titanium", "gold"] };
    expect(await edexoApiSellers("steel", { x: 0, y: 0, z: 0 }, want, now.c)).toMatchObject([{ supply: 20, price: 5100, also: [{ supply: 7, price: 900 }] }]);
    expect(now.urls[0]).toMatch(/&sort=distance&also=titanium,gold$/);
    const before = client(() => ok({ commodity: "steel", mode: "buy", stations: [station] }));
    expect((await edexoApiSellers("steel", { x: 0, y: 0, z: 0 }, want, before.c))![0]).not.toHaveProperty("also");
    await edexoApiSellers("steel", { x: 0, y: 0, z: 0 }, { ...want, also: [] }, before.c);
    expect(before.urls[1]).not.toContain("also");
  });

  it("a system's facts: the main star's age and the honk count, kept a while; they come before Spansh's copy in the grid", async () => {
    const { c, urls } = client(() =>
      ok({
        system: { id64: "10477373803", name: "Sol", bodies: 3, fssBodies: 40 },
        bodies: [
          { bodyId: 0, kind: 1, main: true, age: 4600, type: "G (White-Yellow) Star" },
          { bodyId: 3, kind: 2, main: false, age: null },
        ],
      }),
    );
    const facts = await edexoApiSystemFacts(10477373803, c);
    // The main star's type with its age (the planetary nebula chance reads the two together, owner 2026-12-11).
    expect(facts).toEqual({ age: 4600, bodies: 40, mainStar: "G (White-Yellow) Star" });
    await edexoApiSystemFacts(10477373803, c);
    expect(urls).toHaveLength(1);
    const dto = nextJumpDice(null, ".", "Sol", 10477373803, null, facts);
    expect(dto.age).toMatchObject({ text: "4,600 My", from: "others" });
    expect(dto.age?.title).toContain("EDEXO-API");
    expect(dto.bodies).toMatchObject({ text: "40", from: "others" });
  });

  it("the jump's look-up and the dice's facts share one /v1/system answer (review 2026-12-11 2b.2)", async () => {
    const { c, urls } = client(() =>
      ok({ system: { id64: "77", name: "Shared", bodies: 1, fssBodies: 3 }, bodies: [{ bodyId: 0, kind: 1, main: true, age: 300, type: "K (Yellow-Orange) Star" }] }),
    );
    const [dump, facts] = await Promise.all([edexoApiSystemDump(77, c), edexoApiSystemFacts(77, c)]);
    expect(dump).not.toBeNull();
    expect(facts).toMatchObject({ age: 300, bodies: 3 });
    expect(urls).toEqual(["http://api.test/v1/system/77"]);
  });

  it("scanned bodies with no honk count give no body count (2026-12-10: an arrival star alone read 1)", async () => {
    const { c } = client(() => ok({ system: { id64: "5", name: "X", bodies: 1, fssBodies: null }, bodies: [{ bodyId: 0, kind: 1, main: true, age: 300 }] }));
    expect(await edexoApiSystemFacts(5, c)).toEqual({ age: 300, bodies: null, mainStar: null });
  });

  it("a system the service does not know: null, remembered (no second ask)", async () => {
    const { c, urls } = client(() => ({ status: 404, body: "{}" }));
    expect(await edexoApiSystemFacts(123456789, c)).toBeNull();
    expect(await edexoApiSystemFacts(123456789, c)).toBeNull();
    expect(urls).toHaveLength(1);
  });
});
