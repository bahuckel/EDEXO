/*
  The Boxels screen's routes (split out of galaxyRoutes.ts, discuss item 30, 1.3.1): one boxel, the saved ones and
  their table, the Spansh look-ups, the boxels flown before and the screen's options.
*/
import { localOnly, requestIsFromThisPc } from "../lanAuth.js";
import { BOXEL_MAX_ROWS, boxelSystems, boxelTable, previousBoxelsPage, type SystemStats } from "../boxel.js";
import { boxelIndexOf, parseBoxel, type SavedBoxelDTO } from "../../shared/boxel.js";
import { shortestBoxelOrder } from "../../shared/boxelOrder.js";
import { systemHoldsOf } from "../systemHolds.js";
import { planetOddsOf } from "../../shared/planetOdds.js";
import { systemDiceOf } from "../../shared/systemDice.js";
import {
  boxelFrameFor,
  boxelPositionSet,
  catalogueNumbersOf,
  setBoxelCatalogueSource,
  setBoxelFlownSource,
  setBoxelLookupSource,
  setBoxelSectorSource,
  setHBoxelKindSource,
  setBoxelSeenEverywhereSource,
} from "../boxelPositions.js";
import { catalogueSystemsIn, loadCatalogueTable } from "../boxelCatalogue.js";
import type { Vec3 } from "../../shared/boxelOrder.js";
import { createBoxelLookups } from "../boxelLookup.js";
import { sharedEdexoApi } from "../edexoApiClient.js";
import { lookupStateOf, lookupSystems, setGalaxyHuntLookupService } from "../galaxyHuntLookups.js";
import { boxelPreview } from "../boxelPreview.js";
import { arrivalStarScan, boxelJournalFacts, notableBodiesForSystem, systemBodyTally } from "../snapshotSystemInfo.js";
import { boxelArrivalScans, boxelStarCheck, boxelStarSet, setBoxelNebulaSource, setBoxelReplacedSource } from "../boxelStars.js";
import { loadSpatialCatalogue } from "../spatialCatalogue.js";
import { loadReplacedTable, nearReplaced, noteOwnReplaced, ownReplaced, ownReplacedVersion } from "../boxelReplacedMap.js";
import { hBoxels, hKindOfVerdict } from "../hBoxels.js";
import { boxelHeliumOf, loadHeliumTable, systemHeliumOf } from "../boxelHelium.js";
import { boxelMetalOf, fileMetalOf, loadMetalTable, scansMetalFactor } from "../boxelMetal.js";
import { setBoxelOthersSource } from "../boxelOthers.js";
import { loadBoxelFacts } from "../predictedNeutrons.js";
import { MASS_CODE_LETTERS } from "../../shared/boxelAdvice.js";
import { heliumMetalOf, systemMetalAnswer } from "../systemMetal.js";
import { logBoxelStarMisses } from "../boxelStarMissLog.js";
import type { GameStateStore } from "../gameState.js";
import { getCachedSpeciesDatabase } from "../speciesDb.js";
import path from "node:path";
import express from "express";
import { systemTraitsPath } from "../galaxyTraits.js";
import { bioIndexPath } from "../bioIndex.js";
import { boxelIndexReader, type BoxelIndexReader } from "../boxelIndexSlice.js";
import { plottedSystems } from "../navRouteLog.js";
import { loadSectorNames } from "../expedition.js";
import type { HttpServerOptions, RouteContext } from "../httpServerTypes.js";
import { resolveCommanderDataDir } from "../paths.js";

/** Bodies scanned and notable bodies per visited system, for the boxel lists (owner, 2026-09-30). */
function boxelStats(store: GameStateStore): SystemStats {
  return (addr) => ({
    bodies: systemBodyTally(store, addr),
    notable: notableBodiesForSystem(store, addr, null).length,
  });
}

export function registerBoxelRoutes(
  app: express.Express,
  opts: HttpServerOptions,
  ctx: RouteContext,
): void {
  /*
    One boxel (shared/boxel.ts): `?name=` any system in it (or the boxel with a trailing "-"), `?end=`
    the last system number when known. Journals always; the galaxy index when this machine has it.
  */
  /*
    The galaxy index's systems of the boxels a request is about (1.4.4 plan §1a, target 1b): read from the files
    for those boxels only (server/boxelIndexSlice.ts) — Boxels no
    longer loads the whole index (~490 MB held while it was open; owner 2026-12-02: "Galaxy map / Boxels" feel heavy).
    Read off the request's thread in slices, so the windows keep answering (owner, 2026-10-06: "the moment I open
    Boxels it starts to lag").
  */
  // Always from the files (the disk index answers in a few reads), also while the map holds the index: the held
  // index finds a boxel's systems through its sector's cells, which miss some the name match finds, so the table
  // answered differently with the map open (review R6).
  const boxelIndexFor = (prefixes: string[]): Promise<BoxelIndexReader | null> =>
    boxelIndexReader(prefixes, bioIndexPath(), systemTraitsPath());
  const withBoxelIndex =
    (prefixesOf: (req: express.Request) => string[]): express.RequestHandler =>
    (req, res, next) => {
      void boxelIndexFor(prefixesOf(req))
        .catch(() => null)
        .then((reader) => {
          res.locals.boxelIndex = reader;
          next();
        });
    };
  const prefixOfQuery = (v: unknown) => {
    const b = parseBoxel(String(v ?? "").slice(0, 80));
    return b ? [b.prefix] : [];
  };
  app.get("/api/boxel", withBoxelIndex((req) => prefixOfQuery(req.query.name)), (req, res) => {
    const name = String(req.query.name ?? "").slice(0, 80);
    const endRaw = Number(req.query.end);
    const end =
      String(req.query.end ?? "").trim() !== "" && Number.isFinite(endRaw) ? Math.floor(endRaw) : null;
    const store = opts.getJournalStore?.() ?? null;
    const byId = new Map(getCachedSpeciesDatabase().species.map((s) => [s.id, s.displayName]));
    const dto = boxelSystems({
      query: name,
      end,
      index: (res.locals.boxelIndex as BoxelIndexReader | null) ?? null,
      visited: store ? store.visitedSystems.entries() : [],
      speciesName: (id) => byId.get(id) ?? id,
      stats: store ? boxelStats(store) : undefined,
    });
    if (!dto) {
      res
        .status(400)
        .json({ ok: false, error: "Not a boxel name: type a system such as Eol Prou AB-C d1-23." });
      return;
    }
    res.json(dto);
  });

  /*
    Saved boxels (server/savedBoxels.ts): the commander types a boxel's last system, the list keeps it,
    and each read ticks off what the journals say he has flown.
  */
  // Look-ups of whole boxels (server/boxelLookup.ts): EDEXO-API first, then Spansh; kept 30 days beside the saved boxels.
  const lookups = createBoxelLookups({
    filePath: opts.savedBoxels
      ? path.join(resolveCommanderDataDir(), "edexo-boxel-lookups.json")
      : null,
    isPlant: (genus) => {
      const g = genus.trim().toLowerCase();
      return getCachedSpeciesDatabase().species.some((s) => {
        const n = s.displayName.toLowerCase();
        return n === g || n.startsWith(`${g} `) || n.endsWith(` ${g}`);
      });
    },
    edexoApi: sharedEdexoApi(),
  });
  setBoxelLookupSource((prefix) => lookups.get(prefix));
  // The whole-galaxy hunt looks up its nearest boxels with it too (server/galaxyHuntLookups.ts).
  setGalaxyHuntLookupService(lookups);
  /*
    A generated sector's name → its place on the 1,280 ly grid, for the predicted positions
    (shared/stellarPlacement.ts). Read on the first question; a name two cells share answers nothing.
  */
  let sectorCells: Map<string, readonly [number, number, number] | null> | null = null;
  setBoxelSectorSource((sector) => {
    if (!sectorCells) {
      sectorCells = new Map();
      try {
        for (const [cell, { name }] of loadSectorNames(ctx.root).byCell) {
          const k = name.toLowerCase();
          const [x, y, z] = cell.split(",").map(Number) as [number, number, number];
          sectorCells.set(k, sectorCells.has(k) ? null : [x, y, z]);
        }
      } catch {
        // No sector table in this build: positions are predicted only where an address is known.
      }
    }
    return sectorCells.get(sector.toLowerCase()) ?? null;
  });
  /*
    Catalogue stars by boxel (data/boxel/boxel-catalogue.bin, server/boxelCatalogue.ts): real positions the dice do
    not make, read on the first question. A build without the file predicts as before.
  */
  setBoxelCatalogueSource((base) => {
    const table = loadCatalogueTable(ctx.root);
    return table ? catalogueSystemsIn(table, base) : new Map();
  });
  // Mass code h: which boxels are living and which dead, where he has no place of one of its systems himself.
  setHBoxelKindSource((base) => hKindOfVerdict(hBoxels(ctx.root)?.byBase.get(base)?.verdict ?? null));
  /*
    Boxels that replace their heavy stars, read from the boxels round one (data/boxel/boxel-replaced.bin,
    server/boxelReplacedMap.ts; owner 2026-11-29: "ship the file and my scans override"): the file's verdicts, and his
    own boxels' over them. A build without the file has his own and the distance tables.
  */
  setBoxelReplacedSource({
    share: (at, prior, exclude) => nearReplaced(loadReplacedTable(ctx.root), at, prior, { exclude, own: ownReplaced() }),
    note: noteOwnReplaced,
    version: ownReplacedVersion,
  });
  /*
    What other commanders' stars say of a boxel he has not scanned (server/boxelOthers.ts): its metallicity, as the
    table's own column has it, and its systems' ages from the file the predicted neutron stars use. A missing or broken
    file says nothing.
  */
  setBoxelOthersSource({
    factor: (code, base) => fileMetalOf(loadMetalTable(ctx.root), MASS_CODE_LETTERS.indexOf(code), base),
    ages: (base) => {
      try {
        return loadBoxelFacts(ctx.root)?.readingsOf(base) ?? [];
      } catch {
        return [];
      }
    },
  });
  /*
    The nebulae, real and procgen (data/exomastery/spatial-catalogue.json): the b and c T Tauri share goes by the
    nearest one (shared/nebulaTTauri.ts). A build without the file keeps the Sol-only table.
  */
  setBoxelNebulaSource(() => loadSpatialCatalogue(ctx.root)?.nebulae ?? null);
  /*
    The systems he has flown, by boxel, with the journals' own positions: seen positions for the predictions
    (server/boxelPositions.ts). Built once per journal store and again when a system is added.
  */
  let flown: { store: GameStateStore; size: number; by: Map<string, { n: number; address: number; pos: Vec3 }[]> } | null =
    null;
  const flownBy = (): typeof flown => {
    const store = opts.getJournalStore?.() ?? null;
    if (!store) return null;
    if (!flown || flown.store !== store || flown.size !== store.visitedSystems.size) {
      const by = new Map<string, { n: number; address: number; pos: Vec3 }[]>();
      for (const [address, name] of store.visitedSystems) {
        const p = store.systemPositions.get(address);
        const b = p ? parseBoxel(name) : null;
        if (!b || b.index == null) continue;
        const k = b.prefix.toLowerCase();
        let list = by.get(k);
        if (!list) by.set(k, (list = []));
        list.push({ n: b.index, address, pos: [p!.x, p!.y, p!.z] });
      }
      flown = { store, size: store.visitedSystems.size, by };
    }
    return flown;
  };
  setBoxelFlownSource((prefix) => flownBy()?.by.get(prefix.toLowerCase()) ?? []);
  // Every boxel he has flown: their kinds guess the kind of an unvisited boxel of the same sector.
  setBoxelSeenEverywhereSource(() => {
    const f = flownBy();
    if (!f) return { size: 0, systems: [] };
    // Walked only when the count has changed (server/boxelPositions.ts keeps the grouping until then).
    const by = f.by;
    return {
      size: f.size,
      systems: (function* () {
        for (const list of by.values()) yield* list;
      })(),
    };
  });
  /*
    Systems known to exist without being flown (auto-boxel detector, owner 2026-10-06): every route he
    plotted (the NavRoute finder) and every system he targeted in the galaxy map (journals' FSDTarget,
    Status.json's destination).
  */
  const sightings = (store: GameStateStore | null) => [
    ...plottedSystems(),
    ...(store ? [...store.targetedSystems.values()] : []),
  ];
  const savedList = () => {
    const store = opts.getJournalStore?.() ?? null;
    /*
      A Spansh look-up that knows systems past a saved boxel's end extends it (owner, 2026-10-06: "if it
      knows there are 17 systems, why do I have to click Extend"): they exist, as a route or a flight
      would prove.
    */
    for (const b of opts.savedBoxels!.list([])) {
      const looked = lookups.get(b.prefix);
      const highest = looked ? Math.max(-1, ...Object.keys(looked.systems).map(Number)) : -1;
      if (highest > b.end) opts.savedBoxels!.add(`${b.prefix}${highest}`);
    }
    const items = opts.savedBoxels!.list(
      store ? store.visitedSystems.entries() : [],
      store ? boxelStats(store) : undefined,
      store?.currentSystem ?? null,
      sightings(store),
    );
    return { ok: true, items: items.map((b) => (b.shortest ? withOrder(b, store) : b)), autoCopyNext: opts.savedBoxels!.autoCopyNext() };
  };
  /** Where he is, as a seen position for the boxel he is in (server/boxelPositions.ts). */
  const hereOf = (store: GameStateStore | null) => {
    const p = store?.commanderPos;
    return p && store?.currentSystem ? { name: store.currentSystem, pos: [p.x, p.y, p.z] as const } : null;
  };
  /*
    One boxel for the galaxy map: `?name=` any system of it. What is known of it comes from the journals, the routes and
    targets, the galaxy index and the boxel's kept look-up (asked for with POST /api/expedition/lookup).
  */
  app.get("/api/boxel/preview", withBoxelIndex((req) => prefixOfQuery(req.query.name)), (req, res) => {
    const query = String(req.query.name ?? "").slice(0, 80);
    const b = parseBoxel(query);
    if (!b) return void res.status(400).json({ error: "Not a boxel name: its system has a name of its own." });
    const store = opts.getJournalStore?.() ?? null;
    const visited = new Map<number, string | null>();
    for (const [addr, name] of store?.visitedSystems ?? []) {
      const n = boxelIndexOf(name, b.prefix);
      if (n != null) visited.set(n, arrivalStarScan(store!, addr)?.starType ?? store!.systemStarClass.get(addr) ?? null);
    }
    const sighted = new Map<number, string>();
    for (const s of sightings(store)) {
      const n = boxelIndexOf(s.name, b.prefix);
      if (n != null) sighted.set(n, s.starClass?.trim() || sighted.get(n) || "");
    }
    const look = lookups.get(b.prefix);
    const here = hereOf(store);
    const scans = store ? boxelArrivalScans(b.prefix, store.visitedSystems.entries(), (addr) => arrivalStarScan(store, addr)) : new Map();
    res.json(
      boxelPreview({
        query,
        visited,
        sighted,
        index: (res.locals.boxelIndex as BoxelIndexReader | null)?.known(b.prefix) ?? new Map(),
        looked: new Map(look ? Object.entries(lookupSystems(look)).map(([n, f]) => [Number(n), f] as const).filter(([n]) => Number.isInteger(n)) : []),
        places: (upTo) => boxelPositionSet(b.prefix, upTo, here),
        stars: (upTo, known) => boxelStarSet(b.prefix, upTo, here, scans, known)?.stars ?? null,
        lookup: lookupStateOf(b.prefix),
      }),
    );
  });
  /** A boxel flown in the shortest order (shared/boxelOrder.ts): what is left in that order, and its next system. */
  const withOrder = (b: SavedBoxelDTO, store: GameStateStore | null): SavedBoxelDTO => {
    const r = opts.savedBoxels!.remaining(b.id, store ? store.visitedSystems.entries() : [], sightings(store), store?.currentSystem ?? null);
    if (!r) return b;
    const p = store?.commanderPos;
    const at = p ? ([p.x, p.y, p.z] as const) : null;
    const where = boxelPositionSet(b.prefix, r.end, hereOf(store));
    const o = shortestBoxelOrder(r.todo, where.positions, at);
    const predicted = o.order.slice(0, o.placed).filter((n) => where.predicted.has(n)).length;
    /*
      The star each stop's address predicts (server/boxelStars.ts), sharpened by his scans of the boxel's arrival
      stars; left out where a route he plotted, a target he set or a Spansh look-up already names the star.
    */
    // Mass codes f to h: what a Spansh look-up or a plotted route recorded of the boxel's stars shows its age window.
    const known = new Map<number, string>();
    for (const s of sightings(store)) {
      const n = s.starClass?.trim() ? boxelIndexOf(s.name, b.prefix) : null;
      if (n != null) known.set(n, s.starClass.trim());
    }
    for (const [k, f] of Object.entries(lookups.get(b.prefix)?.systems ?? {})) if (f.mainStar) known.set(Number(k), f.mainStar);
    const stars = store
      ? boxelStarSet(
          b.prefix,
          r.end,
          hereOf(store),
          boxelArrivalScans(b.prefix, store.visitedSystems.entries(), (addr) => arrivalStarScan(store, addr)),
          known,
        )?.stars
      : null;
    const starOf = (n: number) => (known.has(n) ? undefined : stars?.get(n));
    return {
      ...b,
      order: o.order.map((n, i) => ({
        n,
        ly: o.legs[i] ?? null,
        ...(where.predicted.has(n) ? { predicted: true } : {}),
        ...(starOf(n) ? { star: starOf(n) } : {}),
      })),
      placed: o.placed,
      ...(predicted && where.exact != null
        ? {
            predicted,
            predictedExact: where.exact,
            predictedChecked: where.checked,
            ...(where.neighbours ? { predictedNeighbours: where.neighbours } : {}),
          }
        : {}),
      orderLy: o.orderLy,
      numericLy: o.numericLy,
      // No position known: next in line as before; nothing left: the probe past the end, as the run takes it.
      next: o.placed ? `${b.prefix}${o.order[0]}` : b.next,
    };
  };
  app.get("/api/boxels", (_req, res) => {
    if (!opts.savedBoxels)
      return void res.status(501).json({ ok: false, error: "Not available in this build." });
    res.json(savedList());
  });
  /*
    `{ lastSystem }` keeps a boxel to that system. `{ system, end? }` (the Boxels screen's Current boxel
    and Plan): any system of the boxel; with no end, up to the highest system the journals or the
    galaxy index know (at least the one named), and a boxel already saved keeps its own end.
  */
  app.post("/api/boxels", withBoxelIndex((req) => prefixOfQuery(req.body?.system)), async (req, res) => {
    if (!opts.savedBoxels)
      return void res.status(501).json({ ok: false, error: "Not available in this build." });
    let last = typeof req.body?.lastSystem === "string" ? req.body.lastSystem : "";
    if (typeof req.body?.system === "string") {
      const b = parseBoxel(req.body.system.slice(0, 80));
      if (!b) {
        res
          .status(400)
          .json({ ok: false, error: "Not a boxel name: type a system such as Eol Prou AB-C d1-23." });
        return;
      }
      const endRaw = Number(req.body.end);
      const asked =
        req.body.end != null && req.body.end !== "" && Number.isFinite(endRaw) ? Math.floor(endRaw) : null;
      const have = savedList().items.find((x) => x.prefix.toLowerCase() === b.prefix.toLowerCase());
      if (have && asked == null) return void res.json({ ...savedList(), id: have.id });
      const store = opts.getJournalStore?.() ?? null;
      const auto = boxelSystems({
        query: req.body.system,
        end: asked,
        index: (res.locals.boxelIndex as BoxelIndexReader | null) ?? null,
        visited: store ? store.visitedSystems.entries() : [],
        speciesName: (id) => id,
      });
      let end = auto?.end ?? b.index ?? 0;
      if (asked == null) {
        /*
          With no end asked: also the routes he plotted through it and the highest system Spansh knows (owner
          2026-12-04: Screakao UT-Z d13-0 was added as one row; the galaxy index knows none of it, Spansh d13-7450).
          The row's end (⋯) still moves it either way.
        */
        for (const r of sightings(store)) {
          const n = boxelIndexOf(r.name, b.prefix);
          if (n != null && n > end) end = n;
        }
        const spansh = await lookups.highest(b.prefix);
        if (spansh != null && spansh > end) end = spansh;
      }
      last = `${b.prefix}${Math.min(BOXEL_MAX_ROWS - 1, end)}`;
    }
    const added = opts.savedBoxels.add(last);
    if (!added) {
      res
        .status(400)
        .json({ ok: false, error: "Type the boxel's last system in full, such as Eol Prou AB-C d1-57." });
      return;
    }
    res.json({ ...savedList(), id: added.id });
  });
  /*
    The Boxels screen's table: `?ids=` the ticked saved boxels (comma-separated), every system of each,
    with what the journals and the galaxy index say.
  */
  app.get(
    "/api/boxels/table",
    withBoxelIndex((req) => {
      const want = new Set(String(req.query.ids ?? "").split(",").filter(Boolean));
      return opts.savedBoxels ? opts.savedBoxels.list([]).filter((b) => want.has(b.id)).map((b) => b.prefix) : [];
    }),
    (req, res) => {
    if (!opts.savedBoxels)
      return void res.status(501).json({ ok: false, error: "Not available in this build." });
    const want = new Set(
      String(req.query.ids ?? "")
        .split(",")
        .filter(Boolean),
    );
    const store = opts.getJournalStore?.() ?? null;
    const byId = new Map(getCachedSpeciesDatabase().species.map((s) => [s.id, s.displayName]));
    res.json({
      ok: true,
      ...boxelTable({
        boxels: savedList().items.filter((b) => want.has(b.id)),
        index: (res.locals.boxelIndex as BoxelIndexReader | null) ?? null,
        visited: store ? store.visitedSystems.entries() : [],
        speciesName: (id) => byId.get(id) ?? id,
        journal: store ? (addr) => boxelJournalFacts(store, addr) : undefined,
        visitedAt: (addr) => store?.systemVisitedAt.get(addr) ?? null,
        lookup: (prefix) => lookups.get(prefix),
        routed: sightings(store),
        arrival: store ? (addr) => arrivalStarScan(store, addr) : undefined,
        stars: (b, scans, known) => boxelStarSet(b.prefix, b.end, hereOf(store), scans, known)?.stars ?? null,
        starCheck: (b, scans, known) => {
          const check = boxelStarCheck(b.prefix, b.end, hereOf(store), scans, known);
          if (check?.misses.length) logBoxelStarMisses(b.prefix, check.misses, scans);
          return check;
        },
        holds: (b) => {
          const frame = boxelFrameFor(b.prefix);
          if (!frame) return null;
          const helium = heliumMetalOf(store, ctx.root, b.prefix, frame.code, frame.base);
          return (n, at) => systemHoldsOf(frame.code, frame.base | (BigInt(n) << frame.shift), { ...at, metal: at.metal ?? helium });
        },
        planetOdds: (b) => {
          const frame = boxelFrameFor(b.prefix);
          return frame ? (n) => planetOddsOf(frame.code, frame.base | (BigInt(n) << frame.shift)) : null;
        },
        systemHelium: store
          ? (addr) => systemHeliumOf([...store.liveScansInSystem(addr), ...store.soldScansInSystem(addr)])
          : undefined,
        boxelHelium: (b, mine) => {
          const frame = boxelFrameFor(b.prefix);
          return frame ? boxelHeliumOf(Number(frame.base), mine, loadHeliumTable(ctx.root)) : null;
        },
        // The boxel's metallicity (plan-1.4.5 §1d): his scans' temperature factor, else the EDDN year's file.
        metal: (b, scans) => {
          const frame = boxelFrameFor(b.prefix);
          if (!frame) return null;
          const set = scansMetalFactor(b.prefix, b.end, hereOf(store), scans);
          return boxelMetalOf(set, loadMetalTable(ctx.root), "abcdefgh".indexOf(frame.code), Number(frame.base));
        },
        dice: (b) => {
          const frame = boxelFrameFor(b.prefix);
          return frame ? (n) => systemDiceOf(frame.code, frame.base | (BigInt(n) << frame.shift)) : null;
        },
        // Each row's distance from him: seen positions, else the predicted ones (the order's own set).
        here: hereOf(store)?.pos ?? null,
        positions: (b) => boxelPositionSet(b.prefix, b.end, hereOf(store)),
        catalogue: (b) => {
          const frame = boxelFrameFor(b.prefix);
          return frame ? catalogueNumbersOf(frame.base) : null;
        },
      }),
    });
  });
  /*
    Look a saved boxel up on Spansh (plan Q1): `POST /api/boxels/:id/lookup` starts it (one at a time,
    pages five seconds apart), `GET /api/boxels/lookup` says how far it is, `DELETE` stops it.
  */
  app.post("/api/boxels/:id/lookup", (req, res) => {
    if (!opts.savedBoxels)
      return void res.status(501).json({ ok: false, error: "Not available in this build." });
    const b = savedList().items.find((x) => x.id === String(req.params.id ?? ""));
    if (!b) return void res.status(404).json({ ok: false, error: "No such saved boxel." });
    const started = lookups.start(b.prefix);
    res.status(started ? 200 : 409).json({
      ok: started,
      status: lookups.status(),
      ...(started ? {} : { error: "A look-up is already running." }),
    });
  });
  /*
    The System card's metallicity chip (owner 2026-12-05): `?name=` the system on show, `?address=` its id64 when the
    client holds it exactly. His scans of the boxel's arrival stars first, else the EDDN year's file (§1d).
  */
  app.get("/api/boxel/metal", (req, res) => {
    const store = opts.getJournalStore?.() ?? null;
    res.json(systemMetalAnswer(store, ctx.root, String(req.query.name ?? "").slice(0, 80), Number(req.query.address), hereOf(store)));
  });
  app.get("/api/boxels/lookup",(_req, res) => res.json({ ok: true, status: lookups.status() }));
  app.delete("/api/boxels/lookup", localOnly, (_req, res) => {
    lookups.stop();
    res.json({ ok: true, status: lookups.status() });
  });
  /*
    Boxels he flew through (Previous): `?days=` the last visit within that many days (0 or none: all),
    notable ones first.
  */
  app.get("/api/boxels/previous", (req, res) => {
    const store = opts.getJournalStore?.() ?? null;
    if (!store) return void res.json({ ok: true, items: [] });
    const days = Math.max(0, Number(req.query.days) || 0);
    const saved = new Set((opts.savedBoxels ? savedList().items : []).map((b) => b.prefix.toLowerCase()));
    // A page at a time, newest first: `offset`, `limit` (default 40, at most 200), `q` to search.
    const offset = Math.max(0, Math.floor(Number(req.query.offset) || 0));
    const limit = Math.min(200, Math.max(1, Math.floor(Number(req.query.limit) || 40)));
    const page = previousBoxelsPage({
      visited: store.visitedSystems.entries(),
      visitedAt: (addr) => store.systemVisitedAt.get(addr) ?? null,
      journal: (addr) => boxelJournalFacts(store, addr),
      sinceIso: days ? new Date(Date.now() - days * 86_400_000).toISOString() : null,
      savedPrefixes: saved,
      query: String(req.query.q ?? "").slice(0, 80),
      offset,
      limit,
    });
    res.json({ ok: true, ...page, offset });
  });
  // Copy the next system to fly after each jump into a saved boxel: `{ autoCopyNext: boolean }`.
  app.post("/api/boxels/options", (req, res) => {
    if (!opts.savedBoxels)
      return void res.status(501).json({ ok: false, error: "Not available in this build." });
    if (typeof req.body?.autoCopyNext === "boolean") opts.savedBoxels.setAutoCopyNext(req.body.autoCopyNext);
    res.json(savedList());
  });
  // A correction on one system: `{ cutFrom: n }` drops n and everything after; `{ skip: n, on }`.
  app.patch("/api/boxels/:id", (req, res) => {
    if (!opts.savedBoxels)
      return void res.status(501).json({ ok: false, error: "Not available in this build." });
    const id = String(req.params.id ?? "");
    const body = (req.body ?? {}) as Record<string, unknown>;
    let done = false;
    // The cut drops systems: a delete, which the phone rule keeps on this PC (review 2026-11-10 C3).
    if (typeof body.cutFrom === "number" && !requestIsFromThisPc(req))
      return void res.status(403).json({ ok: false, error: "Systems are cut from a boxel on the PC running the app." });
    // `lastIs` below the end drops the systems after it the same way; the probe's button only ever sends the end.
    if (typeof body.lastIs === "number" && !requestIsFromThisPc(req)) {
      const endNow = opts.savedBoxels.list([]).find((x) => x.id === id)?.end;
      if (endNow != null && body.lastIs < endNow)
        return void res.status(403).json({ ok: false, error: "Systems are cut from a boxel on the PC running the app." });
    }
    if (typeof body.cutFrom === "number") done = opts.savedBoxels.cutFrom(id, body.cutFrom);
    else if (typeof body.skip === "number")
      done = opts.savedBoxels.setSkipped(id, body.skip, body.on !== false);
    // The galaxy-map probe: `{ lastIs: n }` — he checked that n + 1 is not there, so n is the last.
    else if (typeof body.lastIs === "number") done = opts.savedBoxels.confirmEnd(id, body.lastIs);
    // The boxel run (server/boxelRun.ts): `{ run: true }` makes this boxel the run, `{ run: false }` ends it.
    else if (typeof body.run === "boolean") done = opts.savedBoxels.setRun(body.run ? id : null);
    // The shortest order (shared/boxelOrder.ts): `{ shortest: true }`, or `false` to fly by number again.
    else if (typeof body.shortest === "boolean") done = opts.savedBoxels.setShortest(id, body.shortest);
    if (!done) {
      res.status(400).json({ ...savedList(), ok: false, error: "That system is not in this saved boxel." });
      return;
    }
    res.json(savedList());
  });
  app.delete("/api/boxels/:id", localOnly, (req, res) => {
    if (!opts.savedBoxels)
      return void res.status(501).json({ ok: false, error: "Not available in this build." });
    const gone = opts.savedBoxels.remove(String(req.params.id ?? ""));
    res.status(gone ? 200 : 404).json({ ...savedList(), ok: gone });
  });
}
