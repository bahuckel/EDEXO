/**
 * Plants that still need a photo (the owner's build only): which species they are, where the nearest of each stands, and
 * that a public build sends neither the mark nor the list.
 */
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { gunzipSync } from "node:zlib";
import express from "express";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { findPhotoPlants, loggedPlantName, photoPlantsFrom, spotsOf } from "../src/server/photoPlants.js";
import { photosTaken, resetPhotosTaken, setPhotoTaken } from "../src/server/photosTaken.js";
import { photoWantedFor } from "../src/server/photoWanted.js";
import { GameStateStore } from "../src/server/gameState.js";
import { setLookupMode } from "../src/server/lookupPolicy.js";
import { resetOwnerToolsGate } from "../src/server/ownerTools.js";
import { fetchRemoteSystem } from "../src/server/remoteSystems.js";
import { registerOwnerRoutes } from "../src/server/routes/ownerRoutes.js";
import { buildSnapshot, loadSpeciesDatabase } from "../src/server/snapshot.js";
import { getCachedSpeciesDatabase } from "../src/server/speciesDb.js";
import { resolveSpeciesPhoto } from "../src/server/speciesPhotos.js";
import type { SpeciesEntry } from "../src/shared/types.js";

const ROOT = path.join(__dirname, "..");
const env = process.env.EDEXO_OWNER_TOOLS;
const ownerTools = (on: boolean) => {
  if (on) process.env.EDEXO_OWNER_TOOLS = "1";
  else delete process.env.EDEXO_OWNER_TOOLS;
  resetOwnerToolsGate();
};
beforeEach(() => ownerTools(false));
afterEach(() => {
  if (env == null) delete process.env.EDEXO_OWNER_TOOLS;
  else process.env.EDEXO_OWNER_TOOLS = env;
  resetOwnerToolsGate();
});

const entry = (genus: string, displayName: string): SpeciesEntry =>
  ({ id: displayName.toLowerCase().replace(/ /g, "_"), displayName, genus, genusDataDir: genus, criteria: {} }) as unknown as SpeciesEntry;

describe("which plants still need a photo", () => {
  it("agrees with the photo each species of the app shows", () => {
    loadSpeciesDatabase();
    let own = 0;
    for (const e of getCachedSpeciesDatabase().species) {
      const p = resolveSpeciesPhoto(e, ROOT);
      const want = photoWantedFor(e, ROOT);
      if (/thargoid/i.test(e.displayName)) expect(want, e.displayName).toBeNull();
      else if (/^No (photograph|image)/.test(p.photoNote ?? "")) expect(want, e.displayName).toBe("none");
      else expect(want, e.displayName).toBe(p.photoUrls.some((u) => p.photoCreditByUrl?.[u]) ? null : "ed-dsn");
      if (want == null) own++;
    }
    expect(own).toBeGreaterThan(80);
  });

  it("is a stand-in or a placeholder: none; an uncredited one of its own: ED-DSN's", () => {
    const root = mkdtempSync(path.join(os.tmpdir(), "edexo-photos-"));
    const dir = path.join(root, "data", "species", "tubus", "tubus_photos");
    mkdirSync(dir, { recursive: true });
    writeFileSync(path.join(dir, "Tubus-conifer.jpg"), "x");
    expect(photoWantedFor(entry("tubus", "Tubus Conifer"), root)).toBe("ed-dsn");
    expect(photoWantedFor(entry("tubus", "Tubus Sororibus"), root)).toBe("none");
    expect(photoWantedFor(entry("osseus", "Osseus Pumice"), root)).toBe("none");
    expect(photoWantedFor(entry("osseus", "Thargoid Spires"), root)).toBeNull();
  });
});

const plant = (subtype: string, latitude: number, longitude: number) => ({ subtype, latitude, longitude, type: "Organic" });
const bodyAt = (system: string, name: string, x: number, landmarks: unknown[]) => ({
  name: `${system} ${name}`,
  system_name: system,
  system_id64: "10477373803",
  system_x: x,
  system_y: 0,
  system_z: 0,
  distance_to_arrival: 503.4,
  gravity: 0.21,
  surface_temperature: 212.4,
  atmosphere: "No atmosphere",
  landmarks,
});

describe("the nearest place of each", () => {
  const from = { x: 0, y: 0, z: 0 };
  const wanted = [
    { id: "ros", name: "Brain Tree Roseum", have: "none" as const },
    { id: "gyp", name: "Brain Tree Gypseeum", have: "ed-dsn" as const },
    { id: "uni", name: "Ingensradices Unicus", have: "none" as const },
    { id: "amp", name: "Amphora Plant", have: "ed-dsn" as const },
  ];

  it("asks by the name the logs use", () => {
    expect(loggedPlantName("Brain Tree Roseum")).toBe("Roseum Brain Tree");
    expect(loggedPlantName("Sinuous Tubers Albidum")).toBe("Albidum Sinuous Tubers");
    expect(loggedPlantName("Tussock pennata")).toBe("Tussock Pennata");
    expect(loggedPlantName("Luteolum Anemone")).toBe("Luteolum Anemone");
  });

  it("lists a body's spots once each, without 0 / 0, which means nobody noted one", () => {
    const b = bodyAt("A", "1", 1, [plant("Roseum Brain Tree", 0, 0), plant("Roseum Brain Tree", 10.1, 20), plant("Roseum Brain Tree", 10.4, 20.3), plant("Gypseeum Brain Tree", 3, 3), plant("Roseum Brain Tree", -40, 7)]);
    expect(spotsOf(b, "Roseum Brain Tree")).toEqual([{ lat: 10.1, lon: 20 }, { lat: -40, lon: 7 }]); // prettier-ignore
  });

  it("puts the nearest with a noted spot first, names what else is there, and sorts the plants by distance", () => {
    const found = new Map<string, Record<string, unknown>[] | string>([
      ["ros", [bodyAt("Near", "1", 5, [plant("Roseum Brain Tree", 0, 0)]), bodyAt("Far", "2 a", 60, [plant("Roseum Brain Tree", 1, 2), plant("Gypseeum Brain Tree", 3, 4)])]],
      ["gyp", [bodyAt("Far", "3", 60, [plant("Gypseeum Brain Tree", 5, 6)])]],
      ["amp", "timed out"],
    ]);
    const list = photoPlantsFrom(wanted, found, from);
    expect(list.map((p) => p.id)).toEqual(["gyp", "ros", "uni", "amp"]);
    const ros = list[1]!;
    expect(ros.places.map((p) => [p.system, p.distanceLy, p.spots.length])).toEqual([["Far", 60, 1], ["Near", 5, 0]]); // prettier-ignore
    // On its own body before another one of the system.
    expect(ros.places[0]!.also).toEqual([{ name: "Brain Tree Gypseeum", body: "Far 2 a" }]);
    expect(ros.places[0]).toMatchObject({ addr: "10477373803", distanceLs: 503.4, gravityG: 0.21, tempK: 212.4, atmosphere: "No atmosphere" });
    expect(list[0]!.places[0]!.also).toEqual([{ name: "Brain Tree Roseum", body: "Far 2 a" }]);
    // The one known from a single system, which no log lists.
    expect(list[2]!.places[0]).toMatchObject({ system: "HIP 87621", body: null, spots: [] });
    expect(list[3]).toMatchObject({ places: [], error: "timed out" });
  });

  it("one search a plant, a failed one leaves the others standing; none at all with look-ups on EDEXO-API only", async () => {
    loadSpeciesDatabase();
    const species = getCachedSpeciesDatabase().species;
    const need = species.filter((e) => photoWantedFor(e, ROOT));
    const asked: string[] = [];
    const a = await findPhotoPlants(species, ROOT, from, async (name) => {
      asked.push(name);
      if (asked.length === 1) throw new Error("down");
      return [bodyAt("Sys", "1", 9, [plant(name, 1, 1)])];
    });
    expect(a.plants).toHaveLength(need.length);
    expect(asked).toHaveLength(need.filter((e) => e.displayName !== "Ingensradices Unicus").length);
    expect(a.plants.filter((p) => p.error)).toHaveLength(1);
    expect(a.plants.every((p) => p.error || p.places.length === 1)).toBe(true);
    setLookupMode("api-only");
    try {
      // With no service set up the mode changes nothing: Spansh is the only place to ask.
      await expect(findPhotoPlants([], ROOT, from)).resolves.toMatchObject({ ok: true, plants: [] });
    } finally {
      setLookupMode("api-then-others");
    }
  });
});

describe("the ones photographed already", () => {
  const dir = process.env.EDEXO_USER_DATA_DIR;
  let tmp = "";
  beforeEach(() => {
    tmp = mkdtempSync(path.join(os.tmpdir(), "edexo-taken-"));
    process.env.EDEXO_USER_DATA_DIR = tmp;
    resetPhotosTaken();
  });
  afterEach(() => {
    if (dir == null) delete process.env.EDEXO_USER_DATA_DIR;
    else process.env.EDEXO_USER_DATA_DIR = dir;
    resetPhotosTaken();
  });

  it("are kept in the app data folder, and a tick goes once its plant needs no photo any more", () => {
    expect([...photosTaken()]).toEqual([]);
    setPhotoTaken("a", true, new Set(["a", "b"]));
    setPhotoTaken("b", true, new Set(["a", "b"]));
    resetPhotosTaken();
    expect([...photosTaken()].sort()).toEqual(["a", "b"]);
    // a's photo came in: its tick is dropped with the next change.
    setPhotoTaken("c", true, new Set(["b", "c"]));
    setPhotoTaken("b", false, new Set(["b", "c"]));
    resetPhotosTaken();
    expect([...photosTaken()]).toEqual(["c"]);
    writeFileSync(path.join(tmp, "edexo-photos-taken.json"), "{ broken");
    resetPhotosTaken();
    expect([...photosTaken()]).toEqual([]);
  });

  it("are told in the list, and only a plant that needs a photo can be ticked, in the owner's build", async () => {
    loadSpeciesDatabase();
    const species = getCachedSpeciesDatabase().species;
    const need = species.find((e) => photoWantedFor(e, ROOT));
    const has = species.find((e) => !photoWantedFor(e, ROOT))!;
    let told = 0;
    const app = express();
    app.use(express.json());
    registerOwnerRoutes(app, { scheduleBroadcast: () => told++ } as never, { root: ROOT } as never);
    const server = await new Promise<Server>((done) => {
      const s: Server = app.listen(0, "127.0.0.1", () => done(s));
    });
    try {
      const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/owner/photo-plants/taken`;
      const send = async (body: unknown) =>
        (await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })).status;
      expect(await send({ id: has.id, on: true })).toBe(404);
      ownerTools(true);
      expect(await send({ id: has.id, on: true })).toBe(400);
      expect(await send({ id: "no such plant", on: true })).toBe(400);
      // Nothing left to tick once every plant has its photo.
      if (!need) return;
      expect(await send({ id: need.id, on: "yes" })).toBe(400);
      expect(await send({ id: need.id, on: true })).toBe(200);
      expect(told).toBe(1);
      const list = await findPhotoPlants(species, ROOT, { x: 0, y: 0, z: 0 }, async () => []);
      expect(list.plants.filter((p) => p.taken).map((p) => p.id)).toEqual([need.id]);
      expect(await send({ id: need.id, on: false })).toBe(200);
      expect([...photosTaken()]).toEqual([]);
    } finally {
      server.close();
    }
  });
});

describe("only in the owner's build", () => {
  const doc = JSON.parse(gunzipSync(readFileSync(path.join(__dirname, "fixtures", "species-spawn-bodies.json.gz"))).toString("utf8")) as {
    samples: { species: string; bodyId: number; system: { id64: string; name: string } }[];
  };

  async function snapWith(on: boolean, photoMode = true) {
    ownerTools(on);
    loadSpeciesDatabase();
    const needs = new Set(getCachedSpeciesDatabase().species.filter((e) => photoWantedFor(e, ROOT)).map((e) => e.id));
    // A body one of them is known to grow on; any body while none is left.
    const s = doc.samples.find((x) => needs.has(x.species) && /brain/i.test(x.species)) ?? doc.samples.find((x) => needs.has(x.species)) ?? doc.samples[0]!;
    const dump = (async (url: string) =>
      String(url).includes("/api/dump/") ? new Response(JSON.stringify({ system: s.system })) : new Response("{}", { status: 404 })) as unknown as typeof fetch;
    const addr = Number(s.system.id64);
    const r = await fetchRemoteSystem(addr, s.system.name, dump, () => new Date("2026-12-25T00:00:00Z"));
    if (!r.ok) throw new Error(r.error);
    const store = new GameStateStore();
    store.setPhotoMode(photoMode);
    store.remoteSystems.set(addr, r.system);
    store.setViewingSystemAddress(addr);
    const snap = buildSnapshot(store, null, "", "127.0.0.1", 0, [], 1);
    return { snap, matches: snap.bodies.flatMap((b) => b.matches), needs };
  }

  it("marks the candidates there and says so to the page; a public build sends nothing of it", async () => {
    const his = await snapWith(true);
    expect(his.snap).toMatchObject({ ownerTools: true, photoMode: true });
    expect(his.matches.length).toBeGreaterThan(0);
    for (const m of his.matches) expect(m.photoWanted != null, m.entry.id).toBe(his.needs.has(m.entry.id));
    expect(his.matches.some((m) => m.photoWanted)).toBe(his.needs.size > 0);

    // One he has photographed already is not marked any more.
    const first = his.matches.find((m) => m.photoWanted)?.entry.id;
    if (first) {
      const dir = process.env.EDEXO_USER_DATA_DIR;
      process.env.EDEXO_USER_DATA_DIR = mkdtempSync(path.join(os.tmpdir(), "edexo-taken-"));
      try {
        setPhotoTaken(first, true, his.needs);
        const after = await snapWith(true);
        for (const m of after.matches) expect(m.photoWanted != null, m.entry.id).toBe(his.needs.has(m.entry.id) && m.entry.id !== first);
      } finally {
        if (dir == null) delete process.env.EDEXO_USER_DATA_DIR;
        else process.env.EDEXO_USER_DATA_DIR = dir;
        resetPhotosTaken();
      }
    }

    // Photo mode off, as it starts: no mark in the owner's build either.
    const quiet = await snapWith(true, false);
    expect(quiet.snap).toMatchObject({ ownerTools: true, photoMode: false });
    expect(quiet.matches.some((m) => m.photoWanted)).toBe(false);

    const theirs = await snapWith(false);
    expect(theirs.matches.length).toBe(his.matches.length);
    expect(JSON.stringify(theirs.snap)).not.toMatch(/ownerTools|photoWanted|photoMode/);
  });

  it("switches photo mode in the owner's build only, by a true or a false", async () => {
    const set: boolean[] = [];
    let told = 0;
    const app = express();
    app.use(express.json());
    registerOwnerRoutes(app, { setPhotoMode: (v: boolean) => set.push(v), scheduleBroadcast: () => told++ } as never, { root: ROOT } as never);
    const server = await new Promise<Server>((done) => {
      const s: Server = app.listen(0, "127.0.0.1", () => done(s));
    });
    try {
      const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/owner/photo-mode`;
      const send = async (body: unknown) =>
        (await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })).status;
      expect(await send({ value: true })).toBe(404);
      ownerTools(true);
      expect(await send({ value: "on" })).toBe(400);
      expect(await send({ value: true })).toBe(200);
      expect(await send({ value: false })).toBe(200);
      expect([set, told]).toEqual([[true, false], 2]);
    } finally {
      server.close();
    }
  });

  it("answers 404 without the owner's tools, and asks for a position with them", async () => {
    const app = express();
    registerOwnerRoutes(app, {} as never, { root: ROOT } as never);
    const server = await new Promise<Server>((done) => {
      const s: Server = app.listen(0, "127.0.0.1", () => done(s));
    });
    try {
      const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/owner/photo-plants`;
      expect((await fetch(url)).status).toBe(404);
      ownerTools(true);
      const r = await fetch(url);
      expect(r.status).toBe(200);
      expect(await r.json()).toMatchObject({ ok: false, error: expect.stringContaining("No position") });
    } finally {
      server.close();
    }
  });
});
