/**
 * The header's APIs light (owner 2026-12-12): every outbound call counted per service and direction by one fetch
 * wrapper, and the light red only when something in use failed its last call.
 */
import { afterAll, describe, expect, it, vi } from "vitest";
import { apiCallSends, apiServiceOfHost, type ApiActivityDTO } from "../src/shared/apiServices.js";
import { apiActivity, installApiActivity, resetApiActivityForTests } from "../src/server/apiActivity.js";
import { apisLightTone } from "../src/client/ApisPill.js";
import type { AppSnapshot } from "../src/shared/types.js";

afterAll(() => vi.unstubAllGlobals());

describe("which service, which direction", () => {
  it("hosts map to services, with or without a port; this PC and unknown hosts are not counted", () => {
    expect(apiServiceOfHost("www.edsm.net")).toBe("edsm");
    expect(apiServiceOfHost("eddn.edcd.io:4430")).toBe("eddn");
    expect(apiServiceOfHost("API.BAHUCKEL.COM")).toBe("edexo-api");
    expect(apiServiceOfHost("127.0.0.1:7111")).toBeNull();
    expect(apiServiceOfHost("example.com")).toBeNull();
  });

  it("EDEXO-API's batch look-ups are asking, its upload and install are sending; EDSM's journal is sending", () => {
    expect(apiCallSends("edexo-api", "POST", "/v1/names")).toBe(false);
    expect(apiCallSends("edexo-api", "POST", "/v1/upload")).toBe(true);
    expect(apiCallSends("edexo-api", "POST", "/v1/install")).toBe(true);
    expect(apiCallSends("edsm", "POST", "/api-journal-v1")).toBe(true);
    expect(apiCallSends("edsm", "GET", "/api-journal-v1/discard")).toBe(false);
    expect(apiCallSends("eddn", "POST", "/upload/")).toBe(true);
    expect(apiCallSends("spansh", "POST", "/api/route")).toBe(false);
  });
});

describe("the fetch wrapper", () => {
  it("counts answers, HTTP failures and network failures per service; leaves other calls alone", async () => {
    resetApiActivityForTests();
    const inner = vi.fn(async (input: string | URL | Request) => {
      const u = String(input);
      if (u.includes("edsm")) return new Response("busy", { status: 503 });
      if (u.includes("eddn")) throw Object.assign(new TypeError("fetch failed"), { cause: { code: "ECONNREFUSED" } });
      return new Response("{}", { status: 200 });
    });
    vi.stubGlobal("fetch", inner);
    installApiActivity();
    installApiActivity(); // once only: a second call must not wrap twice

    await fetch("https://spansh.co.uk/api/system/1");
    await fetch("https://spansh.co.uk/api/system/2");
    await fetch("https://www.edsm.net/api-system-v1/bodies?systemName=Sol");
    await expect(fetch("https://eddn.edcd.io:4430/upload/", { method: "POST", body: "{}" })).rejects.toThrow();
    await fetch("http://127.0.0.1:7111/api/state");
    await fetch("https://api.bahuckel.com/v1/names", { method: "POST", body: "{}" });

    expect(inner).toHaveBeenCalledTimes(6);
    const by = (id: string) => apiActivity().services.find((s) => s.id === id)!;
    expect(by("spansh").received).toMatchObject({ ok: 2, failed: 0 });
    expect(by("edsm").received).toMatchObject({ ok: 0, failed: 1, lastError: "HTTP 503" });
    expect(by("eddn").sent).toMatchObject({ ok: 0, failed: 1, lastError: "refused" });
    expect(by("edexo-api").received).toMatchObject({ ok: 1 });
    expect(by("edexo-api").sent).toMatchObject({ ok: 0, failed: 0 });
  });
});

describe("the light", () => {
  const row = (id: string, received = {}, sent = {}) => ({
    id,
    received: { ok: 0, failed: 0, lastOkAt: null, lastErrAt: null, lastError: null, ...received },
    sent: { ok: 0, failed: 0, lastOkAt: null, lastErrAt: null, lastError: null, ...sent },
  });
  const activity = (rows: ReturnType<typeof row>[]) => ({ at: 10_000, services: rows }) as unknown as ApiActivityDTO;
  const snap = (over: Partial<Record<string, unknown>> = {}) =>
    ({
      eddnUpload: { enabled: true, sent: 0, failed: 0 },
      edexoApiUpload: { enabled: false, down: false, sent: 0, failed: 0, pending: 0 },
      edsmUpload: { enabled: false },
      canonnUpload: { enabled: false, sent: 0, failed: 0 },
      lookups: { primary: "edexo-api", local: false, mode: "api-then-others" },
      ...over,
    }) as unknown as AppSnapshot;

  it("grey until the first answer, green when the last calls answered", () => {
    expect(apisLightTone(null, snap())).toBe("pending");
    expect(apisLightTone(activity([row("spansh", { ok: 3, lastOkAt: 9_000 })]), snap())).toBe("ok");
  });

  it("red when a service in use failed its last call; not for sending that is switched off", () => {
    const failedSend = activity([row("eddn", {}, { ok: 2, failed: 1, lastOkAt: 5_000, lastErrAt: 9_000, lastError: "HTTP 500" })]);
    expect(apisLightTone(failedSend, snap())).toBe("err");
    expect(apisLightTone(failedSend, snap({ eddnUpload: { enabled: false, sent: 0, failed: 0 } }))).toBe("ok");
    const recovered = activity([row("edsm", { ok: 4, failed: 1, lastOkAt: 9_500, lastErrAt: 9_000, lastError: "HTTP 429" })]);
    expect(apisLightTone(recovered, snap())).toBe("ok");
  });

  it("red while Inara refuses the key: its answer looks well from outside", () => {
    const sent = activity([row("inara", {}, { ok: 1, lastOkAt: 9_000 })]);
    const inara = (error: string | null, enabled = true) => snap({ inaraUpload: { available: true, enabled, hasKey: true, keyHint: null, commanderName: null, sent: 0, failed: 0, pending: 0, error } });
    expect(apisLightTone(sent, inara(null))).toBe("ok");
    expect(apisLightTone(sent, inara("Inara did not accept this: Invalid API key."))).toBe("err");
    expect(apisLightTone(sent, inara("Inara did not accept this: Invalid API key.", false))).toBe("ok");
  });

  it("the game servers' status (the old FDev pill) turns the light red while they are not Good", () => {
    const servers = (healthy: boolean, statusText: string) => ({ healthy, statusText, fromEdsm: false });
    expect(apisLightTone(activity([]), snap(), servers(true, "Good"))).toBe("ok");
    expect(apisLightTone(activity([]), snap(), servers(false, "Maintenance"))).toBe("err");
    expect(apisLightTone(activity([]), snap(), servers(true, "Checking…"))).toBe("ok");
  });

  it("red while EDEXO-API is not answering, unless look-ups leave it out", () => {
    const down = snap({ edexoApiUpload: { enabled: false, down: true, sent: 0, failed: 0, pending: 0 } });
    expect(apisLightTone(activity([]), down)).toBe("err");
    expect(
      apisLightTone(
        activity([]),
        snap({
          edexoApiUpload: { enabled: false, down: true, sent: 0, failed: 0, pending: 0 },
          lookups: { primary: "spansh", local: false, mode: "others-only" },
        }),
      ),
    ).toBe("ok"); // not asked, and its sending row is grey while it is down
  });
});

describe("not found is an answer", () => {
  it("EDEXO-API's 404 (no record) counts as answered; a 500 or 429 fails", async () => {
    resetApiActivityForTests();
    const codes = [404, 500, 404, 429];
    vi.stubGlobal("fetch", vi.fn(async () => new Response("", { status: codes.shift() ?? 200 })));
    // installApiActivity wrapped the fetch of the first test once; wrap this stub directly through a fresh module.
    vi.resetModules();
    const fresh = await import("../src/server/apiActivity.js");
    fresh.installApiActivity();
    await fetch("https://api.bahuckel.com/v1/system/629170589939");
    // EDEXO-API's 404 is counted once its body is read.
    await vi.waitFor(() => expect(fresh.apiActivity().services.find((s) => s.id === "edexo-api")!.received).toMatchObject({ ok: 1, failed: 0 }));
    await fetch("https://api.bahuckel.com/v1/route");
    await fetch("https://spansh.co.uk/api/system/1");
    await fetch("https://www.edsm.net/api-v1/system");
    const by = (id: string) => fresh.apiActivity().services.find((s) => s.id === id)!.received;
    expect(by("edexo-api")).toMatchObject({ ok: 1, failed: 1, lastError: "HTTP 500" });
    expect(by("spansh")).toMatchObject({ ok: 1, failed: 0 });
    expect(by("edsm")).toMatchObject({ ok: 0, failed: 1, lastError: "HTTP 429" });
  });

  it("EDEXO-API's own 'not found' (a path it does not have) still fails; its 'unknown system' does not", async () => {
    resetApiActivityForTests();
    const bodies = ['{"error":"unknown system"}', '{"error":"not found"}'];
    vi.stubGlobal("fetch", vi.fn(async () => new Response(bodies.shift() ?? "{}", { status: 404 })));
    vi.resetModules();
    const fresh = await import("../src/server/apiActivity.js");
    fresh.installApiActivity();
    const r = await fetch("https://api.bahuckel.com/v1/system/1");
    expect(await r.json()).toEqual({ error: "unknown system" }); // the caller still reads the body
    await fetch("https://api.bahuckel.com/v1/nothing-here");
    await vi.waitFor(() =>
      expect(fresh.apiActivity().services.find((s) => s.id === "edexo-api")!.received).toMatchObject({
        ok: 1,
        failed: 1,
        lastError: "HTTP 404 (no such endpoint)",
      }),
    );
  });
});

describe("the owner's local service", () => {
  it("its checks count only while it answers (a stopped one failing is not EDEXO-API failing)", async () => {
    const { apiServiceOfUrl } = await import("../src/server/apiActivity.js");
    const { setOwnerLocalEdexoApi } = await import("../src/server/edexoApiAddress.js");
    setOwnerLocalEdexoApi(false);
    expect(apiServiceOfUrl(new URL("http://127.0.0.1:8790/v1/health"))).toBeNull();
    setOwnerLocalEdexoApi(true);
    expect(apiServiceOfUrl(new URL("http://127.0.0.1:8790/v1/system/1"))).toBe("edexo-api");
    setOwnerLocalEdexoApi(false);
    expect(apiServiceOfUrl(new URL("https://api.bahuckel.com/v1/health"))).toBe("edexo-api");
  });
});
