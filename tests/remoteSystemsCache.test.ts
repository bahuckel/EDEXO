/** The looked-up systems kept for 30 days (server/remoteSystemsCache.ts): read once, written seldom, one unpacked at a time. */
import { existsSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  cachedRemoteSystem,
  flushRemoteSystemsCache,
  forgetRemoteSystemsCache,
  keepRemoteSystem,
  REMOTE_CACHE_DAYS,
  remoteSystemsCachePath,
} from "../src/server/remoteSystemsCache.js";
import type { RemoteSystemRecord } from "../src/shared/types.js";

const T0 = Date.parse("2026-09-01T00:00:00Z");
const DAY = 86_400_000;
const sys = (systemAddress: number, atMs = T0, starSystem = `Sys ${systemAddress} é`): RemoteSystemRecord =>
  ({ systemAddress, starSystem, coords: { x: 1, y: 2, z: 3 }, fetchedAt: new Date(atMs).toISOString(), sourceUpdatedAt: null, records: [{ bodyId: 1, bodyName: "1" }], bio: [], signalBodyCount: 0, bodyCount: 1 }) as unknown as RemoteSystemRecord;
const file = () => JSON.parse(readFileSync(remoteSystemsCachePath(), "utf8")) as { format: number; systems: RemoteSystemRecord[] };

beforeEach(() => {
  forgetRemoteSystemsCache();
  rmSync(remoteSystemsCachePath(), { force: true });
});
afterEach(() => {
  vi.useRealTimers();
  forgetRemoteSystemsCache();
  rmSync(remoteSystemsCachePath(), { force: true });
});

describe("the looked-up systems", () => {
  it("come back as they were kept, for 30 days", () => {
    keepRemoteSystem(sys(1), T0);
    expect(cachedRemoteSystem(1, T0)).toEqual(sys(1));
    expect(cachedRemoteSystem(1, T0 + REMOTE_CACHE_DAYS * DAY - 1)).toEqual(sys(1));
    expect(cachedRemoteSystem(1, T0 + REMOTE_CACHE_DAYS * DAY)).toBeUndefined();
    expect(cachedRemoteSystem(2, T0)).toBeUndefined();
    keepRemoteSystem(sys(1, T0 + DAY, "Newer"), T0 + DAY);
    expect(cachedRemoteSystem(1, T0 + DAY)!.starSystem).toBe("Newer");
  });

  it("are written once for many, and there after a restart", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    for (let i = 1; i <= 30; i++) keepRemoteSystem(sys(i, T0 + i), T0 + i);
    expect(existsSync(remoteSystemsCachePath())).toBe(false);
    vi.advanceTimersByTime(60_000);
    vi.useRealTimers();
    await vi.waitFor(() => expect(existsSync(remoteSystemsCachePath())).toBe(true));
    expect(file().format).toBe(5);
    // The newest first.
    expect(file().systems.map((s) => s.systemAddress)).toEqual(Array.from({ length: 30 }, (_, i) => 30 - i));
    forgetRemoteSystemsCache();
    expect(cachedRemoteSystem(7, T0 + 99)).toEqual(sys(7, T0 + 7));
  });

  it("are written at the end of the app, and only when there is something new", () => {
    keepRemoteSystem(sys(1), T0);
    flushRemoteSystemsCache();
    expect(file().systems).toEqual([sys(1)]);
    const at = statSync(remoteSystemsCachePath()).mtimeMs;
    flushRemoteSystemsCache();
    expect(statSync(remoteSystemsCachePath()).mtimeMs).toBe(at);
  });

  it("are the newest 400, none older than 30 days", () => {
    keepRemoteSystem(sys(9999, T0 - 31 * DAY), T0);
    for (let i = 1; i <= 405; i++) keepRemoteSystem(sys(i, T0 + i), T0 + i);
    flushRemoteSystemsCache();
    expect(file().systems).toHaveLength(400);
    expect(file().systems.at(-1)!.systemAddress).toBe(6);
    expect(cachedRemoteSystem(5, T0)).toBeUndefined();
  });

  it.each([
    ["no file", null],
    ["a torn file", '{"format":5,"systems":[{"sys'],
    ["an older format", JSON.stringify({ format: 4, systems: [sys(1)] })],
    ["a system without a time", JSON.stringify({ format: 5, systems: [{ ...sys(1), fetchedAt: "" }, null] })],
  ])("are none with %s", (_what, text) => {
    if (text != null) writeFileSync(remoteSystemsCachePath(), text);
    expect(cachedRemoteSystem(1, T0)).toBeUndefined();
  });
});
