/**
 * EDEXO asking Spansh to plan a route (server/spanshPlan.ts): the fields each planner is sent, the ship's numbers in
 * them, what is refused before anything is sent, and Spansh's answers.
 */
import express from "express";
import { describe, expect, it, vi } from "vitest";
import { GameStateStore } from "../src/server/gameState.js";
import { askSpanshPlan, spanshPlanRequest, spanshShip } from "../src/server/spanshPlan.js";
import { parseSpanshResult } from "../src/server/spanshRoute.js";
import { registerSpanshRouteRoutes } from "../src/server/routes/spanshRouteRoutes.js";
import type { SpanshPlanAsk } from "../src/shared/dto/spanshRoute.js";
import { driveRangeLy } from "../src/shared/fsdDrives.js";
import { listenLocal } from "./helpers/listenLocal.js";

const JOB = "6418B058-0000-4000-8000-000000000001";
const SOL = { name: "Sol", address: 10477373803 };
const COLONIA = { name: "Colonia", address: 3238296097059 };

/** A made-up ship in Sol: a class 5A drive with more optimal mass, a size 5 Guardian booster, 8 t aboard. */
function shipInSol(modules = true): GameStateStore {
  const store = new GameStateStore();
  const drive = { optMassT: 1600, maxFuelT: 5, mul: 0.012, pow: 2.45, boosterLy: 10.5 };
  store.apply({
    timestamp: "2026-01-01T00:00:00Z",
    event: "Loadout",
    Ship: "asp",
    ShipID: 1,
    UnladenMass: 300,
    MaxJumpRange: driveRangeLy(drive, 5, 305),
    FuelCapacity: { Main: 32, Reserve: 0.63 },
    Modules: modules
      ? [
          { Slot: "FrameShiftDrive", Item: "int_hyperdrive_size5_class5", Engineering: { Modifiers: [{ Label: "FSDOptimalMass", Value: 1600 }] } },
          { Slot: "Slot01_Size5", Item: "int_guardianfsdbooster_size5" },
        ]
      : [],
  } as never);
  store.apply({ timestamp: "2026-01-01T00:00:01Z", event: "Cargo", Vessel: "Ship", Count: 8 } as never);
  store.currentSystem = SOL.name;
  store.currentSystemAddress = SOL.address;
  return store;
}

const fields = (ask: Partial<SpanshPlanAsk>, store: GameStateStore | null) => {
  const r = spanshPlanRequest(ask, store);
  if ("error" in r) throw new Error(r.error);
  return { path: r.path, ...Object.fromEntries([...new Set(r.form.keys())].map((k) => [k, r.form.getAll(k).join("|")])) };
};
const refused = (ask: Partial<SpanshPlanAsk>, store: GameStateStore | null) => {
  const r = spanshPlanRequest(ask, store);
  return "error" in r ? r.error : null;
};
const answers = (body: unknown, status = 200) =>
  vi.fn(async (_url: string | URL | Request, _init?: RequestInit) => new Response(typeof body === "string" ? body : JSON.stringify(body), { status }));

describe("what Spansh is asked", () => {
  it("the neutron plotter: from the ship, through the stops in order, at its laden range", () => {
    const store = shipInSol();
    const range = spanshShip(store).rangeLy!;
    expect(fields({ planner: "neutron", from: null, to: COLONIA, via: [{ name: "Sagittarius A*", address: 20578934 }, { name: "Hillary Depot" }] }, store)).toEqual({
      path: "/api/route",
      from: "10477373803",
      to: "3238296097059",
      via: "20578934|Hillary Depot",
      range: String(range),
      supercharge_multiplier: "4",
    });
    // A full tank and the hold: less than the Loadout's empty-ship range.
    expect(range).toBeLessThan(store.loadoutMaxJumpRangeLy!);
  });

  it("a typed range and supercharge go before the ship's", () => {
    expect(fields({ planner: "neutron", from: { name: "Maia" }, to: COLONIA, rangeLy: 48.5, boost: 6 }, shipInSol())).toMatchObject({
      from: "Maia",
      range: "48.5",
      supercharge_multiplier: "6",
    });
  });

  it("the galaxy plotter: the ship's drive, mass, tank and cargo, with Spansh's own page defaults", () => {
    expect(fields({ planner: "plotter", from: null, to: COLONIA }, shipInSol())).toEqual({
      path: "/api/generic/route",
      source: "10477373803",
      destination: "3238296097059",
      is_supercharged: "0",
      use_supercharge: "1",
      use_injections: "0",
      use_injections_when_required: "0",
      exclude_secondary: "0",
      refuel_every_scoopable: "1",
      fuel_power: "2.45",
      fuel_multiplier: "0.012",
      optimal_mass: "1600",
      base_mass: "300.63",
      tank_size: "32",
      internal_tank_size: "0.63",
      reserve_size: "0",
      max_fuel_per_jump: "5",
      range_boost: "10.5",
      max_time: "60",
      cargo: "8",
      algorithm: "beam",
      supercharge_multiplier: "4",
      injection_multiplier: "2",
    });
  });

  it("the galaxy plotter's choices", () => {
    const ask = { planner: "plotter", from: null, to: COLONIA, cargoT: 0, reserveT: 2, neutrons: false, refuelAll: false, mainStarsOnly: true } as const;
    expect(fields({ ...ask, injections: "needed" }, shipInSol())).toMatchObject({
      cargo: "0",
      reserve_size: "2",
      use_supercharge: "0",
      refuel_every_scoopable: "0",
      exclude_secondary: "1",
      use_injections: "0",
      use_injections_when_required: "1",
    });
    expect(fields({ ...ask, injections: "always" }, shipInSol())).toMatchObject({ use_injections: "1", use_injections_when_required: "0" });
  });

  it("nothing that cannot be planned is sent", async () => {
    const store = shipInSol();
    expect(refused({ planner: "neutron", from: null, to: COLONIA }, null)).toMatch(/where the route starts/);
    expect(refused({ planner: "neutron", from: null }, store)).toMatch(/where the route goes/);
    expect(refused({ planner: "neutron", from: null, to: { name: "sol" } }, store)).toMatch(/same system/);
    expect(refused({ planner: "neutron", from: SOL, to: COLONIA }, null)).toMatch(/jump range/);
    expect(refused({ planner: "neutron", from: null, to: COLONIA, rangeLy: -3 }, store)).toMatch(/jump range/);
    expect(refused({ planner: "plotter", from: null, to: COLONIA }, shipInSol(false))).toMatch(/drive is not known/);
    expect(refused({ planner: "plotter", from: null, to: COLONIA, reserveT: 32 }, store)).toMatch(/32 t tank/);
    const post = answers({ job: JOB, status: "queued" });
    expect(await askSpanshPlan({ planner: "neutron", from: null }, store, post)).toMatchObject({ state: "error" });
    expect(post).not.toHaveBeenCalled();
  });
});

describe("what Spansh answers", () => {
  const ask: SpanshPlanAsk = { planner: "neutron", from: SOL, to: COLONIA, rangeLy: 60 };

  it("a job to read later, asked once as a form", async () => {
    const post = answers({ job: JOB, status: "queued" });
    expect(await askSpanshPlan(ask, null, post)).toEqual({ state: "pending", job: JOB });
    expect(post).toHaveBeenCalledTimes(1);
    const [url, init] = post.mock.calls[0]!;
    expect(url).toBe("https://spansh.co.uk/api/route");
    expect(init).toMatchObject({ method: "POST", body: "range=60&from=10477373803&to=3238296097059&supercharge_multiplier=4" });
  });

  it("its reason for refusing, a rush, a page that is not an answer, and silence", async () => {
    const error = async (post: typeof fetch) => {
      const a = await askSpanshPlan(ask, null, post);
      return a.state === "error" ? a.error : a.state;
    };
    expect(await error(answers({ error: "Could not find starting system" }, 400))).toBe("Spansh could not plan it: Could not find starting system");
    expect(await error(answers({ status: "error", error: "No route" }))).toBe("Spansh could not plan it: No route");
    expect(await error(answers("slow down", 429))).toMatch(/busy/);
    expect(await error(answers("<html>", 502))).toBe("Spansh answered 502.");
    expect(await error(answers({ status: "queued" }))).toMatch(/named no route/);
    expect(await error(vi.fn(async () => Promise.reject(new Error("offline"))))).toMatch(/did not answer/);
  });

  it("the planned route's ends, which it writes as systems", () => {
    const row = (system: string, x: number) => ({ system, id64: x + 1, x, y: 0, z: 0, jumps: x ? 3 : 0, neutron_star: false });
    const result = (parameters: unknown) => parseSpanshResult(JOB, { parameters, result: { system_jumps: [row("Sol", 0), row("Colonia", 9)] } });
    expect(result({ from: { id64: 1, name: "Sol" }, to: { id64: 10, name: "Colonia" }, range: "60" })).toMatchObject({ from: "Sol", to: "Colonia", rangeLy: 60 });
    // Named by address alone, as text or as a number: the stop there gives the name.
    expect(result({ from: "1", to: 10 })).toMatchObject({ from: "Sol", to: "Colonia" });
  });
});

describe("the drawer's two addresses", () => {
  it("give the ship's numbers, and say why a route was not asked for", async () => {
    const app = express();
    app.use(express.json());
    registerSpanshRouteRoutes(app, { getJournalStore: () => shipInSol() } as never);
    const { server, base } = await listenLocal(app);
    try {
      const { ship } = (await (await fetch(`${base}/api/spansh-route/ship`)).json()) as { ship: unknown };
      expect(ship).toMatchObject({ system: "Sol", boost: 4, cargoT: 8, plotter: true });
      const r = await fetch(`${base}/api/spansh-route/plan`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ planner: "plotter", from: null }),
      });
      expect(await r.json()).toEqual({ state: "error", error: "Pick where the route goes." });
    } finally {
      await new Promise<void>((r) => server.close(() => r()));
    }
  });
});
