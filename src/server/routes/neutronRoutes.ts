/**
 * `/api/neutron/*` — the neutron route planner (plan 8): the index's status and download, the ship as the journals
 * know it (range, tank, fuel, the FSD's health), and a plan through two or more systems.
 */
import type express from "express";
import { DEFAULT_STAR_PREDICTIONS } from "../../shared/starPredictions.js";
import { localOnly } from "../lanAuth.js";
import { touchGalaxyMemory } from "../galaxyMemory.js";
import { jumpTonnes, lawFor, neutronShip } from "../neutronShip.js";
import { downloadNeutrons, loadNeutronIndex, neutronsStatus, probeNeutronsRelease } from "../neutronIndex.js";
import { newerNeutrons } from "../newerNeutrons.js";
import { applyJumponium, inTonnes, optimiseOrder, planNeutronRoute } from "../neutronRoute.js";
import { jumponiumView, recipeFor } from "../../shared/jumponium.js";
import { hopsWithFsdHealth, parseLiveHops, parseLivePlan } from "../neutronLive.js";
import { localStopLookup, MAX_STOPS, remoteStopLookup, withoutRepeats, withStopAddresses } from "../neutronStops.js";
import { boxelFactsStatus, downloadBoxelFacts, loadBoxelFacts, plannerIndex, PREDICTED_MIN_CHANCE } from "../predictedNeutrons.js";
import { tileIndexAsync } from "../galaxyTiles.js";
import type { HttpServerOptions, RouteContext } from "../httpServerTypes.js";
import { errorText } from "../errorText.js";
import { betweenFromPlot, betweenStops, parseBetweenAsk } from "../neutronBetween.js";

type Waypoint = { name: string; x: number; y: number; z: number; address?: number };

/** The longest a plan waits for the neutron stars newer than the file; what comes later is there for the next plan. */
const NEWER_WAIT_MS = 8_000;

const finite = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);

/**
 * The supercharge a plan uses: the drawer's ×4 / ×6 (the ship the range is for), else the current ship's (2026-10-15:
 * a range typed in for another ship was planned with the current one's, a Caspian's ×6 for every ship or none).
 */
export function planBoost(asked: unknown, current: number | null): number {
  return asked === 4 || asked === 6 ? asked : (current ?? 4);
}

export function registerNeutronRoutes(
  app: express.Express,
  opts: HttpServerOptions,
  ctx: RouteContext,
): void {
  /** What the journals say about the ship: range, jumps a full tank and the fuel aboard allow, the FSD's health. */
  const ship = () => {
    const store = opts.getJournalStore?.() ?? null;
    return store ? neutronShip(store, opts.getCommanderPosition?.() ?? null) : null;
  };

  /** Options → Star predictions, for the drawer's predicted neutron stars switch (greyed out when "off"). */
  const starPredictions = () => (opts.getJournalStore?.() ?? null)?.starPredictions ?? DEFAULT_STAR_PREDICTIONS;

  app.get("/api/neutron/status", async (_req, res) => {
    await probeNeutronsRelease();
    res.json({ ...neutronsStatus(), ship: ship(), facts: boxelFactsStatus(ctx.root), starPredictions: starPredictions() });
  });

  app.post("/api/neutron/download", localOnly, (_req, res) => {
    void downloadNeutrons(() => opts.scheduleBroadcast?.());
    res.json({ ok: true, status: neutronsStatus() });
  });

  // The boxel facts table for predicted neutron stars (server/predictedNeutrons.ts), beside the neutron stars.
  app.post("/api/neutron/download-facts", localOnly, (_req, res) => {
    void downloadBoxelFacts(() => opts.scheduleBroadcast?.());
    res.json({ ok: true, facts: boxelFactsStatus(ctx.root) });
  });

  /*
    The route being flown (plan 8.5): `GET` what it is, `POST { hops }` starts it (the plan's hops; its next stop goes
    to the clipboard, the boxel run ends), `POST { stop: true }` ends it.
  */
  const liveState = () => {
    const live = opts.neutronLive;
    const here = opts.shipHere?.() ?? { name: null, pos: null };
    const hops = live?.hops() ?? null;
    const s = hops ? ship() : null;
    const at = live?.position(here)?.at ?? 0;
    // The stars the game's own plot has on the way to the next stop: what is flown, for the drawer's list.
    const plot = hops?.[at + 1] ? betweenFromPlot((opts.getJournalStore?.() ?? null)?.liveNavRoute ?? null, hops[at]!, hops[at + 1]!) : null;
    return {
      active: !!live?.active(),
      view: live?.view(here) ?? null,
      // The FSD's health along the way as the drive is now, not as it was when the route was planned.
      hops: hops && s ? hopsWithFsdHealth(hops, at, s.fsdHealth, s.wearPerBoost) : hops,
      plotted: plot ? { hop: at + 1, stops: plot } : null,
      version: live?.version() ?? 0,
      // The predicted stops found to be neutron stars, and not (addresses as text): the drawer's ✓ / ✗ show them.
      checked: live?.checked() ?? [],
      notNeutron: live?.notNeutron() ?? [],
    };
  };
  app.get("/api/neutron/live", (_req, res) => res.json(liveState()));
  // The Neutron drawer follows the route being flown and the ship's range from these (R2: was every 4-5 s).
  ctx.watchTopic("neutron-live", liveState);
  ctx.watchTopic("neutron-status", () => ({ ...neutronsStatus(), ship: ship(), facts: boxelFactsStatus(ctx.root), starPredictions: starPredictions() }));
  app.post("/api/neutron/live", (req, res) => {
    const live = opts.neutronLive;
    if (!live) return void res.status(501).json({ error: "Not available in this build." });
    const body = (req.body ?? {}) as Record<string, unknown>;
    if (body.stop === true) {
      // Who pressed it (the drawer says), for the route log (neutronLive.ts).
      live.stop(typeof body.why === "string" ? `Stop: ${body.why.slice(0, 80)}` : "Stop (no screen named)");
      opts.onNeutronStopped?.();
    } else if (typeof body.flagWrong === "number") {
      // "Wrong" on a predicted neutron stop ahead: logged, left out, the route planned again (neutronPredictedCheck.ts).
      if (!opts.onNeutronFlagWrong?.(body.flagWrong))
        return void res.status(404).json({ error: "No predicted neutron star with that address ahead on the route." });
    } else {
      const hops = parseLiveHops(body.hops);
      if (!hops) return void res.status(400).json({ error: "Not a route: plan one first." });
      // The commander's own stops and the range: what a plan from wherever the ship goes is made of.
      live.start(hops, opts.shipHere?.() ?? { name: null, pos: null }, parseLivePlan(body.plan));
    }
    opts.scheduleBroadcast?.();
    res.json(liveState());
  });

  /*
    "Real neutron: ✓ ✗" on a predicted stop (owner, 2026-11-30: "an option to exclude it from the list if its not neutron
    and replot without it"): logged; on the route being flown ✗ also leaves it out and plans again from the ship.
  */
  app.post("/api/neutron/check", (req, res) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const address = finite(body.address);
    if (address == null || !Number.isSafeInteger(address) || address <= 0 || typeof body.neutron !== "boolean")
      return void res.status(400).json({ error: "Needs a system address and whether it is a neutron star." });
    const chance = finite(body.chance);
    const out = opts.onNeutronVerdict?.({
      address,
      system: String(body.system ?? "").slice(0, 80),
      chance: chance != null && chance > 0 && chance < 1 ? chance : 0,
      neutron: body.neutron,
    }) ?? { flown: false };
    opts.scheduleBroadcast?.();
    res.json({ ok: true, ...out });
  });

  // Every jump between two stops, with the systems EDEXO-API knows there (neutronBetween.ts).
  app.post("/api/neutron/between", async (req, res) => {
    const ask = parseBetweenAsk(req.body);
    if (!ask) return void res.status(400).json({ error: "Needs two places and the jumps between them (2 or more)." });
    const gone = new AbortController();
    res.on("close", () => {
      if (!res.writableFinished) gone.abort();
    });
    try {
      res.json(await betweenStops(ask, { signal: gone.signal }));
    } catch (e) {
      if (!gone.signal.aborted) res.status(500).json({ error: errorText(e) });
    }
  });

  app.post("/api/neutron/plan", async (req, res) => {
    touchGalaxyMemory();
    const body = (req.body ?? {}) as Record<string, unknown>;
    const raw = Array.isArray(body.waypoints) ? (body.waypoints as Record<string, unknown>[]) : [];
    if (raw.length > MAX_STOPS) {
      const over = raw.length - MAX_STOPS;
      return void res
        .status(400)
        .json({ error: `A route takes ${MAX_STOPS} systems at most, the start among them: take ${over} stop${over === 1 ? "" : "s"} out first.` });
    }
    const waypoints: Waypoint[] = [];
    for (const w of raw) {
      const x = finite(w.x);
      const y = finite(w.y);
      const z = finite(w.z);
      if (x == null || y == null || z == null)
        return void res.status(400).json({ error: "Every stop needs x, y and z." });
      const address = finite(w.address);
      waypoints.push({ name: String(w.name ?? "").slice(0, 80) || "Stop", x, y, z, ...(address != null && address > 0 ? { address } : {}) });
    }
    if (waypoints.length < 2)
      return void res.status(400).json({ error: "A route needs at least two systems." });
    const s = ship();
    const rangeLy = finite(body.rangeLy) ?? s?.rangeLy ?? null;
    const jumpsPerTank = finite(body.jumpsPerTank) ?? s?.jumpsPerTank ?? null;
    const jumpsNow = finite(body.jumpsNow) ?? s?.jumpsNow ?? jumpsPerTank;
    const boost = planBoost(body.boost, s?.boostFactor ?? null);
    if (rangeLy == null || !(rangeLy >= 5 && rangeLy <= 500))
      return void res.status(400).json({ error: "Jump range unknown: fly a jump, or give it (5-500 ly)." });
    if (jumpsPerTank == null || !(jumpsPerTank >= 1 && jumpsPerTank <= 200))
      return void res.status(400).json({ error: "Jumps per tank unknown: give it (1-200)." });
    let index;
    try {
      index = loadNeutronIndex();
    } catch (e) {
      return void res.status(500).json({ error: errorText(e) });
    }
    // Predicted neutron stars (owner, 2026-11-29): their own switch, from 80 % sure unless the drawer says otherwise.
    // Systems he marked not neutron stars (the drawer's ✗): left out of the predicted ones.
    const exclude = Array.isArray(body.exclude)
      ? body.exclude.filter((a): a is number => typeof a === "number" && Number.isSafeInteger(a) && a > 0).slice(0, 500)
      : [];
    // Options → Star predictions "None" (owner 2026-12-01): no predicted neutron star, whatever the drawer sends.
    const predictionsOff = (opts.getJournalStore?.() ?? null)?.starPredictions === "off";
    const predicted =
      body.predicted === true && !predictionsOff
        ? { minChance: Math.min(99, Math.max(50, finite(body.minChancePct) ?? PREDICTED_MIN_CHANCE * 100)) / 100 }
        : null;
    if (!index && !(predicted && loadBoxelFacts(ctx.root)))
      return void res.status(404).json({ error: "No neutron star data yet: download it first." });
    /*
      A page that goes away (closed, or a new plan asked for) takes its search with it: the first passes have no clock,
      so a long plan ran on for nobody and the next one ran beside it (review 2026-11-10 B13). Listened for before the
      first wait: a page that went while the stops were looked up was never noticed.
    */
    const gone = new AbortController();
    res.on("close", () => {
      if (!res.writableFinished) gone.abort();
    });
    // Any system a stop (S-4): one with a name and a place only gets its address, for its worth in the drawer.
    const addressed = await withStopAddresses(waypoints, {
      local: localStopLookup(await tileIndexAsync(), opts.getJournalStore?.() ?? null, opts.getImportedSystems?.() ?? []),
      remote: remoteStopLookup,
    });
    if (gone.signal.aborted) return;
    const ordered = withoutRepeats(body.optimise === true ? optimiseOrder(addressed) : addressed);
    if (ordered.length < 2)
      return void res.status(400).json({ error: "That is where the route starts: add another system to go to." });
    const t0 = Date.now();
    try {
      // The stars newer than the file, along the way; the first plan of a way waits for them.
      const newer = await newerNeutrons.along(index, ordered, NEWER_WAIT_MS);
      if (gone.signal.aborted) return;
      const planned = plannerIndex(index, {
        rangeLy,
        boost,
        predicted,
        notNeutron: exclude.map(String),
        newer,
        root: ctx.root,
      });
      if (!planned) return void res.status(404).json({ error: "No neutron star data yet: download it first." });
      const route = await planNeutronRoute(planned.index, ordered, {
        rangeLy,
        // How the range grows as the tank empties: this ship's, also for a range typed in (it scales it).
        rangeByFuel: s?.rangeByFuel ?? null,
        halfTank: body.halfTank === true,
        // The reserve, in per cent of the tank (plan 1.3.4 S-7): 0-50 (neutronRouteModel.ts MAX_RESERVE).
        reserve: Math.min(50, Math.max(0, finite(body.reservePct) ?? 0)) / 100,
        jumpsPerTank,
        jumpsNow: Math.min(jumpsPerTank, Math.max(0, jumpsNow ?? jumpsPerTank)),
        boost,
        fsdHealth: finite(body.fsdHealth) ?? s?.fsdHealth ?? null,
        wearPerBoost: finite(body.wearPerBoost) ?? s?.wearPerBoost ?? null,
        // The drive's own law for this ship's range (neutronShip.ts): each supercharge's fuel at the mass aboard.
        law: lawFor(opts.getJournalStore?.() ?? null, rangeLy),
        fuelNowT: finite(body.jumpsNow) == null ? (s?.fuelNowT ?? null) : null,
      }, undefined, gone.signal);
      // "Use Jumponium" (owner, 2026-10-13: a toggle): the route flown with FSD injections where one saves a jump.
      const store = opts.getJournalStore?.() ?? null;
      const jp = store?.jumponium ?? null;
      const use = body.useJumponium === true;
      // Only what the materials held make (null before a Materials line: every hop, as before).
      const stock = jp?.raw ?? null;
      const would = applyJumponium(route, rangeLy, boost, (t) => recipeFor(jp, t), stock);
      const applied = use ? would : null;
      const view = jp?.raw ? jumponiumView(jp) : null;
      const flown = applied ? applied.route : route;
      res.json({
        ...flown,
        hops: inTonnes<(typeof flown.hops)[number]>(flown.hops, jumpTonnes(opts.getJournalStore?.() ?? null, rangeLy)),
        jumponium: {
          on: use,
          // Off: how many jumps it would take off, for the toggle's label.
          possible: would.plan.saved,
          // Hops an injection would help with more materials.
          short: would.plan.short,
          plan: applied?.plan ?? null,
          held: view ? Object.fromEntries(view.stock.map((e) => [e.key, e.count])) : null,
          makes: view ? view.tiers.map((t) => ({ tier: t.tier, name: t.name, count: t.count })) : null,
          // The FSD-under-80 % note says what an AFMU could do (the Laboratory, 1.2.16).
          afmu: view?.afmu?.length ? view.afmTiers.map((t) => ({ tier: t.tier, name: t.name, count: t.count })) : null,
        },
        waypoints: ordered,
        // What it was planned with, for "Fly this route"; no boost: the ship's own.
        ship: { rangeLy, jumpsPerTank, jumpsNow, ...(body.boost === 4 || body.boost === 6 ? { boost: body.boost } : {}) },
        // Asked for: whether the facts table is there, how many predicted stars the way offered, from what chance.
        predicted: predicted ? { facts: planned.facts, candidates: planned.index.predicted ?? 0, minChance: predicted.minChance } : null,
        ms: Date.now() - t0,
      });
    } catch (e) {
      if (gone.signal.aborted) return;
      res.status(500).json({ error: errorText(e) });
    }
  });
}
