/**
 * EDEXO Trader (plan-1.4.8 item 21, owner 2026-12-18): the most profitable trips for the ship flown, from EDEXO-API's
 * markets (/v1/trade/routes, its trade.ts), with the time each would take the commander at his own pace (traderPace.ts).
 *
 *   GET /api/trader/state                       the ship (type, hold, pad, laden range), where he is, his pace
 *   GET /api/trader/routes?<limits>             the search; limits the user left empty are no limit (owner: "nothing
 *                                               set = infinite"); cargo / pad only when he overrides the ship's
 */
import type express from "express";
import type { HttpServerOptions, RouteContext } from "../httpServerTypes.js";
import type { GameStateStore } from "../gameState.js";
import { fsdFuelModel, maxJumpLy } from "../../shared/fsdFuel.js";
import { jumpsForLy } from "../../shared/jumpRange.js";
import { shipPad, shipTypeName, type PadSize } from "../../shared/shipNames.js";
import { edexoApiTradeRoutes, type TradeSearch } from "../edexoApiReads.js";
import { legSeconds, readTraderJournal, type LastLoadout, type TraderPace } from "../traderPace.js";
import { errorText } from "../errorText.js";

export interface TraderShip {
  type: string | null;
  typeName: string;
  name: string | null;
  cargoT: number | null;
  pad: PadSize;
  /** The jump range with a full hold and a full tank (the drive's law, else the Loadout's range scaled by mass). */
  ladenRangeLy: number | null;
}

/**
 * The jump range with the hold full (ly). `cargoT`: the hold to fill, when the caller knows it better than the state
 * (review 2026-12-18: a state read from the journal cache had no hold yet, so the range came out empty-hold).
 */
export function fullHoldRangeLy(store: GameStateStore, cargoT?: number | null): number | null {
  const tank = store.loadoutFuelMainCapacityT;
  const cargo = cargoT ?? store.loadoutCargoCapacityT ?? 0;
  const model = fsdFuelModel(store.fsdFuel);
  if (model && tank) {
    const r = maxJumpLy(model, tank, cargo);
    if (r) return r;
  }
  // neutronShip.ts's way: the Loadout's range (one jump's fuel, no cargo) goes as 1 / mass.
  const mjr = store.loadoutMaxJumpRangeLy;
  const unladen = store.fsdFuel.unladenT;
  if (mjr == null || unladen == null || tank == null) return null;
  const oneJump = model?.maxFuelPerJumpT ?? store.fsdFuel.maxFuelPerJumpT ?? 0;
  const bonus = Math.min(store.fsdFuel.boosterLy ?? 0, mjr);
  return ((mjr - bonus) * (unladen + oneJump)) / (unladen + tank + cargo) + bonus;
}

/** The ship flown: EDEXO's state, else the journals' newest Loadout (a state saved before EDEXO kept the ship). */
export function traderShip(store: GameStateStore | undefined, loadout: LastLoadout | null = null): TraderShip {
  const own = store?.loadoutShipType != null;
  const type = own ? store!.loadoutShipType : (loadout?.ship ?? null);
  const cargoT = own ? (store!.loadoutCargoCapacityT ?? null) : (loadout?.cargoT ?? null);
  const range = store ? fullHoldRangeLy(store, cargoT) : null;
  return {
    type,
    typeName: type ? shipTypeName(type) : "",
    name: own ? (store!.loadoutShipName ?? null) : (loadout?.name ?? null),
    cargoT,
    pad: shipPad(type),
    ladenRangeLy: range != null ? Math.round(range * 100) / 100 : null,
  };
}

const given = (v: unknown) => !(v === undefined || v === null || String(v).trim() === "");
const num = (v: unknown, lo: number, hi: number): number | null => {
  if (!given(v)) return null;
  const n = Number(v);
  return Number.isFinite(n) && n >= lo && n <= hi ? n : null;
};

/** A limit he set that is out of range: said, not quietly dropped (review 2026-12-18: 7200 t searched as the ship's hold). */
const LIMITS: Array<[key: string, lo: number, hi: number, what: string]> = [
  ["cargo", 1, 2000, "The hold must be 1 to 2,000 t."],
  ["r", 0.1, 1e5, "The distance to A must be at least 0.1 ly."],
  ["hop", 0.1, 1e5, "The distance A to B must be at least 0.1 ly."],
  ["maxLs", 1, 1e9, "The distance from the star must be at least 1 Ls."],
  ["maxAgeDays", 0.01, 36500, "The price age must be at least 0.01 days."],
];

/** The search a query asks for, the ship's hold and pad unless overridden. Null + why when it can't be asked. */
export function traderSearchOf(
  q: Record<string, unknown>,
  ship: TraderShip,
  at: { x: number; y: number; z: number } | null,
): { search: TradeSearch } | { error: string } {
  const point = [q.x, q.y, q.z].every((v) => num(v, -1e5, 1e5) != null) ? { x: Number(q.x), y: Number(q.y), z: Number(q.z) } : at;
  if (!point) return { error: "No position yet: jump once with the game running." };
  for (const [k, lo, hi, what] of LIMITS) if (given(q[k]) && num(q[k], lo, hi) == null) return { error: what };
  const cargo = num(q.cargo, 1, 2000) ?? ship.cargoT;
  if (!cargo)
    return {
      error:
        ship.cargoT === 0
          ? `Your ${ship.typeName || "ship"} carries no cargo racks: set a hold size to plan for another ship.`
          : "No cargo hold known: set it in the search, or board your ship with the game running.",
    };
  const padQ = String(q.pad ?? "").toUpperCase();
  const pad: PadSize = padQ === "S" || padQ === "M" || padQ === "L" ? padQ : ship.pad;
  const on = (k: string) => q[k] === "1";
  return {
    search: {
      ...point,
      cargo,
      pad,
      r: num(q.r, 0.1, 1e5),
      hop: num(q.hop, 0.1, 1e5),
      maxLs: num(q.maxLs, 1, 1e9),
      maxAgeDays: num(q.maxAgeDays, 0.01, 36500),
      carriers: on("carriers"),
      surface: q.surface !== "0",
      prohibited: q.prohibited !== "0",
      permit: q.permit !== "0",
      anarchy: q.anarchy !== "0",
      unusual: q.unusual !== "0",
      round: true,
      limit: num(q.limit, 1, 50) ?? 30,
    },
  };
}

type Obj = Record<string, unknown>;

/**
 * Each route's jumps (with the range given), time and profit per hour at the commander's pace (null before his first
 * round trip).
 */
export function withPace(answer: Obj, pace: TraderPace | null, rangeLy: number | null): Obj {
  const time = (r: Obj, round: boolean): number | null => {
    const ly = Number(r.ly);
    const to = (r.to ?? {}) as Obj;
    const from = (r.from ?? {}) as Obj;
    const out = legSeconds(pace, ly, typeof to.distLs === "number" ? to.distLs : null, rangeLy);
    if (out == null || !round) return out;
    const back = legSeconds(pace, ly, typeof from.distLs === "number" ? from.distLs : null, rangeLy);
    return back == null ? null : out + back;
  };
  const add = (list: unknown, round: boolean) =>
    Array.isArray(list)
      ? list.map((r: Obj) => {
          const s = time(r, round);
          const ly = Number(r.ly);
          const jumps = rangeLy && rangeLy > 0 && Number.isFinite(ly) ? (ly < 0.01 ? 0 : jumpsForLy(ly, rangeLy)) : null;
          return { ...r, jumps, seconds: s != null ? Math.round(s) : null, perHour: s ? Math.round((Number(r.profit) * 3600) / s) : null };
        })
      : list;
  return { ...answer, routes: add(answer.routes, false), round: add(answer.round, true) };
}

export function registerTraderRoutes(app: express.Express, opts: HttpServerOptions, _ctx: RouteContext): void {
  const journal = () => readTraderJournal(opts.getJournalDir?.() ?? "");

  app.get("/api/trader/state", async (_req, res) => {
    const store = opts.getJournalStore?.();
    const at = opts.getCommanderPosition?.() ?? null;
    try {
      const j = await journal();
      res.json({ ship: traderShip(store, j.loadout), position: at ? { system: store?.currentSystem ?? null, ...at } : null, pace: j.pace, runs: j.runs });
    } catch (e) {
      res.status(500).json({ error: errorText(e) });
    }
  });

  app.get("/api/trader/routes", async (req, res) => {
    const store = opts.getJournalStore?.();
    try {
      const j = await journal();
      const ship = traderShip(store, j.loadout);
      const asked = traderSearchOf(req.query as Record<string, unknown>, ship, opts.getCommanderPosition?.() ?? null);
      if ("error" in asked) return void res.status(400).json({ error: asked.error });
      const got = await edexoApiTradeRoutes(asked.search);
      if ("none" in got)
        return void res.status(503).json({ error: `EDEXO-API has no trade search${got.said ? ` (it said: ${got.said})` : " yet"}.` });
      if ("error" in got)
        return void res.status(got.status >= 400 && got.status < 500 ? 400 : 503).json({
          error: got.status ? got.error : "EDEXO-API can't be asked right now (offline, or switched off in Options).",
        });
      const answer = got.routes;
      // A hold set by hand plans for another ship: its range is not this one's; his longest trading jump stands in.
      const ownShip = asked.search.cargo === ship.cargoT;
      const range = (ownShip ? ship.ladenRangeLy : null) ?? j.pace?.longestJumpLy ?? null;
      // Where it was asked from when no point was given: the system he is in.
      const q = req.query as Record<string, unknown>;
      const fromSystem = q.x === undefined ? (store?.currentSystem ?? null) : null;
      res.json({ search: asked.search, ship, rangeLy: range, fromSystem, ...withPace(answer, j.pace, range), pace: j.pace });
    } catch (e) {
      res.status(502).json({ error: errorText(e) });
    }
  });
}
