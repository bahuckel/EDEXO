/**
 * Asks Spansh to plan a route, so that nobody has to leave EDEXO for it (GitHub issue 5): its Neutron Router
 * (`POST /api/route`) and its Galaxy Plotter (`POST /api/generic/route`), with the form fields its own pages send.
 * Spansh answers with a job; the job's result is read like a pasted link's (spanshRoute.ts).
 *
 * One request per press of the button, never on its own. Sent: the start, the stops and the end, and for the Galaxy
 * Plotter the ship's drive, mass, tank and cargo. No commander name, no ship name, no build.
 */
import type { GameStateStore } from "./gameState.js";
import type { SpanshPlanAsk, SpanshPlanSystem, SpanshRouteAnswer, SpanshShipDTO } from "../shared/dto/spanshRoute.js";
import { APP_USER_AGENT } from "./appVersion.js";
import { errorText } from "./errorText.js";
import { neutronShip } from "./neutronShip.js";
import { spanshJobFromText } from "./spanshRoute.js";

const SITE = "https://spansh.co.uk";
/** Spansh's own page defaults: how it searches, and for how long (s). */
const ALGORITHM = "beam";
const SEARCH_SECONDS = 60;
/** What an FSD injection multiplies the range by at most (premium): the page sends the same for every drive. */
const INJECTION_MULTIPLIER = 2;
const MAX_VIA = 20;

/** The ship as Spansh's Galaxy Plotter wants it; null until the journals named its drive, mass and tank. */
interface PlotterShip {
  optimalMassT: number;
  maxFuelT: number;
  fuelMultiplier: number;
  fuelPower: number;
  boosterLy: number;
  unladenT: number;
  tankT: number;
  reserveTankT: number;
}

function plotterShip(store: GameStateStore): PlotterShip | null {
  const { drive, unladenT } = store.fsdFuel;
  const tankT = store.loadoutFuelMainCapacityT;
  const reserveTankT = store.loadoutFuelReserveCapacityT;
  if (!drive || !unladenT || !tankT || reserveTankT == null) return null;
  return {
    optimalMassT: drive.optMassT,
    maxFuelT: drive.maxFuelT,
    fuelMultiplier: drive.mul,
    fuelPower: drive.pow,
    boosterLy: drive.boosterLy,
    unladenT,
    tankT,
    reserveTankT,
  };
}

const cargoAboard = (store: GameStateStore): number => store.liveStatusCargoT ?? store.fsdFuel.cargoT ?? 0;

/** What the drawer fills its form with. */
export function spanshShip(store: GameStateStore): SpanshShipDTO {
  const ship = neutronShip(store);
  return {
    system: store.currentSystem ?? null,
    // Rounded down: a range a hair past the ship's own plans jumps it cannot make.
    rangeLy: ship.rangeLy ? Math.floor(ship.rangeLy * 100) / 100 : null,
    boost: ship.boostFactor === 6 ? 6 : 4,
    cargoT: cargoAboard(store),
    plotter: plotterShip(store) != null,
  };
}

const finite = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);

function system(v: unknown): SpanshPlanSystem | null {
  const s = v as { name?: unknown; address?: unknown } | null;
  const name = typeof s?.name === "string" ? s.name.trim().slice(0, 120) : "";
  if (!name) return null;
  const address = finite(s?.address);
  return { name, ...(address != null && Number.isSafeInteger(address) && address > 0 ? { address } : {}) };
}

/** A system the way Spansh's pages name it: by its address, else by its name. */
const param = (s: SpanshPlanSystem): string => (s.address ? String(s.address) : s.name);

/** The form for one ask, or why it cannot be sent. */
export function spanshPlanRequest(ask: Partial<SpanshPlanAsk>, store: GameStateStore | null): { path: string; form: URLSearchParams } | { error: string } {
  const here =
    store?.currentSystem != null ? system({ name: store.currentSystem, address: store.currentSystemAddress ?? undefined }) : null;
  const from = ask.from ? system(ask.from) : here;
  const to = system(ask.to);
  if (!from) return { error: "Pick where the route starts: your ship's system is not known yet." };
  if (!to) return { error: "Pick where the route goes." };
  if (param(from) === param(to) || from.name.toLowerCase() === to.name.toLowerCase()) return { error: "The route starts and ends in the same system." };

  if (ask.planner === "neutron") {
    const rangeLy = finite(ask.rangeLy) ?? (store ? spanshShip(store).rangeLy : null);
    if (rangeLy == null || !(rangeLy > 0) || rangeLy > 1000) return { error: "Type your ship's jump range in light years." };
    const form = new URLSearchParams({ range: String(rangeLy) });
    for (const v of (Array.isArray(ask.via) ? ask.via : []).slice(0, MAX_VIA)) {
      const s = system(v);
      if (s) form.append("via", param(s));
    }
    form.append("from", param(from));
    form.append("to", param(to));
    form.append("supercharge_multiplier", String(ask.boost === 4 || ask.boost === 6 ? ask.boost : store ? spanshShip(store).boost : 4));
    return { path: "/api/route", form };
  }

  if (ask.planner !== "plotter") return { error: "planner: neutron or plotter" };
  const ship = store ? plotterShip(store) : null;
  if (!store || !ship) return { error: "Your ship's drive is not known yet: board it in the game once, then try again." };
  const cargoT = finite(ask.cargoT) ?? cargoAboard(store);
  const reserveT = finite(ask.reserveT) ?? 0;
  if (cargoT < 0 || cargoT > 5000) return { error: "Cargo: tonnes, 0 or more." };
  if (reserveT < 0 || reserveT >= ship.tankT) return { error: `Fuel to keep: less than your ${ship.tankT} t tank.` };
  const flag = (on: boolean) => (on ? "1" : "0");
  return {
    path: "/api/generic/route",
    form: new URLSearchParams({
      source: param(from),
      destination: param(to),
      is_supercharged: "0",
      use_supercharge: flag(ask.neutrons !== false),
      use_injections: flag(ask.injections === "always"),
      use_injections_when_required: flag(ask.injections === "needed"),
      exclude_secondary: flag(ask.mainStarsOnly === true),
      refuel_every_scoopable: flag(ask.refuelAll !== false),
      fuel_power: String(ship.fuelPower),
      fuel_multiplier: String(ship.fuelMultiplier),
      optimal_mass: String(ship.optimalMassT),
      // Spansh counts the reserve tank to the ship.
      base_mass: String(ship.unladenT + ship.reserveTankT),
      tank_size: String(ship.tankT),
      internal_tank_size: String(ship.reserveTankT),
      reserve_size: String(reserveT),
      max_fuel_per_jump: String(ship.maxFuelT),
      range_boost: String(ship.boosterLy),
      max_time: String(SEARCH_SECONDS),
      cargo: String(cargoT),
      algorithm: ALGORITHM,
      supercharge_multiplier: String(spanshShip(store).boost),
      injection_multiplier: String(INJECTION_MULTIPLIER),
    }),
  };
}

/** Sends one ask to Spansh: the job it plans it under, or why not. `fetchImpl` for the tests. */
export async function askSpanshPlan(ask: Partial<SpanshPlanAsk>, store: GameStateStore | null, fetchImpl: typeof fetch = fetch): Promise<SpanshRouteAnswer> {
  const request = spanshPlanRequest(ask, store);
  if ("error" in request) return { state: "error", error: request.error };
  let res: Response;
  let data: { job?: unknown; status?: unknown; error?: unknown; reason?: unknown } | null;
  try {
    res = await fetchImpl(`${SITE}${request.path}`, {
      method: "POST",
      headers: { "User-Agent": APP_USER_AGENT, Accept: "application/json", "Content-Type": "application/x-www-form-urlencoded" },
      body: request.form.toString(),
      signal: AbortSignal.timeout(20_000),
    });
    data = (await res.json().catch(() => null)) as typeof data;
  } catch (e) {
    return { state: "error", error: `Spansh did not answer (${errorText(e)}).` };
  }
  const why = [data?.error, data?.reason].filter((t): t is string => typeof t === "string" && !!t.trim()).join(": ").slice(0, 300);
  if (res.status === 429) return { state: "error", error: "Spansh is busy: try again in a minute." };
  if (!res.ok || data?.status === "error") return { state: "error", error: why ? `Spansh could not plan it: ${why}` : `Spansh answered ${res.status}.` };
  const job = typeof data?.job === "string" ? spanshJobFromText(data.job) : null;
  return job ? { state: "pending", job } : { state: "error", error: "Spansh's answer named no route." };
}
