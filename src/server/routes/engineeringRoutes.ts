import type express from "express";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { getProjectRoot, resolveCommanderDataDir } from "../paths.js";
import { readFileSync } from "node:fs";
import { writeFileAtomic } from "../atomicWrite.js";
import { lockerFrom, newEngineering, type EngineeringState, type EngShip } from "../../shared/engineeringState.js";
import { partOf } from "../../shared/shipDamage.js";
import { commodityMergeBucket } from "../../shared/colonize/commodityKey.js";
import type { HttpServerOptions } from "../httpServerTypes.js";
import { markDeploying } from "../deployingStations.js";
import { loadEngStations, nearestEngStations, withLiveStations } from "../engineeringStations.js";
import { findMaterialBodies } from "../materialBodies.js";
import { loadMaterialSites, nearestMaterialSites } from "../materialSites.js";
import { loadoutEvent, slefOf, slefOfLoadouts } from "../../shared/shipExport.js";
import { edsyImportUrl, importUrl, keptBuilds } from "../shipLinks.js";
import { APP_VERSION } from "../appVersion.js";
import { errorText } from "../errorText.js";
import { NO_POSITION, pointFromQuery } from "./httpHelpers.js";

/**
 * data/engineering/engineering.json (built by docs/perf/build_engineering.py) with each engineer's system position
 * from data/engineering/stations.json joined in, read once.
 */
let dataText: Promise<string> | null = null;
let shipStatsText: Promise<string> | null = null;
function engineeringData(): Promise<string> {
  dataText ??= Promise.all([
    readFile(path.join(getProjectRoot(), "data", "engineering", "engineering.json"), "utf8"),
    loadEngStations().catch(() => null),
  ])
    .then(([text, stations]) => {
      const d = JSON.parse(text) as { engineers: Record<string, { systemAddress: number; coords?: unknown }> };
      for (const e of Object.values(d.engineers)) {
        const p = stations?.engineerSystems[String(e.systemAddress)];
        e.coords = p ? { x: p.x, y: p.y, z: p.z } : null;
      }
      return JSON.stringify(d);
    })
    .catch((e) => {
      dataText = null; // try again next time
      throw e;
    });
  return dataText;
}

const KINDS = new Set(["raw", "manufactured", "encoded", "human", "guardian"]);

/**
 * The Engineering tab (1.4.7).
 * - GET /api/engineering: the commander's side — every owned ship with its modules and engineering, stored modules,
 *   engineers, suits, weapons, loadouts, the ship locker (shared/engineeringState.ts) and the materials aboard (the
 *   Laboratory's counts, shared/jumponium.ts). `rev` changes whenever the state does (counted this run only).
 * - GET /api/engineering/data: the game's side — blueprints, experimental effects, engineers (with their system's
 *   position), synthesis, broker unlocks, on-foot mods (data/engineering/), the same for every commander.
 * - GET /api/engineering/nearest?what=trader|broker&kind=&pad=S|M|L&limit=&x=&y=&z=: the nearest material traders or
 *   technology brokers of a kind, from x/y/z or the commander's position; the commander's own trades and unlocks
 *   confirm a kind.
 */
export function registerEngineeringRoutes(app: express.Express, opts: HttpServerOptions): void {
  app.get("/api/engineering", async (_req, res) => {
    const store = opts.getJournalStore?.() ?? null;
    const st = store?.engineering ?? newEngineering();
    const jp = store?.jumponium ?? null;
    // The hold and locker files are the game's live ones: when another commander plays, or played last, they are not
    // this one's (as Status.json; review 2026-12-13, 2026-12-15).
    const dir = liveFilesAreAnotherCommanders(opts) ? null : (opts.getJournalDir?.() ?? null);
    const [cargo, lockerFile, info] = dir ? await Promise.all([readCargoFile(dir), readLockerFile(dir), readModulesInfo(dir)]) : [null, null, null];
    res.json({
      rev: store?.engineeringRev ?? 0,
      position: opts.getCommanderPosition?.() ?? null,
      state: withModulesInfo(withLockerFile(st, lockerFile), info),
      materials: { raw: jp?.raw ?? null, mats: jp?.mats ?? null, at: jp?.loginAt ?? null },
      cargo,
    });
  });

  app.get("/api/engineering/nearest", async (req, res) => {
    const q = req.query;
    const what = q.what === "broker" ? "broker" : q.what === "trader" ? "trader" : null;
    if (!what) return void res.status(400).json({ error: "what=trader or what=broker" });
    const from = pointFromQuery(q, opts.getCommanderPosition?.());
    if (!from) return void res.status(400).json({ error: NO_POSITION });
    let data;
    try {
      data = await withLiveStations(await loadEngStations(), what, from);
    } catch {
      return void res.status(503).json({ error: "station data missing" });
    }
    const st = opts.getJournalStore?.()?.engineering;
    const kind = typeof q.kind === "string" && KINDS.has(q.kind) ? q.kind : null;
    const pad = q.pad === "S" || q.pad === "M" || q.pad === "L" ? q.pad : null;
    res.json({
      from,
      dumpDate: data.dumpDate,
      stations: await markDeploying(
        nearestEngStations(data, {
          what,
          kind,
          from,
          pad,
          limit: Number(q.limit) || 10,
          known: what === "trader" ? st?.traderKinds : st?.brokerKinds,
        }),
      ),
    });
  });

  /*
    Where to pick up a raw material (materialBodies.ts; owner 2026-12-13): landable bodies with the element near x/y/z
    or the ship, the nearest of the rich ones first. Spansh, on a press from the shopping list.
  */
  app.get("/api/engineering/material-bodies", async (req, res) => {
    const q = req.query;
    const name = typeof q.name === "string" ? q.name.trim() : "";
    if (!/^[A-Za-z ]{2,40}$/.test(name)) return void res.status(400).json({ error: "name= an element, as the game names it" });
    const from = pointFromQuery(q, opts.getCommanderPosition?.());
    if (!from) return void res.status(400).json({ error: NO_POSITION });
    try {
      res.json(await findMaterialBodies(name, from));
    } catch (e) {
      res.status(502).json({ error: errorText(e) });
    }
  });

  /*
    A ship for EDSY, Inara and the other outfitting tools (shared/shipExport.ts; owner 2026-12-13): SLEF for one ship or
    every ship with known modules, and EDSY's import link. /ship-link answers with a redirect to EDSY's or Coriolis's
    (`site=coriolis`), so the app can hand the commander's browser a short local address (Electron's shell.openExternal
    stops at 2,081 characters on Windows; the link is longer). A saved build lives in the page: it sends the build to
    /build-link and gets the same, and the id its short link takes (`build=`).
  */
  const shownBuilds = keptBuilds();
  const shipsFor = (q: unknown): EngShip[] => {
    const st = opts.getJournalStore?.()?.engineering;
    if (!st) return [];
    const all = Object.values(st.ships).filter((s) => s.modules?.length);
    if (q === "all") return all;
    const id = Number(q);
    return Number.isInteger(id) ? all.filter((s) => s.id === id) : [];
  };
  app.get("/api/engineering/ship-export", (req, res) => {
    const ships = shipsFor(req.query.ship);
    if (!ships.length) return void res.status(404).json({ error: "No ship with known modules by that id (board it once)." });
    const one = ships.length === 1 && req.query.ship !== "all" ? loadoutEvent(ships[0]!) : null;
    res.json({ ships: ships.length, slef: slefOf(ships, APP_VERSION), edsyUrl: one ? edsyImportUrl(one) : null });
  });
  app.get("/api/engineering/ship-link", (req, res) => {
    const { build, site } = req.query;
    if (build != null) {
      const lo = shownBuilds.get(build);
      if (!lo) return void res.status(404).type("text/plain").send("This link has run out: open the build in EDEXO again.");
      return void res.redirect(302, importUrl(site, lo));
    }
    const [ship] = shipsFor(req.query.ship);
    const lo = ship ? loadoutEvent(ship) : null;
    if (!lo) return void res.status(404).type("text/plain").send("No ship with known modules by that id: board it once.");
    res.redirect(302, importUrl(site, lo));
  });
  app.post("/api/engineering/build-link", (req, res) => {
    const lo = (req.body as { loadout?: Record<string, unknown> } | undefined)?.loadout;
    if (!lo || typeof lo.Ship !== "string" || !Array.isArray(lo.Modules) || !lo.Modules.length) return void res.status(400).json({ error: "Not a build." });
    res.json({ id: shownBuilds.keep(lo), slef: slefOfLoadouts([lo], APP_VERSION), edsyUrl: edsyImportUrl(lo) });
  });

  /*
    Known farm sites for materials (materialSites.ts; owner 2026-12-13): per symbol, the nearest fixed sites from
    data/engineering/material-sites.json, from x/y/z or the ship. Local data: no look-up.
  */
  app.get("/api/engineering/material-sites", (req, res) => {
    const q = req.query;
    const syms = (typeof q.syms === "string" ? q.syms : "").split(",").map((s) => s.trim()).filter((s) => /^[a-z0-9_]{2,60}$/.test(s)).slice(0, 80);
    const from = pointFromQuery(q, opts.getCommanderPosition?.());
    if (!from) return void res.status(400).json({ error: NO_POSITION });
    try {
      res.json({ from, sites: nearestMaterialSites(loadMaterialSites(), syms, from) });
    } catch (e) {
      res.status(503).json({ error: `material sites: ${errorText(e)}` });
    }
  });

  /*
    The shopping list (owner 2026-12-12: in 1.4.7): what the commander means to make, kept per commander beside the
    user settings. The phone may read it; saving is the PC's (routeReach "pc").
  */
  const listFile = () => path.join(resolveCommanderDataDir(), "engineering-list.json");
  app.get("/api/engineering/list", (_req, res) => {
    try {
      const j = JSON.parse(readFileSync(listFile(), "utf8")) as { items?: unknown };
      res.json({ items: Array.isArray(j.items) ? j.items : [] });
    } catch {
      res.json({ items: [] });
    }
  });
  app.put("/api/engineering/list", (req, res) => {
/** The list as sent, checked: short strings, small numbers, at most 300 entries; null when it is not a list. */
    const items = cleanList((req.body as { items?: unknown } | undefined)?.items);
    if (!items) return void res.status(400).json({ error: "items: a list of at most 300 entries" });
    writeFileAtomic(listFile(), JSON.stringify({ items }, null, 1));
    res.json({ ok: true, count: items.length });
  });

  /*
    Ship and module base values for the build comparison's combat numbers (shared/shipStats.ts; owner 2026-12-18:
    "shields, damage per second, everything"), built by docs/perf/build_shipstats.py. Read once, sent as it is.
  */
  app.get("/api/engineering/shipstats", async (_req, res) => {
    try {
      shipStatsText ??= readFile(path.join(getProjectRoot(), "data", "engineering", "shipstats.json"), "utf8").catch((e: unknown) => {
        shipStatsText = null;
        throw e;
      });
      res.type("application/json").send(await shipStatsText);
    } catch {
      res.status(503).json({ error: "ship stats data missing" });
    }
  });

  app.get("/api/engineering/data", async (_req, res) => {
    try {
      res.type("application/json").send(await engineeringData());
    } catch {
      res.status(503).json({ error: "engineering data missing" });
    }
  });
}

/**
 * The game's live files (Cargo.json, ShipLocker.json) are another commander's: the one it plays, or once it is closed
 * or at the main menu the one who played last (the journals' newest owner), is not this run's (commanderWatch's
 * Keep). Fable review 2026-12-15 G5: with `game` null the files, still the other commander's, were read as ours.
 */
export function liveFilesAreAnotherCommanders(opts: Pick<HttpServerOptions, "getCommanders">): boolean {
  const c = opts.getCommanders?.();
  if (!c?.active) return false;
  const last = c.game ?? c.list[0] ?? null;
  return !!last && last.fid !== c.active.fid;
}

/**
 * The ship's hold from Cargo.json (1.4.7: commodities in recipes and broker costs are counted). Only 442 of the owner's
 * 7,924 Cargo lines carry the list inline; the file always does. Keyed like Colonize keys commodities
 * (commodityMergeBucket), so "@Gold" in a recipe and "gold" in the hold meet. Null when there is no file or it is the
 * SRV's.
 */
export async function readCargoFile(dir: string): Promise<{ items: Record<string, number>; at: string | null } | null> {
  try {
    const j = JSON.parse(await readFile(path.join(dir, "Cargo.json"), "utf8")) as Record<string, unknown>;
    if (j.event !== "Cargo" || j.Vessel !== "Ship" || !Array.isArray(j.Inventory)) return null;
    const items: Record<string, number> = {};
    for (const row of j.Inventory as Record<string, unknown>[]) {
      if (!row || typeof row !== "object") continue;
      const n = typeof row.Count === "number" ? row.Count : 0;
      const key = commodityMergeBucket(typeof row.Name === "string" ? row.Name : "") || commodityMergeBucket(typeof row.Name_Localised === "string" ? row.Name_Localised : "");
      if (n > 0 && key) items[key] = (items[key] ?? 0) + n;
    }
    return { items, at: typeof j.timestamp === "string" ? j.timestamp : null };
  } catch {
    return null;
  }
}

/** ShipLocker.json: the lists the empty ShipLocker lines point at (17 % of the owner's lines). */
export async function readLockerFile(dir: string): Promise<{ locker: NonNullable<ReturnType<typeof lockerFrom>>; at: string } | null> {
  try {
    const j = JSON.parse(await readFile(path.join(dir, "ShipLocker.json"), "utf8")) as Record<string, unknown>;
    const locker = lockerFrom(j);
    return locker && typeof j.timestamp === "string" ? { locker, at: j.timestamp } : null;
  } catch {
    return null;
  }
}

/** The file's lists when they are newer than the last full ShipLocker line (the store is not changed). */
export function withLockerFile(st: EngineeringState, f: { locker: NonNullable<EngineeringState["locker"]>; at: string } | null): EngineeringState {
  if (!f || (st.lockerAt && st.lockerAt >= f.at)) return st;
  return { ...st, locker: f.locker, lockerAt: f.at };
}

/** ModulesInfo.json: the modules of the ship flown with their power priority, written when the cockpit's module list is opened. */
export async function readModulesInfo(dir: string): Promise<{ modules: Map<string, { item: string; priority: number }>; at: string } | null> {
  try {
    const j = JSON.parse(await readFile(path.join(dir, "ModulesInfo.json"), "utf8")) as Record<string, unknown>;
    if (typeof j.timestamp !== "string" || !Array.isArray(j.Modules)) return null;
    const modules = new Map<string, { item: string; priority: number }>();
    for (const m of j.Modules as Record<string, unknown>[])
      if (m && typeof m.Slot === "string" && typeof m.Item === "string" && typeof m.Priority === "number") modules.set(m.Slot, { item: m.Item.toLowerCase(), priority: m.Priority });
    return modules.size ? { modules, at: j.timestamp } : null;
  } catch {
    return null;
  }
}

/**
 * The priorities as the file has them, when it is newer than the ship's Loadout: the game writes no Loadout when one is
 * changed in the cockpit. Left alone when any module is another than the ship's (the file of the ship flown before);
 * built-in parts the Loadout does not list (the data link scanner) do not count.
 */
export function withModulesInfo(st: EngineeringState, f: Awaited<ReturnType<typeof readModulesInfo>>): EngineeringState {
  const s = st.currentShipId != null ? st.ships[String(st.currentShipId)] : undefined;
  if (!f || !s?.modules || (s.loadoutAt && s.loadoutAt >= f.at)) return st;
  const own = new Map(s.modules.map((m) => [m.slot, m.item.toLowerCase()]));
  for (const [slot, m] of f.modules) if (own.get(slot) !== m.item && (own.has(slot) || partOf(slot, m.item))) return st;
  const modules = s.modules.map((m) => {
    const now = f.modules.get(m.slot);
    return now && now.priority !== m.priority ? { ...m, priority: now.priority } : m;
  });
  return { ...st, ships: { ...st.ships, [String(s.id)]: { ...s, modules } } };
}

export interface EngListItem {
  /** "blueprint" | "effect" | "synthesis" | "broker" | "onfoot" */
  kind: string;
  /** What it is in the data: a blueprint name, an effect, a synthesis "type|grade", a broker item, an on-foot mod. */
  ref: string;
  /** For a blueprint: the module type and the grades wanted (from, to). */
  mtype?: string;
  from?: number;
  to?: number;
  /** How far grade `from` is done (0–1) when the item was added from a fitted module: the rest is counted. */
  quality?: number;
  /** How many times (synthesis, rolls bought ahead). */
  qty: number;
  label: string;
  /** The EDSY build it came from (Paste an EDSY build). */
  plan?: string;
  /**
   * The fitted module the line is for (owner 2026-12-15): the ship's id (the journal's ShipID), the slot and the module
   * in it. Kept only together (ship and slot); a list saved before has none and is read as it was.
   */
  ship?: number;
  slot?: string;
  item?: string;
}

const LIST_KINDS = new Set(["blueprint", "effect", "synthesis", "broker", "onfoot"]);

export function cleanList(v: unknown): EngListItem[] | null {
  if (!Array.isArray(v) || v.length > 300) return null;
  const s = (x: unknown, max = 120) => (typeof x === "string" ? x.slice(0, max) : "");
  const n = (x: unknown, lo: number, hi: number) => (typeof x === "number" && Number.isFinite(x) ? Math.min(hi, Math.max(lo, Math.round(x))) : undefined);
  const out: EngListItem[] = [];
  for (const raw of v) {
    if (!raw || typeof raw !== "object") continue;
    const o = raw as Record<string, unknown>;
    const kind = s(o.kind, 16);
    const ref = s(o.ref);
    if (!LIST_KINDS.has(kind) || !ref) continue;
    const it: EngListItem = { kind, ref, qty: n(o.qty, 1, 999) ?? 1, label: s(o.label, 200) };
    if (typeof o.mtype === "string") it.mtype = s(o.mtype, 16);
    const from = n(o.from, 0, 5);
    const to = n(o.to, 1, 5);
    if (from !== undefined) it.from = from;
    if (to !== undefined) it.to = to;
    if (typeof o.quality === "number" && Number.isFinite(o.quality) && o.quality >= 0 && o.quality < 1) it.quality = Math.round(o.quality * 1000) / 1000;
    if (typeof o.plan === "string" && o.plan) it.plan = s(o.plan, 120);
    // A module's line: a ShipID (a whole number) and a slot name ("TinyHardpoint3"), the module's symbol beside them.
    const slot = s(o.slot, 60);
    if (typeof o.ship === "number" && Number.isSafeInteger(o.ship) && o.ship >= 0 && slot) {
      it.ship = o.ship;
      it.slot = slot;
      const item = s(o.item);
      if (item) it.item = item;
    }
    out.push(it);
  }
  return out;
}
