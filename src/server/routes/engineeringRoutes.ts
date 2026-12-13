import type express from "express";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { getProjectRoot, resolveCommanderDataDir } from "../paths.js";
import { readFileSync } from "node:fs";
import { writeFileAtomic } from "../atomicWrite.js";
import { newEngineering } from "../../shared/engineeringState.js";
import type { HttpServerOptions } from "../httpServerTypes.js";
import { loadEngStations, nearestEngStations } from "../engineeringStations.js";

/**
 * data/engineering/engineering.json (built by docs/perf/build_engineering.py) with each engineer's system position
 * from data/engineering/stations.json joined in, read once.
 */
let dataText: Promise<string> | null = null;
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
  app.get("/api/engineering", (_req, res) => {
    const store = opts.getJournalStore?.() ?? null;
    const st = store?.engineering ?? newEngineering();
    const jp = store?.jumponium ?? null;
    res.json({
      rev: store?.engineeringRev ?? 0,
      position: opts.getCommanderPosition?.() ?? null,
      state: st,
      materials: { raw: jp?.raw ?? null, mats: jp?.mats ?? null, at: jp?.loginAt ?? null },
    });
  });

  app.get("/api/engineering/nearest", async (req, res) => {
    const q = req.query;
    const what = q.what === "broker" ? "broker" : q.what === "trader" ? "trader" : null;
    if (!what) return void res.status(400).json({ error: "what=trader or what=broker" });
    const x = Number(q.x);
    const y = Number(q.y);
    const z = Number(q.z);
    const from = q.x !== undefined && [x, y, z].every(Number.isFinite) ? { x, y, z } : (opts.getCommanderPosition?.() ?? null);
    if (!from) return void res.status(400).json({ error: "No position: give x, y, z, or fly a jump so the journals have one." });
    let data;
    try {
      data = await loadEngStations();
    } catch {
      return void res.status(503).json({ error: "station data missing" });
    }
    const st = opts.getJournalStore?.()?.engineering;
    const kind = typeof q.kind === "string" && KINDS.has(q.kind) ? q.kind : null;
    const pad = q.pad === "S" || q.pad === "M" || q.pad === "L" ? q.pad : null;
    res.json({
      from,
      dumpDate: data.dumpDate,
      stations: nearestEngStations(data, {
        what,
        kind,
        from,
        pad,
        limit: Number(q.limit) || 10,
        known: what === "trader" ? st?.traderKinds : st?.brokerKinds,
      }),
    });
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
    const items = cleanList((req.body as { items?: unknown } | undefined)?.items);
    if (!items) return void res.status(400).json({ error: "items: a list of at most 300 entries" });
    writeFileAtomic(listFile(), JSON.stringify({ items }, null, 1));
    res.json({ ok: true, count: items.length });
  });

  app.get("/api/engineering/data", async (_req, res) => {
    try {
      res.type("application/json").send(await engineeringData());
    } catch {
      res.status(503).json({ error: "engineering data missing" });
    }
  });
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
  /** How many times (synthesis, rolls bought ahead). */
  qty: number;
  label: string;
}

/** The list as sent, checked: short strings, small numbers, at most 300 entries; null when it is not a list. */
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
    out.push(it);
  }
  return out;
}
