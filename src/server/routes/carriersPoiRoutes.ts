import { localOnly } from "../lanAuth.js";
import { readNspStatus, startNspDownload } from "../edastroNsp.js";
import express from "express";
import {
  countCarriers,
  fetchCarrierData,
  parseCarrierQueryParams,
  queryCarriers,
  readCarrierStatus,
} from "../edastroCarriers.js";
import { countPoi, fetchPoiData, queryPoi, readPoiStatus } from "../edastroPoi.js";
import { lookupCarrierOnSpansh } from "../spanshCarrier.js";
import { EDASTRO_USER_AGENT } from "../edastroCarriers.js";
import { lookupCarrierOnGalmap } from "../edastroGalmap.js";
import { summariseStatistics } from "../statistics.js";
import { statisticsScanProgress } from "../statisticsScan.js";

import type { HttpServerOptions, RouteContext } from "../httpServerTypes.js";
import { type StationFilter, type StationsIndex } from "../stationsIndex.js";
import { downloadStations, loadStationsIndex, probeStationsRelease, stationsStatus } from "../stationsFile.js";
import { corridorOf, routeAhead, type RoutePoint } from "../routeCorridor.js";
import { touchGalaxyMemory } from "../galaxyMemory.js";
import { readAutoRefreshSettings, writeAutoRefreshSettings } from "../dataAutoRefresh.js";
import { findTritium } from "../tritiumSearch.js";
import { listOldCopies, removeOldCopies } from "../oldCopies.js";
import { errorText, fail } from "../errorText.js";

/** The station filter of a search's query: `services` (a|b), `mode`, `pad`, `maxLs`, `settlements`, `construction`. */
export function filterFromQuery(q: Record<string, unknown>): StationFilter {
  const services = String(q.services ?? "")
    .split("|")
    .map((s) => s.trim())
    .filter(Boolean)
    .slice(0, 32);
  const pad = String(q.pad ?? "").toUpperCase();
  const maxLs = Number(q.maxLs);
  return {
    services,
    mode: q.mode === "any" ? "any" : "all",
    minPad: pad === "L" || pad === "M" || pad === "S" ? pad : "",
    maxDistanceLs: Number.isFinite(maxLs) && maxLs > 0 ? maxLs : null,
    settlements: q.settlements === "1",
    construction: q.construction === "1",
  };
}

/** `?x&y&z` when all three are numbers (a point picked on the galaxy map), else null. */
function pointFromQuery(q: Record<string, unknown>): { x: number; y: number; z: number } | null {
  if (q.x === undefined || q.y === undefined || q.z === undefined) return null;
  const p = { x: Number(q.x), y: Number(q.y), z: Number(q.z) };
  return [p.x, p.y, p.z].every(Number.isFinite) ? p : null;
}

export function registerCarriersPoiRoutes(
  app: express.Express,
  opts: HttpServerOptions,
  _ctx: RouteContext,
): void {
  app.get("/api/carriers/status", (_req, res) => {
    res.json(readCarrierStatus());
  });

  /*
    Stations (plan 7, 1.2.16): an optional download beside the galaxy index (Spansh's station dump, built by
    docs/perf/build_stations.py), then every question answered locally.
  */
  app.get("/api/stations/status", async (_req, res) => {
    await probeStationsRelease();
    res.json(stationsStatus());
  });
  app.post("/api/stations/download", localOnly, (_req, res) => {
    void downloadStations(() => opts.scheduleBroadcast?.());
    res.json({ ok: true, status: stationsStatus() });
  });
  /**
   * The commander's own stations (owner, 2026-10-13: "own stations should have the name bolded and gold"): every
   * station in a system he claimed (shared/ownAssets.ts) is marked `own`.
   */
  const markOwn = <T extends { system: string }>(rows: T[]): (T & { own: boolean })[] => {
    const mine = new Set(
      (opts.getJournalStore?.()?.ownAssets.colonies ?? []).map((c) => c.name.toLowerCase()),
    );
    return rows.map((r) => ({ ...r, own: mine.has(r.system.toLowerCase()) }));
  };

  /** Stations by name (or name and system), nearest to the ship first: `?q=`. */
  app.get("/api/stations/search", (req, res) => {
    touchGalaxyMemory();
    let index;
    try {
      index = loadStationsIndex();
    } catch {
      index = null;
    }
    if (!index) return void res.status(404).json({ error: "No station data yet." });
    const from = pointFromQuery(req.query as Record<string, unknown>) ?? opts.getCommanderPosition?.() ?? null;
    res.json({ from, stations: markOwn(index.search(String(req.query.q ?? "").slice(0, 80), 50, from)) });
  });
  /** The stations of the system at a point (the galaxy map's Stations dot): `?x&y&z`. */
  app.get("/api/stations/at", (req, res) => {
    touchGalaxyMemory();
    const p = { x: Number(req.query.x), y: Number(req.query.y), z: Number(req.query.z) };
    if (![p.x, p.y, p.z].every(Number.isFinite)) return void res.status(400).json({ error: "x, y, z" });
    let index;
    try {
      index = loadStationsIndex();
    } catch {
      index = null;
    }
    if (!index) return void res.status(404).json({ error: "No station data yet." });
    // Layer points are rounded to 0.1 ly; a system's own position is exact.
    res.json({ stations: markOwn(index.stationsNear(p, 0.5)) });
  });
  app.get("/api/stations/nearest", (req, res) => {
    touchGalaxyMemory();
    let index;
    try {
      index = loadStationsIndex();
    } catch (e) {
      return void res.status(500).json({ error: errorText(e) });
    }
    if (!index) return void res.status(404).json({ error: "No station data yet: download it first." });
    const q = req.query;
    const x = Number(q.x);
    const y = Number(q.y);
    const z = Number(q.z);
    const from =
      q.x !== undefined && [x, y, z].every(Number.isFinite)
        ? { x, y, z }
        : (opts.getCommanderPosition?.() ?? null);
    if (!from)
      return void res
        .status(400)
        .json({ error: "No position: give x, y, z, or fly a jump so the journals have one." });
    res.json({
      from,
      stations: markOwn(index.nearest({ ...filterFromQuery(q), from, limit: Number(q.limit) || 30 })),
      services: index.meta.services,
      dump: index.meta.dump ?? null,
    });
  });

  /*
    The stations along a route (GitHub issue #2, 2026-12-02): `?route=game` the route plotted in the game
    (NavRoute.json), `?route=neutron` the neutron route being flown; from where the ship is on it, within `corridor` ly
    of its line (1-500, default 50), with the same filters as the nearest.
  */
  // No route to search along is a state, not a failure (the tab shows the words): answered 200 with `code`.
  const noRoute = (code: "no-route" | "route-end", error: string) => ({ code, error, stations: [], total: 0 });
  let alongCache: { index: StationsIndex; key: string; found: ReturnType<StationsIndex["alongRoute"]> } | null = null;
  app.get("/api/stations/along", (req, res) => {
    touchGalaxyMemory();
    let index;
    try {
      index = loadStationsIndex();
    } catch (e) {
      return void res.status(500).json({ error: errorText(e) });
    }
    if (!index) return void res.status(404).json({ error: "No station data yet: download it first." });
    const q = req.query;
    const source = q.route === "neutron" ? "neutron" : "game";
    let points: RoutePoint[];
    if (source === "neutron") {
      const live = opts.neutronLive;
      const hops = live?.active() ? live.hops() : null;
      if (!live || !hops?.length)
        return void res.json(noRoute("no-route", "No neutron route is being flown: plan one in the Neutron drawer and start it."));
      const at = live.position(opts.shipHere?.() ?? { name: null, pos: null })?.at ?? 0;
      points = hops.slice(Math.max(0, at)).map((h) => ({ name: h.name, x: h.x, y: h.y, z: h.z }));
    } else {
      const r = opts.getSessionRoute?.();
      if (!r?.navRoute.length)
        return void res.json(noRoute("no-route", "No route is plotted in the game: plot one in the galaxy map."));
      points = routeAhead(r.navRoute, r.system).map((w) => ({ name: w.name, x: w.x, y: w.y, z: w.z }));
    }
    const corridorAsked = Number(q.corridor);
    const width = Number.isFinite(corridorAsked) && corridorAsked > 0 ? Math.min(500, Math.max(1, corridorAsked)) : 50;
    const corridor = corridorOf(points, width);
    if (!corridor) return void res.json(noRoute("route-end", "You are at the route's end."));
    /*
      The answer for the same route, ship's system and query kept (one of them): the tab asks again on every change to
      the session's route, which a scan moves too, and a long route takes a fifth of a second.
    */
    const from = opts.getCommanderPosition?.() ?? null;
    const key = `${req.originalUrl}|${points.map((p) => p.name).join("|")}|${from ? [from.x, from.y, from.z].join(",") : ""}`;
    let found = alongCache && alongCache.index === index && alongCache.key === key ? alongCache.found : null;
    if (!found) {
      found = index.alongRoute({ ...filterFromQuery(q), corridor, from, limit: Number(q.limit) || 100 });
      alongCache = { index, key, found };
    }
    res.json({
      route: {
        source,
        from: points[0]!.name,
        to: points[points.length - 1]!.name,
        systems: points.length,
        lengthLy: Math.round(corridor.lengthLy),
      },
      corridorLy: width,
      total: found.total,
      spread: found.spread,
      stations: markOwn(found.rows),
      dump: index.meta.dump ?? null,
    });
  });

  app.post("/api/carriers/fetch", localOnly, async (req, res) => {
    const force = req.body?.force === true;
    try {
      const result = await fetchCarrierData({ force });
      if (!result.ok) {
        // 409 rather than 500: a cooldown is the server working, not failing, and the panel shows
        // the message beside a button it leaves enabled.
        res.status(409).json({ ok: false, error: result.error, status: result.status });
        return;
      }
      res.json({ ok: true, unchanged: result.unchanged === true, status: result.status });
    } catch (e) {
      fail(res, e);
    }
  });

  /*
    Points of interest, from EDAstro's Galactic Exploration Catalog. Same shape as the carrier
    routes, same rule: the commander presses a button, the fetch happens on their machine, and it
    never goes through a server of ours.
  */
  /*
    Statistics: income by source, activity and balances, over a window.

    The scan behind it reads 303 MB of journals and is cached on a manifest of the folder, so the
    first call after a new journal costs a few seconds and the rest are arithmetic.
  */
  /** How far the journal scan behind Statistics is, while one runs (null otherwise). */
  app.get("/api/statistics/progress", (_req, res) => {
    res.json({ progress: statisticsScanProgress() });
  });

  app.get("/api/statistics", async (req, res) => {
    if (typeof opts.getStatisticsScan !== "function") {
      res.status(501).json({ error: "Not available" });
      return;
    }
    const window = typeof req.query?.window === "string" ? req.query.window : "all";
    try {
      const scan = await opts.getStatisticsScan();
      res.json(summariseStatistics(scan, window));
    } catch (e) {
      res.status(500).json({ error: errorText(e) });
    }
  });

  /** How the app's lists fared against what grew (plan 1.9): read from the prediction log, no scan. */
  app.get("/api/predictions/quality", (_req, res) => {
    if (typeof opts.getPredictionQuality !== "function") {
      res.status(501).json({ error: "Not available" });
      return;
    }
    try {
      res.json(opts.getPredictionQuality());
    } catch (e) {
      res.status(500).json({ error: errorText(e) });
    }
  });

  app.get("/api/poi/status", (_req, res) => {
    res.json(readPoiStatus());
  });

  /*
    Notable stellar phenomena from EDAstro's codex file (edastroNsp.ts): an opt-in 855 MB download that
    runs in the background, so the fetch answers at once and the panel polls the status.
  */
  app.get("/api/nsp/status", (_req, res) => {
    res.json({ ok: true, status: readNspStatus() });
  });

  app.post("/api/nsp/fetch", localOnly, (req, res) => {
    res.json({ ok: true, status: startNspDownload({ force: req.body?.force === true }) });
  });

  app.post("/api/poi/fetch", localOnly, async (req, res) => {
    const force = req.body?.force === true;
    try {
      const result = await fetchPoiData({ force });
      if (!result.ok) {
        res.status(409).json({ ok: false, error: result.error, status: result.status });
        return;
      }
      res.json({ ok: true, status: result.status });
    } catch (e) {
      fail(res, e);
    }
  });

  app.get("/api/poi/query", (req, res) => {
    const groupsRaw = req.query?.groups;
    const groups =
      typeof groupsRaw === "string" && groupsRaw.trim()
        ? groupsRaw
            .split(",")
            .map((g) => g.trim())
            .filter(Boolean)
        : [];
    const minRating = Number(req.query?.minRating);
    const limit = Number(req.query?.limit);
    const origin = opts.getCommanderPosition();
    const query = {
      origin,
      groups,
      organicOnly: req.query?.organicOnly === "1",
      minRating: Number.isFinite(minRating) ? minRating : 0,
      search: typeof req.query?.q === "string" ? req.query.q : "",
      limit: Number.isFinite(limit) ? limit : 100,
    };
    res.json({ rows: queryPoi(query), matchCount: countPoi(query), status: readPoiStatus(), origin });
  });

  /*
    One carrier, checked against Spansh on the commander's own press.

    Deliberately not automatic and deliberately not a correction: the two sources disagree in both
    directions (Spansh newer on 9 of 16 sampled, EDAstro newer on 3), so this answers "does anyone
    else know something" for a single row rather than quietly rewriting the list.
  */
  app.get("/api/carriers/live", async (req, res) => {
    const callsign = typeof req.query?.callsign === "string" ? req.query.callsign : "";
    const cachedSystem = typeof req.query?.system === "string" ? req.query.system : "";
    const origin = opts.getCommanderPosition();
    const distanceFrom = (x: number | null, y: number | null, z: number | null) =>
      origin && x != null && y != null && z != null
        ? Math.sqrt((x - origin.x) ** 2 + (y - origin.y) ** 2 + (z - origin.z) ** 2)
        : null;
    // Compared case-insensitively on the trimmed name: the sources agree on spelling, but a stray
    // space would otherwise read as "it moved".
    const differsFrom = (system: string) =>
      cachedSystem.trim().length > 0 && system.trim().toLowerCase() !== cachedSystem.trim().toLowerCase();

    try {
      /*
        EDAstro's own map feed first.

        It is the only source that knew OASIS Vera Rubin had jumped -- the daily CSV and Spansh both
        still had the previous system, from the same EDDN event. It covers ~2,300 carriers: the
        curated networks and whatever moved recently. Fetched once per session, held in memory, never
        written to disk, so a restart falls back to the CSV and nothing upstream can corrupt what is
        stored.
      */
      const onMap = await lookupCarrierOnGalmap(callsign, EDASTRO_USER_AGENT);
      if (onMap) {
        res.json({
          ok: true,
          fix: {
            callsign: onMap.callsign,
            system: onMap.system,
            // The map carries no per-carrier sighting time, so there is none to report. Saying
            // "unknown" is honest where inventing "now" would not be.
            updatedAt: null,
            distanceLy: distanceFrom(onMap.x, onMap.y, onMap.z),
            differs: differsFrom(onMap.system),
            marketId: null,
            source: "galmap",
            network: onMap.network,
            // 767 of the feed's carriers sit in a cluster pin that is nobody's position.
            positionUnknown: onMap.x == null,
          },
        });
        return;
      }

      // Not on the map: Spansh still covers the other ~88,000.
      const result = await lookupCarrierOnSpansh(callsign);
      if (!result.ok) {
        res.status(result.notFound ? 404 : 502).json({ ok: false, error: result.error });
        return;
      }
      const { fix } = result;
      res.json({
        ok: true,
        fix: {
          callsign: fix.callsign,
          system: fix.system,
          updatedAt: fix.updatedAt,
          distanceLy: distanceFrom(fix.x, fix.y, fix.z),
          differs: differsFrom(fix.system),
          marketId: fix.marketId,
          source: "spansh",
          network: null,
        },
      });
    } catch (e) {
      fail(res, e);
    }
  });

  /** One-off copies in the data folder (oldCopies.ts): listed for Options, removed only when asked. */
  app.get("/api/old-copies", (_req, res) => {
    res.json(listOldCopies());
  });
  app.post("/api/old-copies/remove", localOnly, (req, res) => {
    const result = removeOldCopies(req.body?.paths);
    res.json({ ...result, ...listOldCopies() });
  });

  /** Carriers & Stations keep themselves current (dataAutoRefresh.ts): the two intervals. */
  app.get("/api/data-refresh", (_req, res) => {
    res.json(readAutoRefreshSettings());
  });
  app.post("/api/data-refresh", localOnly, (req, res) => {
    res.json(writeAutoRefreshSettings((req.body ?? {}) as Record<string, unknown>));
  });

  /** Find Tritium (tritiumSearch.ts): rings with hotspots and sellers nearest the point, else the ship. */
  app.get("/api/tritium", async (req, res) => {
    const from = pointFromQuery(req.query as Record<string, unknown>) ?? opts.getCommanderPosition?.() ?? null;
    if (!from) return void res.status(400).json({ error: "No position yet: jump once, or pick a system on the map." });
    try {
      res.json(await findTritium(from));
    } catch (e) {
      res.status(502).json({ error: errorText(e) });
    }
  });

  app.get("/api/carriers/query", (req, res) => {
    // Nearest the system picked on the galaxy map when it sends one (R4), else the ship.
    const origin = pointFromQuery(req.query as Record<string, unknown>) ?? opts.getCommanderPosition();
    // One parser, tested: see parseCarrierQueryParams. Inlining this is how the OASIS filter shipped
    // as a chip that did nothing.
    const query = parseCarrierQueryParams(req.query as Record<string, unknown>, origin);
    res.json({
      rows: queryCarriers(query),
      matchCount: countCarriers(query),
      status: readCarrierStatus(),
      origin,
    });
  });
}
