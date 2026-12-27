/**
 * A stop's name nobody knew (server/neutronStops.ts): not asked for again, until Options lets somebody else be asked. A
 * name found once stays found.
 */
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const spansh = vi.hoisted(() => vi.fn());
const edsm = vi.hoisted(() => vi.fn());
vi.mock("../src/server/spanshSystemHydration.js", async (orig) => ({
  ...(await orig<typeof import("../src/server/spanshSystemHydration.js")>()),
  searchSpanshSystemsByName: spansh,
}));
vi.mock("../src/server/edsmSystemHydration.js", async (orig) => ({
  ...(await orig<typeof import("../src/server/edsmSystemHydration.js")>()),
  searchEdsmSystemsByName: edsm,
}));
import { setEdsmLookups } from "../src/server/lookupPolicy.js";
import { remoteStopLookup } from "../src/server/neutronStops.js";

const NAME = "Stuemeae FG-Y d7561";
const found = { starSystem: NAME, systemAddress: 99, x: 1, y: 2, z: 3 };

beforeEach(() => {
  spansh.mockReset().mockResolvedValue({ ok: true, source: "spansh", systems: [] });
  edsm.mockReset().mockResolvedValue({ ok: true, systems: [found] });
});
afterEach(() => setEdsmLookups(true));

it("asks EDSM for a name nobody knew once EDSM may be asked, and keeps what it said", async () => {
  setEdsmLookups(false);
  expect(await remoteStopLookup(NAME)).toEqual([]);
  expect(await remoteStopLookup(NAME)).toEqual([]);
  expect([spansh.mock.calls.length, edsm.mock.calls.length]).toEqual([1, 0]);
  setEdsmLookups(true);
  expect((await remoteStopLookup(NAME)).map((s) => s.addr)).toEqual([99]);
  setEdsmLookups(false);
  expect((await remoteStopLookup(NAME)).map((s) => s.addr)).toEqual([99]);
  expect([spansh.mock.calls.length, edsm.mock.calls.length]).toEqual([2, 1]);
});
