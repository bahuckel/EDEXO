/*
  The 3D map's cells, names, system panel, next target, search, sectors and tiles (split out of galaxyRoutes.ts,
  plan 2026-11-10 Phase 7.2; registered from it in the same order).
*/
import type express from "express";
import { getProjectRoot } from "../paths.js";
import type { HttpServerOptions } from "../httpServerTypes.js";
import { encodeTile, parseCellParam, sectorNames, tileIndex } from "../galaxyTiles.js";
import { galaxyCellsAsync } from "../galaxyMapCache.js";
import { loadBioIndexAsync, TIER_BODIES_KNOWN, TIER_CODEX, TIER_DSS, TIER_FSS } from "../bioIndex.js";
import { galaxySystemSpecies, galaxySystemValues } from "../galaxyValueSearch.js";
import { findPlottedSystems, plottedSystems } from "../navRouteLog.js";
import { systemFromName } from "../systemFromName.js";
import { systemLogged } from "../systemLogged.js";
import { checkWolfRayets, nearestWolfRayets, prepareWolfRayets, type SeenStar } from "../wolfRayetList.js";
import type { WolfRayetListDTO } from "../../shared/dto/wolfRayets.js";
import { plottedTag } from "../../shared/plottedTag.js";
import { loadRegionMap } from "../regionMapData.js";
import { galaxyFind, galaxySector } from "../galaxyFind.js";
import { doneAddresses, MAX_PLAN_STOPS, nextTarget, ordinalsOf } from "../galaxyNext.js";
import type { GalaxyFindDTO, GalaxySystemDTO } from "../../shared/dto/galaxy.js";
import { loadSystemTraits } from "../galaxyTraits.js";
import { loadMainGiants, mainGiantOf } from "../mainGiants.js";
import { mainStarRecord } from "../../shared/mainStar.js";
import { isGiantStarType } from "../../shared/starTypeNames.js";
import { STAR_CLASSES } from "../../shared/galaxyTraits.js";
import { loadStationsIndex, stationsStatus } from "../stationsFile.js";
import { noIndex, sendBinary } from "./galaxyHttp.js";


/** His own scan of a system's main star, when it is a giant (for a system Spansh does not have). */
function ownGiant(opts: HttpServerOptions, id64: bigint): string | null {
  const store = opts.getJournalStore?.();
  if (!store) return null;
  const addr = Number(id64);
  const t = mainStarRecord([...store.liveScansInSystem(addr), ...store.soldScansInSystem(addr)])?.starType;
  return t && isGiantStarType(t) ? t : null;
}

export function registerGalaxyMapRoutes(app: express.Express, opts: HttpServerOptions): void {
  /** The non-empty 1,280 ly cells and their system counts (layout in galaxyTiles.ts). */
  app.get("/api/galaxy/cells", async (_req, res) => {
    // Held, kept on disk, or built (galaxyMapCache.ts): the map's first frame no longer waits for the tile index.
    const buf = await galaxyCellsAsync();
    if (!buf) return void noIndex(res);
    sendBinary(res, buf);
  });

  /** Each cell's sector name, same order as `/api/galaxy/cells` ("" where none). */
  app.get("/api/galaxy/sector-names", (_req, res) => {
    const t = tileIndex();
    if (!t) return void noIndex(res);
    res.json(sectorNames(t));
  });

  /** Names by system ordinal, for the map's labels: `?i=1,2,3` (at most 400). */
  app.get("/api/galaxy/names", async (req, res) => {
    const index = await loadBioIndexAsync();
    if (!index) return void noIndex(res);
    const ids = String(req.query.i ?? "")
      .split(",")
      .slice(0, 400)
      .map(Number)
      .filter((i) => Number.isInteger(i) && i >= 0 && i < index.systemCount);
    const out: Record<number, string> = {};
    for (const i of ids) out[i] = index.nameOf(i);
    res.setHeader("X-Galaxy-Systems", String(index.systemCount)); // a map drawn from another index draws itself again
    res.json(out);
  });

  /** One system for the map's panel: `?i=<ordinal>`, or `?addr=<id64>` (a search hit, a journal system). */
  app.get("/api/galaxy/system", async (req, res) => {
    const index = await loadBioIndexAsync();
    if (!index) return void noIndex(res);
    let i = Number(req.query.i);
    if (req.query.addr != null) {
      try {
        i = index.ordinalOf(BigInt(String(req.query.addr)));
      } catch {
        i = -1;
      }
      if (i < 0) return void res.status(404).json({ ok: false, error: "not in the galaxy index" });
    }
    if (!Number.isInteger(i) || i < 0 || i >= index.systemCount) {
      return void res.status(400).json({ ok: false, error: "i must be a system ordinal" });
    }
    const s = index.systemAt(i);
    const species = galaxySystemSpecies(index, s.species);
    const regions = loadRegionMap(getProjectRoot())?.regions;
    // The traits file is by bio-index ordinal: only when it matches this index (a stale one names other systems' stars).
    const traits = loadSystemTraits();
    const main = traits && traits.count === index.systemCount ? traits.main[i] : undefined;
    const dto: GalaxySystemDTO = {
      ordinal: i,
      mainStar: main != null && main !== 255 ? (STAR_CLASSES[main]?.key ?? null) : null,
      giantInSystem: main !== undefined && traits ? (traits.stars[i]! & (1 << STAR_CLASSES.findIndex((c) => c.key === "SG"))) !== 0 : false,
      mainGiant: ownGiant(opts, s.id64) ?? mainGiantOf(loadMainGiants(getProjectRoot()), s.id64),
      id64: s.id64.toString(),
      name: s.name,
      x: s.x,
      y: s.y,
      z: s.z,
      region: (s.regionId && regions?.[s.regionId]) || null,
      bodyCount: s.bodyCount || null,
      evidence: {
        fss: (s.tiers & TIER_FSS) !== 0,
        dss: (s.tiers & TIER_DSS) !== 0,
        codex: (s.tiers & TIER_CODEX) !== 0,
        bodiesKnown: (s.tiers & TIER_BODIES_KNOWN) !== 0,
      },
      species,
      valueCr: species.reduce((a, sp) => a + (sp.baseCr ?? 0), 0),
      distanceFromSolLy: Math.hypot(s.x, s.y, s.z),
    };
    res.json(dto);
  });

  /**
   * Next target: the nearest system to the ship worth at least `min` (100 k CR units, 1×) that the
   * commander has not analysed (DSS or foot scans; `skipVisited=1` also skips anything visited), not
   * counting `exclude` (ordinals skipped this session, at most 2,000). `plan=N` (≤ 20) adds a plan of
   * N stops from the ship (G5.3): chosen by a greedy chain, ordered by 2-opt (5.8); `loop=1` returns
   * to the ship.
   */
  app.get("/api/galaxy/next", async (req, res) => {
    const index = await loadBioIndexAsync();
    if (!index) return void noIndex(res);
    const store = opts.getJournalStore?.() ?? null;
    const exclude = new Set(
      String(req.query.exclude ?? "")
        .split(",")
        .slice(0, 2000)
        .map(Number)
        .filter((i) => Number.isInteger(i) && i >= 0),
    );
    if (store) {
      const done = doneAddresses(store);
      for (const i of ordinalsOf(index, done.analysed)) exclude.add(i);
      if (req.query.skipVisited === "1") for (const i of ordinalsOf(index, done.visited)) exclude.add(i);
    }
    const min = Math.max(0, Math.min(65535, Number(req.query.min) || 0));
    const plan = Math.max(0, Math.min(MAX_PLAN_STOPS, Math.floor(Number(req.query.plan) || 0)));
    const from = store?.commanderPos ?? opts.getCommanderPosition?.() ?? null;
    res.json(
      nextTarget(index, galaxySystemValues(index), from, min, exclude, 6, plan, req.query.loop === "1"),
    );
  });

  // The boxels (boxelRoutes.ts) and the discoveries, achievements and codex maps (discoveriesRoutes.ts) were here
  // (split out, discuss item 30, 1.3.1); registered in the same order, from httpServer.ts.

  /*
    Predicted first-discovery Wolf-Rayet stars (server/wolfRayetList.ts): the nearest sectors to `x,y,z` (else where he
    is) with systems of a share of `min` or more (default 0.25), `limit` sectors (default 8, at most 50) with their
    nearest few, how many such systems the galaxy holds, and the predictions the game has answered since: every star
    he targeted, plotted a route through or visited. Of those listed, and of the ones on his route now, EDSM and Spansh
    are asked whether they have them; the answers are in the next reply.
  */
  // The first question makes the list, in slices; a throw goes to Express either way.
  const listReady: express.RequestHandler = (_req, _res, next) => void prepareWolfRayets(getProjectRoot()).then(() => next(), next);
  app.get("/api/galaxy/wolf-rayets", listReady, (req, res) => {
    const num = (v: unknown) => (v != null && v !== "" && Number.isFinite(Number(v)) ? Number(v) : null);
    const here = opts.getJournalStore?.()?.commanderPos ?? opts.getCommanderPosition?.() ?? null;
    const x = num(req.query.x);
    const y = num(req.query.y);
    const z = num(req.query.z);
    const from: [number, number, number] | null =
      x != null && y != null && z != null ? [x, y, z] : here ? [here.x, here.y, here.z] : null;
    if (!from) return void res.json({ ok: false, error: "No position to measure from." });
    const min = Math.max(0.1, Math.min(0.99, num(req.query.min) ?? 0.25));
    const limit = Math.max(1, Math.min(50, Math.floor(num(req.query.limit) ?? 8)));
    const store = opts.getJournalStore?.() ?? null;
    const seen: SeenStar[] = [...plottedSystems(), ...(store?.targetedSystems.values() ?? [])];
    for (const [address, starClass] of store?.systemStarClass ?? []) {
      const name = store!.visitedSystems.get(address);
      if (name) seen.push({ name, starClass });
    }
    const plotted = new Set((store?.liveNavRoute ?? []).map((w) => w.systemAddress));
    if (store?.fsdTarget) plotted.add(store.fsdTarget.systemAddress);
    const visited = (a: number) => !!store?.visitedSystems.has(a);
    const logged = (a: string) => systemLogged.answer(a);
    const found = nearestWolfRayets(getProjectRoot(), from, min, limit, { seen, visited, logged, plotted: (a) => plotted.has(a) });
    if (!found) return void res.json({ ok: false, error: "The Wolf-Rayet table is not in this build." });
    const checked = checkWolfRayets(getProjectRoot(), seen);
    const listed = found.sectors.flatMap((g) => g.systems).filter((s) => s.seen);
    const onRoute = checked.filter((c) => c.right && plotted.has(Number(c.address)) && !visited(Number(c.address)));
    void systemLogged.request([...onRoute, ...listed]);
    for (const s of [...listed, ...checked]) s.logged = logged(s.address);
    const list: WolfRayetListDTO = { min, ...found, checked };
    res.json({ ok: true, ...list });
  });

  /** Regions are the client's; this finds sectors and systems by name: `?q=`. */
  app.get("/api/galaxy/find", (req, res) => {
    const t = tileIndex();
    const q = String(req.query.q ?? "").slice(0, 80);
    const store = opts.getJournalStore?.() ?? null;
    // Without the galaxy index downloaded his own and the plotted systems below are still found (plan 1.3.3 R-2).
    const found: GalaxyFindDTO = galaxyFind(t, store, q, opts.getImportedSystems?.() ?? []);
    // Systems only a plotted route knows (plan 1.3.3 R-2): after the index's and his own, tagged.
    const have = new Set(found.systems.map((s) => s.name.toLowerCase()));
    for (const p of findPlottedSystems(q)) {
      if (have.has(p.name.toLowerCase())) continue;
      const visited = !!store?.visitedSystems.has(p.address);
      found.systems.push({
        name: p.name,
        x: p.pos[0],
        y: p.pos[1],
        z: p.pos[2],
        ordinal: null,
        addr: String(p.address),
        mine: false,
        plotted: plottedTag({ visited, edsm: p.edsm, by: p.knownBy }) ?? "Plotted in-game, visited",
      });
    }
    // A procedural name nothing above knows (owner 2026-12-01, queue item 5): placed from its address, marked ≈.
    if (!found.systems.some((s) => s.name.toLowerCase() === q.trim().toLowerCase())) {
      const named = systemFromName(q);
      if (named)
        found.systems.unshift({
          name: named.name,
          x: Math.round(named.pos[0] * 1000) / 1000,
          y: Math.round(named.pos[1] * 1000) / 1000,
          z: Math.round(named.pos[2] * 1000) / 1000,
          ordinal: null,
          addr: String(named.address),
          mine: false,
          fromName: { how: named.how, exact: named.exact, withinLy: named.withinLy },
        });
    }
    // Stations by name, when they are downloaded (owner, 2026-10-13); a duplicated name says its system.
    let stations: NonNullable<GalaxyFindDTO["stations"]> = [];
    if (stationsStatus().present) {
      const mine = new Set((opts.getJournalStore?.()?.ownAssets.colonies ?? []).map((c) => c.name.toLowerCase()));
      try {
        stations = (loadStationsIndex()?.search(q) ?? []).map((r) => ({
          own: mine.has(r.system.toLowerCase()),
          name: r.name,
          system: r.system,
          label: r.dup ? `${r.name} (${r.system})` : r.name,
          type: r.type,
          pad: r.pad,
          x: r.x,
          y: r.y,
          z: r.z,
          layerId: r.sys,
        }));
      } catch {
        stations = [];
      }
    }
    res.json({ ...found, stations });
  });

  /** A sector column's panel: `?c=cx:cz` (every height together, as the map's rings are). */
  app.get("/api/galaxy/sector", (req, res) => {
    const m = /^(-?\d{1,3}):(-?\d{1,3})$/.exec(String(req.query.c ?? ""));
    if (!m) return void res.status(400).json({ ok: false, error: "c must be cx:cz" });
    const t = tileIndex();
    if (!t) return void noIndex(res);
    const dto = galaxySector(t, Number(m[1]), Number(m[2]));
    if (!dto) return void res.status(404).json({ ok: false, error: "empty sector" });
    res.json(dto);
  });

  /** One cell's systems at 0.02 ly: `?c=cx:cy:cz`. An empty cell is a 404, not an error. */
  app.get("/api/galaxy/tile", (req, res) => {
    const c = parseCellParam(req.query.c);
    if (!c) return void res.status(400).json({ ok: false, error: "c must be cx:cy:cz" });
    const t = tileIndex();
    if (!t) return void noIndex(res);
    const buf = encodeTile(t, c);
    if (!buf) return void res.status(404).json({ ok: false, error: "empty cell" });
    sendBinary(res, buf);
  });
}
