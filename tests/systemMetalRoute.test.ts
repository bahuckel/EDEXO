/**
 * The System card's metallicity route (owner 2026-12-05: "display current boxel metallicity in the system card"):
 * `/api/boxel/metal?name=&address=` gives the boxel's level and band from the shipped file, nothing for a name that is
 * not a procedural boxel or a mass code without a measured band.
 */
import type { Server } from "node:http";
import express from "express";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { listenLocal } from "./helpers/listenLocal.js";
import { registerBoxelRoutes } from "../src/server/routes/boxelRoutes.js";
import { fileMetalOf, loadMetalTable } from "../src/server/boxelMetal.js";
import { systemMetalOf, type SystemMetalAnswer, type SystemMetalDTO } from "../src/shared/metallicity.js";

const root = path.join(__dirname, "..");
let server: Server;
let base: string;
beforeAll(async () => {
  const app = express();
  registerBoxelRoutes(app, { getJournalStore: () => null } as never, { root, watchTopic: () => {}, topicsMayHaveChanged: () => {} } as never);
  ({ server, base } = await listenLocal(app));
});
afterAll(() => new Promise<void>((r) => server.close(() => r())));

const answer = async (q: Record<string, string>): Promise<SystemMetalAnswer> =>
  (await (await fetch(`${base}/api/boxel/metal?${new URLSearchParams(q)}`)).json()) as SystemMetalAnswer;
const ask = async (q: Record<string, string>): Promise<SystemMetalDTO | null> => (await answer(q)).metal;

describe("the boxel metallicity route", () => {
  it("reads a d boxel's metallicity off the file by the system's address", async () => {
    const t = loadMetalTable(root)!;
    const part = t.codes.get(3)!;
    // A boxel of the file whose factor is in a measured band.
    let addr = 0;
    for (let i = 0; i < part.keys.length && !addr; i++) {
      const m = fileMetalOf(t, 3, part.keys[i]!);
      if (m && systemMetalOf("d", m)) addr = part.keys[i]!;
    }
    expect(addr).toBeGreaterThan(0);
    const got = await ask({ name: "Test AB-C d1-0", address: String(addr) });
    expect(got).not.toBeNull();
    expect(got!.code).toBe("d");
    expect(got!.metal.from).toBe("eddn");
    expect(got!.metal.factor).toBe(fileMetalOf(t, 3, addr)!.factor);
    expect(got!.band.from).toBeLessThanOrEqual(got!.metal.factor);
    expect(got!.band.to).toBeGreaterThan(got!.metal.factor);
    expect(got!.all[2]).toBeGreaterThan(10);
  });

  it("reads an f boxel's metallicity off EDAstro's gas giant helium", async () => {
    const t = loadMetalTable(root, "boxel-metal-he.bin")!;
    const part = t.codes.get(5)!;
    let addr = 0;
    for (let i = 0; i < part.keys.length && !addr; i++) {
      const m = fileMetalOf(t, 5, part.keys[i]!);
      if (m && systemMetalOf("f", m)) addr = part.keys[i]!;
    }
    expect(addr).toBeGreaterThan(0);
    const got = await ask({ name: "Test AB-C f1-0", address: String(addr) });
    expect(got!.kind).toBe("helium");
    expect(got!.code).toBe("f");
    expect(got!.metal.from).toBe("edastro");
    expect(got!.metal.factor).toBe(fileMetalOf(t, 5, addr)!.factor);
  });

  it("gives nothing for a hand-named system or a mass code it does not hold", async () => {
    expect(await answer({ name: "Sol" })).toEqual({ ok: true, metal: null });
    expect(await answer({ name: "" })).toEqual({ ok: true, metal: null });
    // A procedural boxel nothing has read (here: not even placed): "No data", and what would read it (owner 2026-12-05).
    expect(await answer({ name: "Test AB-C h1-0", address: "3" })).toEqual({ ok: true, metal: null, noData: { code: "h", kind: "helium" } });
    expect((await answer({ name: "Test AB-C d1-0", address: "11" })).noData).toEqual({ code: "d", kind: "factor" });
  });
});
