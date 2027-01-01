import { localOnly } from "../lanAuth.js";
import { readNspStatus, startNspDownload } from "../edastroNsp.js";
import express from "express";
import {
  fetchCarrierData,
  parseCarrierQueryParams,
  carrierPage,
  readCarrierStatus,
} from "../edastroCarriers.js";
import { fetchPoiData, poiPage, readPoiStatus } from "../edastroPoi.js";
import { lookupCarrierOnSpansh } from "../spanshCarrier.js";
import { EDASTRO_USER_AGENT } from "../edastroCarriers.js";
import { lookupCarrierOnGalmap } from "../edastroGalmap.js";
import { statisticsScanProgress } from "../statisticsScan.js";

import type { HttpServerOptions, RouteContext } from "../httpServerTypes.js";
import { type StationFilter, type StationsIndex } from "../stationsIndex.js";
import { markDeploying } from "../deployingStations.js";
import { nearestStations } from "../liveStations.js";
import { edexoApiFirst } from "../lookupPolicy.js";
import { downloadStations, loadStationsIndex, probeStationsRelease, stationsStatus } from "../stationsFile.js";
import { corridorOf, routeAhead, type RoutePoint } from "../routeCorridor.js";
import { touchGalaxyMemory } from "../galaxyMemory.js";
import { readAutoRefreshSettings, writeAutoRefreshSettings } from "../dataAutoRefresh.js";
import { findTritium } from "../tritiumSearch.js";
import { lookFor, type LookingForQuery } from "../lookingFor.js";
import { GOODS_AT_ONCE, isKnownName, type LookingForKind } from "../../shared/lookingFor.js";
import { SHIPS } from "../../shared/lookingForCatalog.gen.js";
import { listOldCopies, removeOldCopies } from "../oldCopies.js";
import { answered, errorText, fail } from "../errorText.js";
import { NO_POSITION, pointFromQuery } from "./httpHelpers.js";

const KINDS: readonly LookingForKind[] = ["goods", "ships", "modules"];
/** `also=Steel&also=Titanium`: the catalogue's of them, each once. */
const goodsIn = (v: unknown): string[] => [...new Set((Array.isArray(v) ? v : [v]).filter((g): g is string => typeof g === "string" && isKnownName("goods", g)))];

/** A Looking for query, or null for a name the catalogue does not have; anything else out of place is left out. */
export function lookingForQuery(q: Record<string, unknown>): LookingForQuery | null {
  const word = (k: string, ok: RegExp) => (typeof q[k] === "string" && ok.test(q[k]) ? q[k] : "");
  const amount = (k: string) => Math.min(1_000_000, Math.max(0, Math.floor(Number(q[k]) || 0)));
  const kind = KINDS.find((k) => k === q.kind);
  const name = String(q.name ?? "");
  if (!kind || !isKnownName(kind, name)) return null;
  return {
    kind,
    name,
    also: kind === "goods" ? goodsIn(q.also).filter((g) => g !== name).slice(0, GOODS_AT_ONCE - 1) : [],
    size: word("size", /^[0-8]$/),
    rating: word("rating", /^[A-I]$/),
    mount: word("mount", /^[FGT]$/),
    ship: SHIPS.find((s) => s === q.ship) ?? "",
    pad: q.pad === "L" ? "L" : q.pad === "M" ? "M" : "",
    maxLs: amount("maxLs"),
    carriers: q.carriers === "1",
    maxDays: amount("maxDays"),
    minStock: amount("minStock"),
  };
}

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

export function registerCarriersPoiRoutes(
  app: express.Express,
  opts: HttpServerOptions,
  _ctx: RouteContext,
): void {
  /*
    Stations: the nearest with a service live from EDEXO-API (liveStations.ts); by name, along a route and on the map
    from an optional download beside the galaxy index (Spansh's station dump, scripts/build-stations-index.py).
  */
  app.get("/api/stations/status", answered(async (_req, res) => {
    await probeStationsRelease();
    res.json({ ...stationsStatus(), live: edexoApiFirst("markets") });
  }));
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
  app.get("/api/stations/search", answered(async (req, res) => {
    touchGalaxyMemory("stations");
    let index;
    try {
      index = loadStationsIndex();
    } catch {
      index = null;
    }
    if (!index) return void res.status(404).json({ error: "No station data yet." });
    const from = pointFromQuery(req.query, opts.getCommanderPosition?.());
    res.json({ from, stations: markOwn(await markDeploying(index.search(String(req.query.q ?? "").slice(0, 80), 50, from))) });
  }));
  /** The stations of the system at a point (the galaxy map's Stations dot): `?x&y&z`. */
  app.get("/api/stations/at", answered(async (req, res) => {
    touchGalaxyMemory("stations");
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
    res.json({ stations: markOwn(await markDeploying(index.stationsNear(p, 0.5))) });
  }));
  app.get("/api/stations/nearest", answered(async (req, res) => {
    touchGalaxyMemory("stations");
    const q = req.query;
    const from = pointFromQuery(q, opts.getCommanderPosition?.());
    if (!from) return void res.status(400).json({ error: NO_POSITION });
    let index: StationsIndex | null = null;
    let broken: string | null = null;
    try {
      index = loadStationsIndex();
    } catch (e) {
      broken = errorText(e);
    }
    const found = await nearestStations(index, { ...filterFromQuery(q), from, limit: Number(q.limit) || 30 });
    if (found) return void res.json({ from, stations: markOwn(await markDeploying(found.rows)), live: found.live, services: index?.meta.services ?? null, dump: index?.meta.dump ?? null });
    if (broken) return void res.status(500).json({ error: broken });
    res.status(404).json({ error: edexoApiFirst("markets") ? "EDEXO-API did not answer just now: try again, or download the station file." : "No station data yet: download it first." });
  }));

  /*
    The stations along a route (GitHub issue #2, 2026-12-02): `?route=game` the route plotted in the game
    (NavRoute.json), `?route=neutron` the neutron route being flown; from where the ship is on it, within `corridor` ly
    of its line (1-500, default 50), with the same filters as the nearest.
  */
  // No route to search along is a state, not a failure (the tab shows the words): answered 200 with `code`.
  const noRoute = (code: "no-route" | "route-end", error: string) => ({ code, error, stations: [], total: 0 });
  // The index weakly: this answer must not keep the whole file once its memory was let go (galaxyMemory.ts).
  let alongCache: { index: WeakRef<StationsIndex>; key: string; found: ReturnType<StationsIndex["alongRoute"]> } | null = null;
  app.get("/api/stations/along", answered(async (req, res) => {
    touchGalaxyMemory("stations");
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
    let found = alongCache && alongCache.index.deref() === index && alongCache.key === key ? alongCache.found : null;
    if (!found) {
      found = index.alongRoute({ ...filterFromQuery(q), corridor, from, limit: Number(q.limit) || 100 });
      alongCache = { index: new WeakRef(index), key, found };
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
      stations: markOwn(await markDeploying(found.rows)),
      dump: index.meta.dump ?? null,
    });
  }));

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

  /** How far the journal scan behind Statistics is, while one runs (null otherwise). */
  app.get("/api/statistics/progress", (_req, res) => {
    res.json({ progress: statisticsScanProgress() });
  });

  /** The whole of Statistics, in rows the browser cuts into windows (shared/statisticsWindows.ts). */
  app.get("/api/statistics", async (_req, res) => {
    if (typeof opts.getStatistics !== "function") {
      res.status(501).json({ error: "Not available" });
      return;
    }
    try {
      res.json(await opts.getStatistics());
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
    const offset = Number(req.query?.offset);
    const origin = opts.getCommanderPosition();
    const query = {
      origin,
      groups,
      organicOnly: req.query?.organicOnly === "1",
      minRating: Number.isFinite(minRating) ? minRating : 0,
      search: typeof req.query?.q === "string" ? req.query.q : "",
      limit: Number.isFinite(limit) ? limit : 100,
      offset: Number.isFinite(offset) ? offset : 0,
    };
    res.json({ ...poiPage(query), status: readPoiStatus(), origin });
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
    // From where the list beside it is measured: the system looked around, else the ship.
    const origin = pointFromQuery(req.query, opts.getCommanderPosition());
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

  /** Looking for (lookingFor.ts): the nearest stations selling a good, a ship or a module. */
  app.get("/api/looking-for", async (req, res) => {
    const q = lookingForQuery(req.query);
    if (!q) return void res.status(400).json({ error: "Nothing by that name is sold anywhere EDEXO knows of." });
    const from = pointFromQuery(req.query, opts.getCommanderPosition?.());
    if (!from) return void res.status(400).json({ error: "No position yet: jump once, or pick a system on the map." });
    try {
      res.json(await lookFor(q, from));
    } catch (e) {
      fail(res, e);
    }
  });

  /** Find Tritium (tritiumSearch.ts): rings with hotspots and sellers nearest the point, else the ship. */
  app.get("/api/tritium", async (req, res) => {
    const from = pointFromQuery(req.query, opts.getCommanderPosition?.());
    if (!from) return void res.status(400).json({ error: "No position yet: jump once, or pick a system on the map." });
    try {
      res.json(await findTritium(from));
    } catch (e) {
      res.status(502).json({ error: errorText(e) });
    }
  });

  app.get("/api/carriers/query", (req, res) => {
    // Nearest the system picked on the galaxy map when it sends one (R4), else the ship.
    const origin = pointFromQuery(req.query, opts.getCommanderPosition());
    // One parser, tested: see parseCarrierQueryParams. Inlining this is how the OASIS filter shipped
    // as a chip that did nothing.
    const query = parseCarrierQueryParams(req.query as Record<string, unknown>, origin);
    res.json({
      ...carrierPage(query),
      status: readCarrierStatus(),
      origin,
    });
  });
}
