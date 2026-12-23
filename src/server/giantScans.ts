/**
 * The gas giant scanner (owner 2026-12-23): edexo_hud.dll, with its switch on, hands over the colours the game painted
 * each gas giant with (giantScanFile.ts). Here each picture is given to the scanned body it shows, by how much the game
 * flattened it (giantPicture.ts), and kept: the seven cloud colours, and whether the game drew it green, which the
 * green gas giant verdict reads (greenGiants.ts `pictures`).
 *
 * Only a sure match counts. Pictures drawn within seconds of each other are one map's: three or more that fit one
 * system's giants name that map, wherever it is; else they are tried on the system the commander is in, and wait there
 * for scans still to come. Two giants that spin and flatten alike are both named in the notice, and nothing is kept.
 */
import { existsSync, readFileSync } from "node:fs";
import type { ExplorationScanRecord } from "../shared/types.js";
import type { GreenGiantPicture, GreenGiantSource } from "../shared/greenGasGiant.js";
import { bodyKey } from "../shared/bodyKey.js";
import { setAsideUnreadable, writeFileAtomic } from "./atomicWrite.js";
import type { GreenGiantPictures } from "./greenGiants.js";
import { createLineTail, parseDrawnGiant } from "./giantScanFile.js";
import {
  flatteningOf,
  indexGiants,
  matchGiant,
  readGiantPalette,
  systemOfPictures,
  type GiantColour,
  type GiantIndex,
} from "./giantPicture.js";

/** One gas giant as the game drew it. */
export interface GiantScanRow {
  body: string;
  system: string;
  /** The seven cloud colours, lowest layer first: red, green, blue, 0-255 with one decimal. */
  colours: GiantColour[];
  /** The game drew it green. */
  green: boolean;
  /** When the game drew it. */
  at: string;
  /** What EDEXO-API was told last says it is green (none: that it is not), and when (giantScanUploader.ts). */
  sent?: { sources: GreenGiantSource[]; at: string };
}

type Body = ExplorationScanRecord;

/** A green picture: of a body, of one of several alike, or of none scanned (yet). */
export interface GreenPicture {
  bodies: Body[];
  colours: GiantColour[];
  at: string;
}

export interface GiantScansDeps {
  /** The DLL's file; null where there is none (not Windows). */
  drawnFile: string | null;
  /** Where the scanned giants are kept. */
  keepFile: string | null;
  /** The system the commander is in and since when (ms), as the journal says. */
  here: () => { systemAddress: number; since: number } | null;
  scansInSystem: (systemAddress: number) => readonly Body[];
  allScans: () => Iterable<Body>;
  onGreen?: (g: GreenPicture) => void;
  /** Something new was kept. */
  onChange?: () => void;
  now?: () => number;
  /** Tests call tick() themselves. */
  noTimers?: boolean;
}

export interface GiantScans extends GreenGiantPictures {
  rows(): ReadonlyMap<string, GiantScanRow>;
  markSent(sent: ReadonlyMap<string, GreenGiantSource[]>): void;
  tick(): void;
  stop(): void;
}

const TICK_MS = 2_000;
/** Pictures at most this far apart come from one map. */
const ONE_MAP_MS = 3_000;
/** A green picture no scan fits is told after this long: the body's scan line may still be on its way. */
const GREEN_WAIT_MS = 20_000;
/** From this many pictures on, most of a map must fit the system before any of them does. */
const MAP_PICTURES = 3;
/** Groups of pictures that wait for scans. */
const WAITING_MAX = 100;
const SAVE_MS = 2_000;
const INDEX_MS = 60_000;
/** Two readings of one body differ by less than this; more, and one of them is another body's. */
const SAME_COLOUR = 2;

interface Picture {
  at: number;
  flattening: number;
  colours: GiantColour[];
  green: boolean;
  told?: boolean;
}

interface Group {
  pictures: Picture[];
  /** Where the commander was; null when that is not known. */
  system: number | null;
  /** The system's gas giants when it was last tried. */
  triedWith: number;
}

export function createGiantScans(d: GiantScansDeps): GiantScans {
  const now = d.now ?? Date.now;
  const kept = load(d.keepFile);
  const readLines = d.drawnFile ? createLineTail(d.drawnFile) : () => [];
  let open: Group | null = null;
  let waiting: Group[] = [];
  let index: { giants: GiantIndex; at: number } | null = null;
  let saveTimer: ReturnType<typeof setTimeout> | null = null;

  const own = (r: Body) => !r.edsmHydrated && !r.isSynthetic;
  const giantsIn = (systemAddress: number) => d.scansInSystem(systemAddress).filter((r) => own(r) && flatteningOf(r) != null);

  function giantIndex(): GiantIndex {
    if (!index || now() - index.at > INDEX_MS) index = { giants: indexGiants(filter(d.allScans(), own)), at: now() };
    return index.giants;
  }

  function save(): void {
    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = null;
    if (!d.keepFile) return;
    try {
      writeFileAtomic(d.keepFile, `${JSON.stringify({ formatVersion: 1, giants: Object.fromEntries(kept) })}\n`, "utf8");
    } catch {
      /* kept in memory; the next change tries again */
    }
  }

  function changed(): void {
    if (d.noTimers) save();
    else saveTimer ??= setTimeout(save, SAVE_MS);
  }

  /** Keeps one picture as its body's. Two that disagree: neither is trusted, and the next one decides. */
  function keep(b: Body, p: Picture): void {
    const k = bodyKey(b.systemAddress, b.bodyId);
    const was = kept.get(k);
    if (was) {
      if (was.green === p.green && was.colours.every((c, i) => c.every((v, ch) => Math.abs(v - p.colours[i]![ch]!) < SAME_COLOUR))) return;
      kept.delete(k);
    } else {
      kept.set(k, { body: b.bodyName, system: b.starSystem, colours: p.colours, green: p.green, at: new Date(p.at).toISOString() });
      tellGreen(p, [b]);
    }
    changed();
    d.onChange?.();
  }

  function tellGreen(p: Picture, bodies: Body[]): void {
    if (!p.green || (p.told && !bodies.length)) return;
    p.told = true;
    d.onGreen?.({ bodies, colours: p.colours, at: new Date(p.at).toISOString() });
  }

  /** Gives a group's pictures to one system's bodies; the ones left over. */
  function give(pictures: Picture[], bodies: readonly Body[]): Picture[] {
    const found = pictures.map((p) => ({ p, m: matchGiant(p.flattening, bodies) }));
    const shapes = new Set(pictures.map((p) => p.flattening)).size;
    const fitting = new Set(found.filter((f) => f.m).map((f) => f.p.flattening)).size;
    if (shapes >= MAP_PICTURES && fitting * 2 < shapes) return pictures;
    const left: Picture[] = [];
    for (const { p, m } of found) {
      if (!m) left.push(p);
      else if ("sure" in m) keep(m.sure, p);
      else tellGreen(p, m.either);
    }
    return left;
  }

  /** Tries a group; true when nothing of it needs to wait. */
  function settle(g: Group): boolean {
    const map = g.pictures.length >= MAP_PICTURES ? systemOfPictures(g.pictures.map((p) => p.flattening), giantIndex()) : null;
    const system = map ?? g.system;
    if (system != null) {
      const bodies = giantsIn(system);
      g.triedWith = bodies.length;
      g.pictures = give(g.pictures, bodies);
    }
    return !g.pictures.length || system !== g.system;
  }

  function tick(): void {
    const here = d.here();
    for (const line of readLines()) {
      const drawn = parseDrawnGiant(line);
      const read = drawn && readGiantPalette(drawn.rgb);
      if (!read) continue;
      if (open && drawn.at - open.pictures[open.pictures.length - 1]!.at > ONE_MAP_MS) finish(open);
      open ??= { pictures: [], system: here && drawn.at >= here.since ? here.systemAddress : null, triedWith: -1 };
      open.pictures.push({ at: drawn.at, flattening: drawn.flattening, ...read });
    }
    if (open && now() - open.pictures[open.pictures.length - 1]!.at > ONE_MAP_MS) finish(open);
    // What waits: tried again when the system has more scans, dropped once the commander has left.
    waiting = waiting.filter((g) => {
      const gone = g.system !== here?.systemAddress;
      if (!gone && giantsIn(g.system!).length !== g.triedWith && settle(g)) return false;
      for (const p of g.pictures) if (gone || now() - p.at > GREEN_WAIT_MS) tellGreen(p, []);
      return !gone;
    });
  }

  function finish(g: Group): void {
    open = null;
    // Drawn before EDEXO knew where the commander was: only a map that names itself counts.
    if (settle(g) || g.system == null) return;
    waiting.push(g);
    if (waiting.length > WAITING_MAX) waiting.shift();
  }

  const timer = d.noTimers || !d.drawnFile ? null : setInterval(tick, TICK_MS);
  timer?.unref?.();

  return {
    greenOf: (k): GreenGiantPicture | null => {
      const r = kept.get(k);
      return r ? (r.green ? "green" : "notGreen") : null;
    },
    rows: () => kept,
    markSent(sent) {
      const at = new Date(now()).toISOString();
      for (const [k, sources] of sent) {
        const r = kept.get(k);
        if (r) r.sent = { sources, at };
      }
      if (sent.size) changed();
    },
    tick,
    stop() {
      if (timer) clearInterval(timer);
      if (saveTimer) save();
    },
  };
}

function* filter<T>(rows: Iterable<T>, want: (r: T) => boolean): Iterable<T> {
  for (const r of rows) if (want(r)) yield r;
}

function load(file: string | null): Map<string, GiantScanRow> {
  const out = new Map<string, GiantScanRow>();
  if (!file || !existsSync(file)) return out;
  try {
    const raw = JSON.parse(readFileSync(file, "utf8")) as { giants?: Record<string, GiantScanRow> };
    for (const [k, r] of Object.entries(raw.giants ?? {})) {
      if (!r || !Array.isArray(r.colours) || r.colours.length !== 7 || typeof r.green !== "boolean") continue;
      if (r.sent && !Array.isArray(r.sent.sources)) delete r.sent; // unreadable: sent once more rather than never
      out.set(k, r);
    }
  } catch {
    // A broken file starts empty rather than stopping the app, moved aside first.
    setAsideUnreadable(file);
  }
  return out;
}
