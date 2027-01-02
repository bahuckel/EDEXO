/**
 * Expedition planner routes (plan 2.4, 2026-10-11): `/api/expedition/field`, `/plan`, `/boxel`. The work is
 * in `expeditionService.ts`; this file reads the query and finds the ship.
 *
 * `field` also takes `name` (a boxel's name, whole or in part: shared/boxelNameFilter.ts), `open=1` (leave out the
 * boxels a look-up shows finished) and `target=helium:<min %>` with `first=near|high` (expeditionHelium.ts). `known=1`
 * leaves out the boxels nobody knows a system of, `sysFrom` and `sysTo` the ones that hold fewer or more systems by the
 * numbers known in them (boxelProof.ts).
 *
 * `field`: `?x&y&z` (default the ship), `radius` (ly, at most 3,000), `species` (a species id: target-species
 * mode), `minEv`, `limit`, `codes` (mass codes, default c–h). `plan`: `?stops=<key>;<key>…` (at most 20; a
 * key holds commas, so the stops are split on semicolons).
 * `boxel`: `?key=<key>`: the score and the system names nobody has recorded. `light=1` on `field` (the header's
 * "Next boxel", plan 2.7) uses the galaxy index only when it is already in memory, and never reads it.
 *
 * Plan 5.2 (owner, 2026-10-12): `field` also takes `target` (`exobio` | `body:<elw|ww|aw|hrgg|gg>` |
 * `star:<type>` | `value:<millions>`) and a route, `toX&toY&toZ` with `width` (ly, the corridor, at most
 * 1,000). `targets`: the body kinds and every main star type. `ends?distance=`: end systems to offer, eight
 * directions round the ship, each the nearest system of the galaxy index.
 */
import type express from "express";
import { getProjectRoot } from "../paths.js";
import { loadBioIndexAsync, peekBioIndex } from "../bioIndex.js";
import { loadPriceList, type PriceIndex } from "../priceList.js";
import { loadRegionMap } from "../regionMapData.js";
import { loadSpatialCatalogue } from "../spatialCatalogue.js";
import { getCachedSpeciesDatabase } from "../speciesDb.js";
import { fullJumpRange } from "../../shared/jumpRange.js";
import { boxelSystems } from "../boxel.js";
import { tileIndexAsync } from "../galaxyTiles.js";
import { heldIndexReader } from "../boxelIndexSlice.js";
import { flownPoints } from "../galaxyMine.js";
import { touchGalaxyMemory } from "../galaxyMemory.js";
import { parseBoxelNameFilter } from "../../shared/boxelNameFilter.js";
import { systemPrefixOf } from "../expedition.js";
import { boxelStarSet } from "../boxelStars.js";
import {
  huntLookupState,
  forgetHunt,
  lastGalaxyHunt,
  lookupRecordFor,
  lookupSystems,
  lookupStateOf,
  queueHuntLookup,
  queueHuntLookups,
  rememberHunt,
  rememberKnownHunt,
  setHuntChangeListener,
  type GalaxyHunt,
} from "../galaxyHuntLookups.js";
import { rerankKnownSystems } from "../../shared/knownBodiesRank.js";
import { starTargetWords } from "../../shared/starGroups.js";
import { expeditionCandidates, expeditionField, expeditionPlan, parseCodes, type ExpeditionDeps } from "../expeditionService.js";
import { BODY_KINDS, circleSuggestions, loadFeatureTable, parseTarget, starGroups, starTypes } from "../expeditionTargets.js";
import { knownBodies, knownBodiesStatus } from "../galaxySearchKnownBodies.js";
import type { HttpServerOptions, RouteContext } from "../httpServerTypes.js";
import { errorText } from "../errorText.js";
import { pointFromQuery } from "./httpHelpers.js";

type Xyz = { x: number; y: number; z: number };

/** The parts of a search every target takes: the boxel's name, what is left out, and a helium search's order. */
function more(q: { name?: unknown; open?: unknown; first?: unknown; known?: unknown; sysFrom?: unknown; sysTo?: unknown }) {
  const size = (v: unknown): number | null => (Number(v) >= 1 ? Math.min(1_000_000, Math.round(Number(v))) : null);
  return {
    name: parseBoxelNameFilter(q.name),
    open: q.open === "1",
    first: q.first === "high" ? ("high" as const) : ("near" as const),
    known: q.known === "1",
    systemsFrom: size(q.sysFrom),
    systemsTo: size(q.sysTo),
  };
}
/** How long a search waits for EDEXO-API's word on its boxels: it is asked again for the rest, but a list of known boxels only is empty until then. */
const ASK_MS = { all: 2_000, known: 8_000 };

let prices: { root: string; idx: PriceIndex } | null = null;
function priceIndex(root: string): PriceIndex {
  if (prices?.root !== root) prices = { root, idx: loadPriceList(root) };
  return prices.idx;
}

export function registerExpeditionRoutes(app: express.Express, opts: HttpServerOptions, _ctx: RouteContext): void {
  // A hunt started or stopped: the snapshot carries its revision, so the HUD asks again without waiting.
  setHuntChangeListener(() => opts.scheduleBroadcast?.());
  /*
    The planner reads the galaxy map's caches (bio index, tiles, the barren table): keep their idle clock running. The
    HUD's own asks (the hunt line every 30 seconds, the Next boxel line) only use what is there: they hold no more than
    the small barren table, or the map's 400 MB would never be let go while the HUD is on.
  */
  app.use("/api/expedition", (req, _res, next) => {
    const light = req.path.startsWith("/hunt") || req.path === "/targets" || req.path === "/known-bodies/status" || req.query.light === "1";
    touchGalaxyMemory(light ? "boxel-barren" : undefined);
    next();
  });
  /** An async handler's throw answered as a 500, never an unhandled rejection (which ends the server process). */
  const safe =
    (h: (req: express.Request, res: express.Response) => Promise<void>) =>
    (req: express.Request, res: express.Response): void => {
      h(req, res).catch((e: unknown) => {
        if (!res.headersSent) res.status(500).json({ error: errorText(e) });
      });
    };
  const ship = (): { from: Xyz | null; jumpRangeLy: number | null } => {
    const store = opts.getJournalStore?.() ?? null;
    return {
      from: store?.commanderPos ?? opts.getCommanderPosition?.() ?? null,
      jumpRangeLy: store ? fullJumpRange(store.jumpRange) : null,
    };
  };
  /**
   * The HUD's Hunt line for a "Known bodies" answer: its best body from where the ship is now, by the genus asked,
   * leaving out the systems flown to since the answer came (the one the ship is in stays, so the body to land on shows).
   */
  const knownHuntLine = (hunt: GalaxyHunt, s: { from: Xyz | null; jumpRangeLy: number | null }) => {
    const k = hunt.known!;
    const store = opts.getJournalStore?.() ?? null;
    const here = store?.currentSystemAddress != null ? String(store.currentSystemAddress) : null;
    const top = rerankKnownSystems(k.dto.systems, {
      from: s.from,
      jumpRangeLy: s.jumpRangeLy ?? k.dto.jumpRangeLy,
      genus: k.genus,
      skip: (x) => x.id64 !== here && !k.visitedBefore.has(x.id64) && !!store?.visitedSystems.has(Number(x.id64)),
    })[0];
    const b = top?.bodies[0];
    return {
      target: "known",
      label: k.genus ? `${k.genus}, first footfall` : "first footfall",
      boxel: null,
      body: top && b ? { name: b.name, system: top.name, distanceLy: top.distanceLy, valueCr: b.valueCr, footfall: b.footfall } : null,
    };
  };
  const deps = async (withIndex: boolean | "peek"): Promise<ExpeditionDeps> => {
    const root = getProjectRoot();
    return {
      root,
      store: opts.getJournalStore?.() ?? null,
      index: withIndex === "peek" ? peekBioIndex() : withIndex ? await loadBioIndexAsync() : null,
      prices: priceIndex(root),
      species: getCachedSpeciesDatabase().species,
      regionMap: loadRegionMap(root),
      catalogue: loadSpatialCatalogue(root),
    };
  };

  app.get("/api/expedition/field", async (req, res) => {
    const s = ship();
    const from = pointFromQuery(req.query, s.from);
    if (!from) return void res.status(400).json({ error: "No position: give x, y, z, or fly a jump so the journals have one." });
    try {
      const radius = Number(req.query.radius);
      const species = typeof req.query.species === "string" && req.query.species.trim() ? req.query.species.trim().slice(0, 80) : null;
      // The whole galaxy (plan-1.4.0 §6.2): its codes are the target's commonest unless asked for.
      const galaxy = req.query.galaxy === "1";
      const rest = more(req.query);
      const field = await expeditionField(
          {
            from,
            radiusLy: Number.isFinite(radius) ? radius : 0,
            jumpRangeLy: s.jumpRangeLy,
            speciesId: species,
            minEv: Math.max(0, Number(req.query.minEv) || 0),
            limit: Number(req.query.limit) || undefined,
            codes: galaxy && !req.query.codes ? undefined : parseCodes(req.query.codes),
            galaxy,
            visitedPoints: flownPoints(opts.getJournalStore?.() ?? null, opts.getImportedSystems?.() ?? []),
            target: parseTarget(req.query.target),
            // Percent in the query ("visit=10"): the names of 10 % or more.
            visitShare: Number(req.query.visit) / 100 || 0,
            to: pointFromQuery({ x: req.query.toX, y: req.query.toY, z: req.query.toZ }, null),
            widthLy: Number(req.query.width) || undefined,
            ...rest,
            askMs: req.query.light === "1" ? 0 : rest.known || rest.systemsFrom || rest.systemsTo ? ASK_MS.known : ASK_MS.all,
          },
          await deps(req.query.light === "1" ? "peek" : true),
        );
      const helium = field.target?.startsWith("helium:") === true;
      const lookUp = () =>
        queueHuntLookups(
          // A whole-galaxy hunt's nearest boxels; else (and for helium) the first of the list, which are the ones on show.
          (helium || !galaxy ? field.boxels : [...field.boxels].sort((a, b) => a.distanceLy - b.distanceLy)).filter((b) => b.name).map((b) => systemPrefixOf(b.name!)),
        );
      if (!galaxy) {
        /*
          Whether a boxel is finished only a look-up says, so the first ones of a search for helium, by name or for
          unfinished ones are looked up as a whole-galaxy hunt's are.
        */
        if (req.query.light === "1" || (!helium && !field.name && !field.open)) return void res.json(field);
        lookUp();
        return void res.json({ ...field, lookups: huntLookupState() });
      }
      // The HUD's own ask (light) scores the hunt again from the ship; it starts nothing.
      if (req.query.light === "1") return void res.json({ ...field, lookups: huntLookupState() });
      // Looking for bodies or stars, its nearest listed boxels go to Spansh one at a time (server/galaxyHuntLookups.ts),
      // and the HUD shows its best one.
      if (field.target && field.target !== "exobio") {
        // hud=0: the drawer's hunt was stopped for the HUD; asked again (look-ups, a jump) it stays stopped.
        if (req.query.hud !== "0" && !field.noSector)
          rememberHunt(field.target, typeof req.query.codes === "string" ? req.query.codes : null, field.visitShare ?? 0, {
            ...(field.name ? { name: field.name } : {}),
            ...(field.open ? { open: true } : {}),
            ...(field.helium ? { first: field.helium.first } : {}),
            ...(field.known ? { known: true, ...(field.systemsFrom ? { systemsFrom: field.systemsFrom } : {}), ...(field.systemsTo ? { systemsTo: field.systemsTo } : {}) } : {}),
          });
        lookUp();
      }
      res.json({ ...field, lookups: huntLookupState() });
    } catch (e) {
      res.status(500).json({ error: errorText(e) });
    }
  });

  /*
    The HUD's hunt line (owner 2026-11-24): the last whole-galaxy hunt the galaxy map ran, its best boxel from where the
    ship is now. Light, as the HUD's "Next boxel": it never makes the server load the galaxy index, and starts no look-up.
  */
  app.get("/api/expedition/hunt", async (req, res) => {
    const hunt = lastGalaxyHunt();
    const s = ship();
    if (!hunt || !s.from) return void res.json({ hunt: null });
    if (hunt.known) return void res.json({ hunt: knownHuntLine(hunt, s) });
    try {
      const target = parseTarget(hunt.target);
      const field = await expeditionField(
        {
          from: s.from,
          radiusLy: 0,
          jumpRangeLy: s.jumpRangeLy,
          limit: 1,
          galaxy: true,
          target,
          ...(hunt.codes ? { codes: parseCodes(hunt.codes) } : {}),
          visitShare: hunt.visitShare,
          ...more({
            name: hunt.more?.name,
            open: hunt.more?.open ? "1" : "",
            first: hunt.more?.first,
            known: hunt.more?.known ? "1" : "",
            sysFrom: hunt.more?.systemsFrom,
            sysTo: hunt.more?.systemsTo,
          }),
        },
        await deps("peek"),
      );
      const b = field.boxels[0];
      // The boxel the HUD shows is looked up on Spansh by itself (owner 2026-12-04: it showed systems Spansh knows).
      if (b?.name && !b.spansh) queueHuntLookup(systemPrefixOf(b.name));
      res.json({
        hunt: {
          target: hunt.target,
          label:
            target.kind === "star"
              ? starTargetWords(target.star)
              : target.kind === "body"
                ? (BODY_KINDS.find((k) => k.key === target.body)?.label ?? target.body)
                : target.kind === "helium"
                  ? "helium"
                  : `worth ${hunt.target.slice(6)} M`,
          boxel: b
            ? {
                name: b.name ?? `${b.code} boxel`,
                distanceLy: b.distanceLy,
                matches: b.matches ?? 0,
                ...(b.spansh ? { spansh: b.spansh } : {}),
                ...(b.helium ? { helium: b.helium } : {}),
              }
            : null,
        },
      });
    } catch (e) {
      res.status(500).json({ error: errorText(e) });
    }
  });

  app.get("/api/expedition/targets", (_req, res) => {
    try {
      const t = loadFeatureTable(getProjectRoot());
      res.json({ bodies: BODY_KINDS, stars: starTypes(t), starGroups: starGroups(t), valueEdgesM: t.valueEdgesM, builtAt: t.builtAt });
    } catch (e) {
      res.status(500).json({ error: errorText(e) });
    }
  });

  app.get("/api/expedition/ends", safe(async (req, res) => {
    const s = ship();
    const from = pointFromQuery(req.query, s.from);
    if (!from) return void res.status(400).json({ error: "No position: give x, y, z, or fly a jump so the journals have one." });
    const distance = Math.max(200, Math.min(20_000, Number(req.query.distance) || 2000));
    const index = await loadBioIndexAsync();
    if (!index) return void res.json({ from, distanceLy: distance, ends: [] });
    // The nearest galaxy-index system to each of the eight points, in one pass.
    const pts = Array.from({ length: 8 }, (_, i) => {
      const a = (i * Math.PI) / 4;
      return { x: from.x - Math.sin(a) * distance, y: from.y, z: from.z + Math.cos(a) * distance };
    });
    const best = pts.map(() => ({ i: -1, d: Infinity }));
    index.forEachPoint((i, x, y, z) => {
      for (let k = 0; k < 8; k++) {
        const p = pts[k]!;
        const d = (x - p.x) ** 2 + (y - p.y) ** 2 + (z - p.z) ** 2;
        if (d < best[k]!.d) best[k] = { i, d };
      }
    });
    const near = (p: Xyz) => {
      const k = pts.findIndex((q) => q.x === p.x && q.z === p.z);
      const b = best[k];
      if (!b || b.i < 0) return null;
      const [x, y, z] = index.pointAt(b.i);
      return { name: index.nameOf(b.i), x, y, z };
    };
    res.json({ from, distanceLy: distance, ends: circleSuggestions(from, distance, near) });
  }));

  app.get("/api/expedition/plan", safe(async (req, res) => {
    const s = ship();
    const from = pointFromQuery(req.query, s.from);
    if (!from) return void res.status(400).json({ error: "No position: give x, y, z, or fly a jump so the journals have one." });
    const keys = String(req.query.stops ?? "").split(";").map((k) => k.trim()).filter(Boolean);
    if (!keys.length) return void res.status(400).json({ error: "stops is required: boxel keys, separated by semicolons." });
    res.json(expeditionPlan(keys, { from, jumpRangeLy: s.jumpRangeLy }, await deps(false)));
  }));

  app.get("/api/expedition/boxel", safe(async (req, res) => {
    const s = ship();
    const from = pointFromQuery(req.query, s.from) ?? { x: 0, y: 0, z: 0 };
    const key = String(req.query.key ?? "");
    const store = opts.getJournalStore?.() ?? null;
    // Built off the request's thread: the header's Next boxel card asks for this before the map has built it.
    const tiles = await tileIndexAsync();
    // The names the journals or the galaxy index already know, as the Boxels screen lists them.
    const knownNames = (boxelName: string) => {
      const dto = boxelSystems({
        query: `${systemPrefixOf(boxelName)}0`,
        end: null,
        index: tiles ? heldIndexReader(tiles, null) : null,
        visited: store ? store.visitedSystems.entries() : [],
        speciesName: (id) => id,
      });
      const known = new Set((dto?.rows ?? []).filter((r) => r.visited || r.known).map((r) => r.name.toLowerCase()));
      // Every system a Spansh / EDSM look-up of the boxel lists (owner 2026-12-04: names Spansh knows were offered as
      // nobody's): the galaxy index holds only systems with biology data.
      const prefix = systemPrefixOf(boxelName);
      const look = lookupRecordFor(prefix);
      if (look) for (const n of Object.keys(lookupSystems(look))) known.add(`${prefix}${n}`.toLowerCase());
      return known;
    };
    // The Boxels table's own star predictor, with the main stars a look-up knows of the boxel's other systems.
    const starsOf = (prefix: string, upTo: number) => {
      const look = lookupRecordFor(prefix);
      const recorded = new Map<number, string>();
      if (look) for (const [n, f] of Object.entries(lookupSystems(look))) if (f.mainStar) recorded.set(Number(n), f.mainStar);
      return boxelStarSet(prefix, upTo, null, new Map(), recorded)?.stars ?? null;
    };
    const target = typeof req.query.target === "string" ? req.query.target : null;
    const out = expeditionCandidates(key, { from, jumpRangeLy: s.jumpRangeLy, knownNames, starsOf, target }, await deps(false));
    if (!out) return void res.status(400).json({ error: "Not a boxel key: <code>:<cx,cy,cz>:<position>." });
    res.json({ ...out, ...(out.boxel.name ? { lookup: lookupStateOf(systemPrefixOf(out.boxel.name)) } : {}) });
  }));

  /*
    "Known bodies, first footfall open" (plan-galaxy-search-11122026): EDEXO-API's galaxy search for bodies nobody has
    walked on near the ship (or `x, y, z`), the app's predictor over them, ranked per jump. `radius` (ly, up to 5,000),
    `unknown=exclude` to leave out the bodies no Scan carried the flag for (default: shown, marked "unknown").
    `status`: whether the mode is offered (not with Look-ups "Spansh and EDSM only", nor while EDEXO-API is offline).
  */
  app.get("/api/expedition/known-bodies/status", (_req, res) => {
    res.json(knownBodiesStatus());
  });
  app.get("/api/expedition/known-bodies", safe(async (req, res) => {
    const s = ship();
    const from = pointFromQuery(req.query, s.from);
    if (!from) return void res.status(400).json({ error: "No position: give x, y, z, or fly a jump so the journals have one." });
    const radius = Number(req.query.radius);
    const genus = typeof req.query.genus === "string" && req.query.genus.trim() ? req.query.genus.trim() : null;
    const r = await knownBodies(
      {
        from,
        radiusLy: Number.isFinite(radius) && radius > 0 ? radius : 1000,
        jumpRangeLy: s.jumpRangeLy,
        unknown: req.query.unknown === "exclude" ? "exclude" : "include",
      },
      opts.getJournalStore?.() ?? null,
    );
    if (!r.ok) return void res.status(r.status).json({ error: r.error });
    // The HUD's Hunt line follows this answer (hud=0: stopped for the HUD, as the boxel hunt).
    if (req.query.hud !== "0") {
      const visited = opts.getJournalStore?.()?.visitedSystems;
      const before = new Set(r.dto.systems.filter((x) => visited?.has(Number(x.id64))).map((x) => x.id64));
      rememberKnownHunt(r.dto, genus, before);
    }
    // The genus filters on the page (every body comes back, so a change of genus needs no new search).
    res.json(r.dto);
  }));

  // The drawer's "Stop the HUD hunt", "Clear plan" or leaving the whole-galaxy mode: the HUD's Hunt line goes.
  app.post("/api/expedition/hunt/stop", (_req, res) => {
    forgetHunt();
    res.json({ hunt: null });
  });

  // The galaxy map card's "Look up on Spansh": the boxel first in the hunt's look-up queue (one page every 5 s).
  app.post("/api/expedition/lookup", safe(async (req, res) => {
    const name = typeof req.query.name === "string" ? req.query.name.trim() : "";
    if (!name) return void res.status(400).json({ error: "name is required: the boxel's name." });
    const prefix = systemPrefixOf(name);
    if (!queueHuntLookup(prefix)) return void res.status(503).json({ error: "Spansh look-ups are not available." });
    res.json({ lookup: lookupStateOf(prefix) });
  }));
}
