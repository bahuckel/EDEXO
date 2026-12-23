/** Sending the scanned gas giants to EDEXO-API (src/server/giantScanUploader.ts), under one shared install token. */
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import type { ExplorationScanRecord } from "../src/shared/types.js";
import { classifyGreenGiant, type GreenGiantMark } from "../src/shared/greenGasGiant.js";
import { EdexoApiInstall } from "../src/server/edexoApiInstall.js";
import { createGiantScanUploader } from "../src/server/giantScanUploader.js";
import type { GiantScanRow } from "../src/server/giantScans.js";
import { BROWN } from "./helpers/giantPalette.js";

const giant = (bodyId: number, systemAddress = 1): ExplorationScanRecord => ({
  systemAddress,
  bodyId,
  bodyName: `Test ${bodyId}`,
  starSystem: "Test",
  updatedAt: "2026-12-01T00:00:00Z",
  planetClass: "Sudarsky class II gas giant",
  massEM: 634.4,
  radius: 77225608,
  surfaceTemperature: 210.5,
  surfaceGravity: 42.4,
  rotationPeriod: 38980.4,
  atmosphereType: "None",
  atmosphereComposition: [{ Name: "Hydrogen", Percent: 74 }],
  wasDiscovered: false,
});

type Sent = { version: string; giants: Record<string, unknown>[] };

function rig(bodies: ExplorationScanRecord[], replies: number[] = []) {
  const dir = mkdtempSync(join(tmpdir(), "edexo-giant-up-"));
  const r = {
    now: 1_000_000,
    enabled: true,
    codex: new Set<number>(),
    mark: null as GreenGiantMark | null,
    rows: new Map<string, GiantScanRow>(
      bodies.map((b) => [
        `${b.systemAddress}:${b.bodyId}`,
        { body: b.bodyName, system: b.starSystem, colours: BROWN, green: false, at: "2026-12-23T12:00:00.000Z" },
      ]),
    ),
    asked: [] as string[],
    sent: [] as Sent[],
    onSent: () => {},
    results: [] as [boolean, number][],
    tokenFile: join(dir, "token.json"),
  };
  const install = new EdexoApiInstall({
    tokenFile: r.tokenFile,
    post: async (url, body, headers) => {
      const route = url.replace(/^.*\/v1/, "/v1");
      r.asked.push(route);
      if (route === "/v1/install") return { status: 200, body: JSON.stringify({ token: `token${r.asked.length}` }) };
      expect(headers.authorization).toMatch(/^Bearer token\d+$/);
      const status = replies.shift() ?? 200;
      if (status === 200) {
        r.sent.push(JSON.parse(gunzipSync(body as Buffer).toString("utf8")) as Sent);
        r.onSent();
      }
      return { status, body: "{}" };
    },
  });
  const up = createGiantScanUploader({
    isEnabled: () => r.enabled,
    scans: {
      rows: () => r.rows,
      markSent: (sent) => {
        for (const [k, sources] of sent) r.rows.get(k)!.sent = { sources, at: "now" };
      },
    },
    scanOf: (k) => bodies.find((b) => `${b.systemAddress}:${b.bodyId}` === k) ?? null,
    verdictOf: (b) => {
      const row = r.rows.get(`${b.systemAddress}:${b.bodyId}`)!;
      return classifyGreenGiant({
        planetClass: b.planetClass!,
        surfaceTemperatureK: b.surfaceTemperature,
        codex: r.codex.has(b.bodyId),
        picture: row.green ? "green" : "notGreen",
        mark: r.mark,
      });
    },
    install,
    onResult: (ok, n) => r.results.push([ok, n]),
    now: () => r.now,
    noTimers: true,
  });
  return { r, up };
}

describe("the gas giants sent to EDEXO-API", () => {
  it("each once, as the journal has it, with its colours and nothing of the commander's", async () => {
    const { r, up } = rig([giant(5), giant(6)]);
    r.rows.get("1:6")!.green = true;
    await up.check();
    await up.check();
    expect(r.asked).toEqual(["/v1/install", "/v1/giants"]);
    const [a, b] = r.sent[0]!.giants;
    expect(a).toEqual({
      SystemAddress: 1,
      StarSystem: "Test",
      BodyID: 5,
      BodyName: "Test 5",
      PlanetClass: "Sudarsky class II gas giant",
      SurfaceTemperature: 210.5,
      MassEM: 634.4,
      Radius: 77225608,
      SurfaceGravity: 42.4,
      RotationPeriod: 38980.4,
      AtmosphereType: "None",
      AtmosphereComposition: [{ Name: "Hydrogen", Percent: 74 }],
      colours: BROWN,
      isGreen: false,
      sources: [],
    });
    expect(b).toMatchObject({ BodyID: 6, isGreen: true, sources: ["d3d11"] });
    expect(r.results).toEqual([[true, 2]]);
  });

  it("again when a codex entry makes it green, not for the commander's own call, nor when it is green no more", async () => {
    const { r, up } = rig([giant(5)]);
    r.mark = "yes";
    await up.check();
    expect(r.sent[0]!.giants[0]).toMatchObject({ isGreen: false, sources: [] });
    r.codex.add(5);
    await up.check();
    expect(r.sent[1]!.giants[0]).toMatchObject({ isGreen: true, sources: ["codex"] });
    r.codex.clear();
    await up.check();
    expect(r.sent).toHaveLength(2);
  });

  it("again when the codex entry follows a green picture: both say so", async () => {
    const { r, up } = rig([giant(5)]);
    r.rows.get("1:5")!.green = true;
    await up.check();
    r.codex.add(5);
    await up.check();
    await up.check();
    expect(r.sent.map((s) => s.giants[0]!.sources)).toEqual([["d3d11"], ["d3d11", "codex"]]);
  });

  it("nothing while the switch is off, for a body without its scan, or for an id that lost its last digits", async () => {
    const { r, up } = rig([giant(5), giant(7, 2 ** 53 + 2)]);
    r.rows.set("1:9", { ...r.rows.get("1:5")! });
    r.enabled = false;
    await up.check();
    expect(r.asked).toEqual([]);
    r.enabled = true;
    await up.check();
    expect(r.sent[0]!.giants.map((g) => g.BodyID)).toEqual([5]);
  });

  it("many go in several requests", async () => {
    const { r, up } = rig(Array.from({ length: 230 }, (_, i) => giant(i + 1)));
    await up.check();
    expect(r.sent.map((s) => s.giants.length)).toEqual([100, 100, 30]);
  });

  it("not reached: again after a minute, then two; at once when the service is back", async () => {
    const { r, up } = rig([giant(5)], [0, 503, 429]);
    await up.check();
    r.now += 59_000;
    await up.check();
    expect(r.asked).toHaveLength(2);
    r.now += 2_000;
    await up.check();
    r.now += 61_000;
    await up.check();
    expect(r.asked).toHaveLength(3);
    r.now += 60_000;
    await up.check();
    expect(r.asked).toHaveLength(4);
    up.retryNow();
    await expect.poll(() => r.sent.length).toBe(1);
  });

  it("a service that does not take giants yet is asked again hours later, and nothing is lost", async () => {
    const { r, up } = rig([giant(5)], [404]);
    await up.check();
    r.now += 3_600_000;
    await up.check();
    expect(r.asked).toHaveLength(2);
    r.now += 6 * 3_600_000;
    await up.check();
    expect(r.sent[0]!.giants).toHaveLength(1);
  });

  it.each([400, 413])("a request the service calls wrong (%i) is not sent over and over", async (status) => {
    const { r, up } = rig([giant(5)], [status]);
    await up.check();
    await up.check();
    expect(r.asked).toHaveLength(2);
    expect(r.results).toEqual([[false, 1]]);
  });

  it("two checks at once send each giant once", async () => {
    const { r, up } = rig([giant(5), giant(6)]);
    await Promise.all([up.check(), up.check()]);
    expect(r.sent.map((s) => s.giants.length)).toEqual([2]);
  });

  it("switched off in the middle: the rest stays here", async () => {
    const { r, up } = rig(Array.from({ length: 150 }, (_, i) => giant(i + 1)));
    r.onSent = () => (r.enabled = false);
    await up.check();
    expect(r.sent.map((s) => s.giants.length)).toEqual([100]);
  });

  it("after an answer the next failure waits a minute again, not two", async () => {
    const { r, up } = rig([giant(5), giant(6)], [503, 200, 503]);
    await up.check();
    r.now += 61_000;
    await up.check();
    expect(r.sent).toHaveLength(1);
    r.codex.add(5);
    await up.check(); // fails
    r.now += 61_000;
    await up.check();
    expect(r.sent).toHaveLength(2);
  });

  it("a forgotten install gets a new token", async () => {
    const { r, up } = rig([giant(5)], [401]);
    await up.check();
    expect(JSON.parse(readFileSync(r.tokenFile, "utf8")).token).toBeNull();
    r.now += 61_000;
    await up.check();
    expect(r.asked).toEqual(["/v1/install", "/v1/giants", "/v1/install", "/v1/giants"]);
    expect(r.sent).toHaveLength(1);
  });
});

describe("the install token", () => {
  it("two senders starting together ask for one", async () => {
    let asked = 0;
    const install = new EdexoApiInstall({
      tokenFile: join(mkdtempSync(join(tmpdir(), "edexo-token-")), "token.json"),
      post: async (url) => {
        if (url.endsWith("/v1/install")) asked++;
        return { status: 200, body: JSON.stringify({ token: "t" }) };
      },
    });
    const answers = await Promise.all([install.send("/v1/upload", {}), install.send("/v1/giants", {})]);
    expect(answers.map((a) => a.status)).toEqual([200, 200]);
    expect(asked).toBe(1);
  });
});
