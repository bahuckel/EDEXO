import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * The module keeps its cache at module scope, as the app needs; each test gets a fresh copy.
 * `fetch` is stubbed: no test here touches EDSM or Spansh.
 */
type Mod = typeof import("../../../src/server/colonize/galaxySystemCoords");

const coordsOf = (name: string): [number, number, number] => [name.length, 1, -2];

type Call = { url: string; host: "edsm" | "spansh" };

function stubNetwork(opts: { edsmKnows: (name: string) => boolean; spanshKnows?: (name: string) => boolean }) {
  const calls: Call[] = [];
  vi.stubGlobal("fetch", async (input: string | URL) => {
    const url = String(input);
    const u = new URL(url);
    if (u.hostname.endsWith("edsm.net")) {
      calls.push({ url, host: "edsm" });
      const names = u.searchParams.getAll("systemName[]");
      const rows = names
        .filter(opts.edsmKnows)
        /** EDSM answers with its own casing, whatever was asked. */
        .map((n) => ({ name: n.toUpperCase(), coords: { x: coordsOf(n)[0], y: 1, z: -2 } }));
      return new Response(JSON.stringify(rows), { status: 200 });
    }
    calls.push({ url, host: "spansh" });
    const q = u.searchParams.get("q") ?? "";
    const known = opts.spanshKnows?.(q) ?? false;
    const results = known
      ? [{ type: "system", record: { name: q, x: coordsOf(q)[0], y: 1, z: -2 } }]
      : [];
    return new Response(JSON.stringify({ results }), { status: 200 });
  });
  return calls;
}

let dir: string;

beforeEach(async () => {
  vi.resetModules();
  dir = await mkdtemp(path.join(tmpdir(), "coords-"));
});

afterEach(async () => {
  vi.unstubAllGlobals();
  await rm(dir, { recursive: true, force: true });
});

const load = async (): Promise<Mod> => import("../../../src/server/colonize/galaxySystemCoords");

describe("edsmCoordsByNorm", () => {
  it("keys by normalised name and skips rows without coordinates", async () => {
    const { edsmCoordsByNorm } = await load();
    const m = edsmCoordsByNorm([
      { name: "Sol", coords: { x: 0, y: 0, z: 0 } },
      { name: "Nowhere" },
      null,
    ]);
    expect([...m.entries()]).toEqual([["sol", [0, 0, 0]]]);
    expect(edsmCoordsByNorm({ error: "x" }).size).toBe(0);
  });
});

describe("resolveCoordMapForSystems", () => {
  it("asks EDSM for fifty names per request, not one", async () => {
    const calls = stubNetwork({ edsmKnows: () => true });
    const { resolveCoordMapForSystems } = await load();
    const names = Array.from({ length: 120 }, (_, i) => `Sys ${i}`);
    const out = await resolveCoordMapForSystems(names);
    expect(out.size).toBe(120);
    expect(calls.filter((c) => c.host === "edsm")).toHaveLength(3);
    expect(calls.some((c) => c.host === "spansh")).toBe(false);
    expect(out.get("sys 7")).toEqual(coordsOf("Sys 7"));
  });

  it("falls back to Spansh only for what EDSM did not know", async () => {
    const calls = stubNetwork({
      edsmKnows: (n) => n !== "New Colony",
      spanshKnows: (n) => n === "New Colony",
    });
    const { resolveCoordMapForSystems } = await load();
    const out = await resolveCoordMapForSystems(["Alpha", "New Colony", "Beta"]);
    expect(out.size).toBe(3);
    const spansh = calls.filter((c) => c.host === "spansh");
    expect(spansh).toHaveLength(1);
    expect(spansh[0]!.url).toContain("New%20Colony");
  });

  it("asks EDEXO's own data first, and the network only for what it does not know", async () => {
    const calls = stubNetwork({ edsmKnows: () => true });
    const mod = await load();
    const local: Record<string, [number, number, number]> = { "kraepelin home": [1, 2, 3], "hammond hub": [4, 5, 6] };
    mod.setLocalSystemCoords((name) => local[name.toLowerCase()] ?? null);
    const out = await mod.resolveCoordMapForSystems(["Kraepelin Home", "HAMMOND HUB", "Far Away"]);
    expect(out.get("kraepelin home")).toEqual([1, 2, 3]);
    expect(out.get("hammond hub")).toEqual([4, 5, 6]);
    expect(out.get("far away")).toEqual(coordsOf("Far Away"));
    const edsm = calls.filter((c) => c.host === "edsm");
    expect(edsm).toHaveLength(1);
    expect(edsm[0]!.url).toContain("Far%20Away");
    expect(edsm[0]!.url).not.toContain("Kraepelin");
    expect(mod.coordLookupCounts).toEqual({ local: 2, network: 1 });
    // Answered locally once: cached, so the next look-up asks nobody.
    mod.setLocalSystemCoords(null);
    const before = calls.length;
    expect((await mod.resolveCoordMapForSystems(["kraepelin home"])).get("kraepelin home")).toEqual([1, 2, 3]);
    expect(calls.length).toBe(before);
  });

  it("goes to the network when the local data throws", async () => {
    const calls = stubNetwork({ edsmKnows: () => true });
    const mod = await load();
    mod.setLocalSystemCoords(() => {
      throw new Error("unreadable");
    });
    expect((await mod.resolveCoordMapForSystems(["Alpha"])).size).toBe(1);
    expect(calls.some((c) => c.host === "edsm")).toBe(true);
  });

  it("remembers a miss for a while instead of asking again", async () => {
    const calls = stubNetwork({ edsmKnows: () => false });
    const { resolveCoordMapForSystems } = await load();
    expect((await resolveCoordMapForSystems(["Ghost"])).size).toBe(0);
    const before = calls.length;
    expect((await resolveCoordMapForSystems(["ghost"])).size).toBe(0);
    expect(calls.length).toBe(before);
  });

  it("concurrent callers share one look-up", async () => {
    const calls = stubNetwork({ edsmKnows: () => true });
    const { resolveCoordMapForSystems } = await load();
    const [a, b] = await Promise.all([
      resolveCoordMapForSystems(["Alpha", "Beta"]),
      resolveCoordMapForSystems(["beta", "Alpha"]),
    ]);
    expect(a.size).toBe(2);
    expect(b.size).toBe(2);
    expect(calls).toHaveLength(1);
  });

  it("a second launch reads what the first found and fetches nothing", async () => {
    let calls = stubNetwork({ edsmKnows: () => true });
    let mod = await load();
    void mod.loadSystemCoordsCache(dir);
    await mod.resolveCoordMapForSystems(["Alpha", "Beta"]);
    await mod.flushSystemCoordsCache();
    expect(calls).toHaveLength(1);
    const saved = JSON.parse(await readFile(path.join(dir, "system-coords.json"), "utf8"));
    expect(saved).toEqual({ v: 1, systems: { alpha: coordsOf("Alpha"), beta: coordsOf("Beta") } });

    vi.resetModules();
    calls = stubNetwork({ edsmKnows: () => true });
    mod = await load();
    /** Not awaited, as in the app: the look-up must wait for the read by itself. */
    void mod.loadSystemCoordsCache(dir);
    const out = await mod.resolveCoordMapForSystems(["alpha", "BETA"]);
    expect(out.size).toBe(2);
    expect(calls).toHaveLength(0);
  });

  it("reads the old Colonize app's positions in once, never over one it knows (discuss item 8)", async () => {
    const legacy = path.join(dir, "old-colonize-coords.json");
    await writeFile(legacy, JSON.stringify({ v: 1, systems: { alpha: [9, 9, 9], gamma: [3, 3, 3] } }));
    await writeFile(path.join(dir, "system-coords.json"), JSON.stringify({ v: 1, systems: { alpha: [1, 1, 1] } }));
    const calls = stubNetwork({ edsmKnows: () => true });
    let mod = await load();
    await mod.loadSystemCoordsCache(dir, legacy);
    const out = await mod.resolveCoordMapForSystems(["Alpha", "Gamma"]);
    expect(out.get("alpha")).toEqual([1, 1, 1]);
    expect(out.get("gamma")).toEqual([3, 3, 3]);
    expect(calls).toHaveLength(0);
    await mod.flushSystemCoordsCache();
    const saved = JSON.parse(await readFile(path.join(dir, "system-coords.json"), "utf8"));
    expect(saved.seededFromColonize).toBe(true);

    // Next start: the old file is not read again (a position there that changed would not come back).
    await writeFile(legacy, JSON.stringify({ v: 1, systems: { delta: [4, 4, 4] } }));
    vi.resetModules();
    stubNetwork({ edsmKnows: () => false });
    mod = await load();
    await mod.loadSystemCoordsCache(dir, legacy);
    expect((await mod.resolveCoordMapForSystems(["Delta"])).has("delta")).toBe(false);
  });

  it("ignores a cache file it cannot read and entries that are not coordinates", async () => {
    await writeFile(
      path.join(dir, "system-coords.json"),
      JSON.stringify({ v: 1, systems: { good: [1, 2, 3], bad: [1, "x", 3], short: [1, 2] } }),
    );
    const calls = stubNetwork({ edsmKnows: () => true });
    const mod = await load();
    await mod.loadSystemCoordsCache(dir);
    const out = await mod.resolveCoordMapForSystems(["Good", "Bad", "Short"]);
    expect(out.get("good")).toEqual([1, 2, 3]);
    /** One EDSM batch for the two that were rejected from the file. */
    expect(calls).toHaveLength(1);
    expect(new URL(calls[0]!.url).searchParams.getAll("systemName[]")).toEqual(["Bad", "Short"]);
  });
});

// Owner 2026-12-06: EDEXO's own service before EDSM and Spansh; they stay the fallback.
describe("EDEXO-API first", () => {
  function stubWithApi(opts: { apiUp: boolean; apiKnows: (name: string) => boolean; edsmKnows: (name: string) => boolean }) {
    const calls: string[] = [];
    vi.stubEnv("EDEXO_API_URL", "http://api.test");
    vi.stubGlobal("fetch", async (input: string | URL, init?: RequestInit) => {
      const u = new URL(String(input));
      if (u.hostname === "api.test") {
        calls.push(`api ${u.pathname}`);
        if (!opts.apiUp) throw new TypeError("fetch failed");
        const body = JSON.parse(String(init?.body ?? "{}")) as { names?: string[]; ids?: string[] };
        if (u.pathname === "/v1/names")
          return new Response(JSON.stringify({ ids: Object.fromEntries((body.names ?? []).map((n) => [n, opts.apiKnows(n) ? `9${n.length}` : null])) }));
        if (u.pathname === "/v1/systems")
          return new Response(
            JSON.stringify({ systems: Object.fromEntries((body.ids ?? []).map((id) => [id, { name: "Api Spelling", x: Number(id), y: 7, z: 7 }])) }),
          );
        return new Response("{}", { status: 404 });
      }
      calls.push(u.hostname.endsWith("edsm.net") ? "edsm" : "spansh");
      const names = u.searchParams.getAll("systemName[]");
      return new Response(JSON.stringify(names.filter(opts.edsmKnows).map((n) => ({ name: n, coords: { x: 1, y: 1, z: 1 } }))));
    });
    return calls;
  }

  it("places what it knows in two asks; its 'no record' for the rest is final, EDSM not asked (owner 2026-12-10)", async () => {
    const calls = stubWithApi({ apiUp: true, apiKnows: (n) => n !== "Edsm Only", edsmKnows: () => true });
    const mod = await load();
    const m = await mod.resolveCoordMapForSystems(["Sol", "Achenar", "Edsm Only"]);
    expect(calls).toEqual(["api /v1/names", "api /v1/systems"]);
    expect(m.get("sol")).toEqual([93, 7, 7]);
    expect(m.get("achenar")).toEqual([97, 7, 7]);
    expect(m.has("edsm only")).toBe(false);
    vi.unstubAllEnvs();
  });

  it("can't be reached: EDSM and Spansh as before, and it isn't asked again at once", async () => {
    const calls = stubWithApi({ apiUp: false, apiKnows: () => true, edsmKnows: () => true });
    const mod = await load();
    expect((await mod.resolveCoordMapForSystems(["Sol"])).get("sol")).toEqual([1, 1, 1]);
    await mod.resolveCoordMapForSystems(["Achenar"]);
    expect(calls).toEqual(["api /v1/names", "edsm", "edsm"]);
    vi.unstubAllEnvs();
  });
});
