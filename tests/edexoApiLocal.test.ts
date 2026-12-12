/**
 * The owner's EDEXO-API on this PC (owner 2026-12-10: "When I ask, the API should be able to run on this PC ... my PC
 * only, others get the coming soon mark"): his exe watches 127.0.0.1:8790; while it answers EDEXO-API is on and every
 * call goes there, when it stops it is "coming soon" again.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { watchOwnerLocalEdexoApi, watchPublicEdexoApi } from "../src/server/edexoApiLocal.js";
import { EDEXO_API_URL, edexoApiAvailable, edexoApiCanSend, edexoApiUrl, OWNER_LOCAL_EDEXO_API, setOwnerLocalEdexoApi } from "../src/server/edexoApiUploader.js";
import { EdexoApiClient } from "../src/server/edexoApiClient.js";

afterEach(() => {
  setOwnerLocalEdexoApi(false);
  vi.unstubAllEnvs();
});

describe("the public EDEXO-API after an outage (owner 2026-12-12)", () => {
  it("is asked again within 2 minutes while it is not answering, then every 30 once it is back", async () => {
    vi.useFakeTimers();
    try {
      let up = false;
      let asked = 0;
      const w = watchPublicEdexoApi({ probe: async () => (asked++, up), log: () => undefined });
      await vi.advanceTimersByTimeAsync(0);
      expect(asked).toBe(1);
      await vi.advanceTimersByTimeAsync(2 * 60_000);
      expect(asked).toBe(2);
      up = true;
      await vi.advanceTimersByTimeAsync(2 * 60_000);
      expect(asked).toBe(3);
      await vi.advanceTimersByTimeAsync(10 * 60_000);
      expect(asked).toBe(3); // back up: the 30-minute rhythm
      await vi.advanceTimersByTimeAsync(20 * 60_000);
      expect(asked).toBe(4);
      w.stop();
    } finally {
      vi.useRealTimers();
    }
  });

  it("events may still be queued for it while it is not answering ('sending data - everywhere')", () => {
    vi.stubEnv("EDEXO_API_URL", "");
    expect(edexoApiAvailable()).toBe(false);
    expect(edexoApiCanSend()).toBe(true);
  });
});

describe("the owner's local EDEXO-API", () => {
  it("is on, and asked, only while it answers", async () => {
    vi.stubEnv("EDEXO_API_URL", "");
    let up = true;
    const asked: string[] = [];
    const changes: boolean[] = [];
    const w = watchOwnerLocalEdexoApi({
      probe: async (url) => (asked.push(url), up),
      onChange: (u) => changes.push(u),
      everyMs: 3_600_000,
      log: () => undefined,
    });
    expect(await w.check()).toBe(true);
    expect(asked[0]).toBe(`${OWNER_LOCAL_EDEXO_API}/v1/health`);
    expect(edexoApiAvailable()).toBe(true);
    expect(edexoApiUrl()).toBe(OWNER_LOCAL_EDEXO_API);

    // A reader made before it came up asks it too: the address is looked up per call.
    const got: string[] = [];
    const client = new EdexoApiClient({ get: async (url) => (got.push(url), { status: 404, body: "" }), isEnabled: () => true });
    await client.getJson("/v1/system/1");
    expect(got).toEqual([`${OWNER_LOCAL_EDEXO_API}/v1/system/1`]);

    up = false;
    expect(await w.check()).toBe(false);
    expect(edexoApiAvailable()).toBe(false);
    expect(edexoApiUrl()).toBe(EDEXO_API_URL);
    expect(changes).toEqual([true, false]);
    w.stop();
  });

  it("an address set by hand (EDEXO_API_URL) wins over the local one", async () => {
    vi.stubEnv("EDEXO_API_URL", "http://api.test/");
    setOwnerLocalEdexoApi(true);
    expect(edexoApiUrl()).toBe("http://api.test");
  });
});
