/**
 * The gas giant scanner (owner 2026-12-23): edexo_hud.dll, with its switch on, hands over the colours the game painted
 * each gas giant with (giantScanFile.ts), and the number the game knows the body by (giantPicture.ts pictureNumber).
 * Here each picture is given to the scanned body of that number, in whatever system it is, and kept: the seven cloud
 * colours, and whether the game drew it green, which the green gas giant verdict reads (greenGiants.ts `pictures`).
 *
 * A picture of a giant not scanned yet waits for its scan; a green one is told meanwhile, without a name.
 */
import { existsSync, readFileSync } from "node:fs";
import type { ExplorationScanRecord } from "../shared/types.js";
import type { GreenGiantPicture, GreenGiantSource } from "../shared/greenGasGiant.js";
import { bodyKey } from "../shared/bodyKey.js";
import { setAsideUnreadable, writeFileAtomic } from "./atomicWrite.js";
import type { GreenGiantPictures } from "./greenGiants.js";
import { createLineTail, parseDrawnGiant } from "./giantScanFile.js";
import { GIANT_LAYERS, pictureNumber, readGiantPalette, type GiantColour } from "./giantPicture.js";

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

/** A green picture: of a body, or of none scanned (yet). */
export interface GreenPicture {
  body: Body | null;
  colours: GiantColour[];
  at: string;
}

export interface GiantScansDeps {
  /** The DLL's file; null where there is none (not Windows). */
  drawnFile: string | null;
  /** Where the scanned giants are kept. */
  keepFile: string | null;
  /** The journals are read. Before that no picture is looked at: most of what it could be is not known yet. */
  booted: () => boolean;
  /** The system the commander is in, where new scans come from. */
  here: () => number | null;
  scansInSystem: (systemAddress: number) => readonly Body[];
  allScans: () => Iterable<Body>;
  onGreen?: (g: GreenPicture) => void;
  /** Something new was kept. */
  onChange?: () => void;
  now?: () => number;
  /** Tests call tick() themselves. */
  noTimers?: boolean;
}

/** A picture read earlier and kept outside EDEXO (ownerExtra.ts). */
export interface EarlierPicture {
  /** Milliseconds since 1970. */
  at: number;
  /** The body's (giantPicture.ts pictureNumber). */
  number: number;
  colours: GiantColour[];
  green: boolean;
}

export interface GiantScans extends GreenGiantPictures {
  rows(): ReadonlyMap<string, GiantScanRow>;
  /** Takes pictures in as if the game had just drawn them; one older than what is kept changes nothing. */
  add(pictures: readonly EarlierPicture[]): void;
  markSent(sent: ReadonlyMap<string, GreenGiantSource[]>): void;
  tick(): void;
  stop(): void;
}

const TICK_MS = 2_000;
/** A green picture no scan fits is told after this long: the body's scan line may still be on its way. */
const GREEN_WAIT_MS = 20_000;
/** Pictures that wait for scans. */
const WAITING_MAX = 1_000;
const SAVE_MS = 2_000;
/** Two readings of one body differ by less than this. */
const SAME_COLOUR = 2;

interface Picture {
  at: number;
  colours: GiantColour[];
  green: boolean;
  told?: boolean;
}

export function createGiantScans(d: GiantScansDeps): GiantScans {
  const now = d.now ?? Date.now;
  const kept = load(d.keepFile);
  const readLines = d.drawnFile ? createLineTail(d.drawnFile) : () => [];
  /** The scanned gas giants by their number; empty until the first picture comes. */
  const byNumber = new Map<number, Body>();
  /** The system whose giants were last added, and how many it had. */
  let added: { system: number; giants: number } | null = null;
  const waiting = new Map<number, Picture>();
  let saveTimer: ReturnType<typeof setTimeout> | null = null;

  function learn(rows: Iterable<Body>): void {
    for (const r of rows) {
      // An address past 2^53 has lost its last digits: that would be another body's number.
      if (r.edsmHydrated || r.isSynthetic || !/giant/i.test(r.planetClass ?? "") || !Number.isSafeInteger(r.systemAddress)) continue;
      byNumber.set(pictureNumber(r.systemAddress, r.bodyId), r);
    }
  }

  /** All scans once, then those of the system the commander is in as they come. */
  function learnNew(): void {
    if (!byNumber.size) learn(d.allScans());
    const system = d.here();
    if (system == null) return;
    const scans = d.scansInSystem(system);
    if (added?.system === system && added.giants === scans.length) return;
    added = { system, giants: scans.length };
    learn(scans);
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

  /** Keeps one picture as its body's; the newest counts. */
  function keep(b: Body, p: Picture): void {
    const k = bodyKey(b.systemAddress, b.bodyId);
    const was = kept.get(k);
    if (was && p.at < Date.parse(was.at)) return;
    if (was && was.green === p.green && was.colours.every((c, i) => c.every((v, ch) => Math.abs(v - p.colours[i]![ch]!) < SAME_COLOUR))) return;
    kept.set(k, { body: b.bodyName, system: b.starSystem, colours: p.colours, green: p.green, at: new Date(p.at).toISOString() });
    if (p.green && !was?.green) tellGreen(b, p);
    changed();
    d.onChange?.();
  }

  function wait(number: number, p: Picture): void {
    const was = waiting.get(number);
    if (!was || was.at <= p.at) waiting.set(number, { ...p, told: was?.told });
  }

  function tellGreen(body: Body | null, p: Picture): void {
    p.told = true;
    d.onGreen?.({ body, colours: p.colours, at: new Date(p.at).toISOString() });
  }

  function tick(): void {
    if (!d.booted()) return;
    for (const line of readLines()) {
      const drawn = parseDrawnGiant(line);
      const read = drawn && readGiantPalette(drawn.rgb);
      if (read) wait(drawn.number, { at: drawn.at, ...read });
    }
    // Once a picture came, every system he is in is added, wanted now or not: its map can be opened from another one.
    if (waiting.size || byNumber.size) learnNew();
    for (const [number, p] of waiting) {
      const body = byNumber.get(number);
      if (body) {
        waiting.delete(number);
        keep(body, p);
      } else if (p.green && !p.told && now() - p.at > GREEN_WAIT_MS) tellGreen(null, p);
    }
    for (const number of waiting.keys()) {
      if (waiting.size <= WAITING_MAX) break;
      waiting.delete(number);
    }
  }

  const timer = d.noTimers || !d.drawnFile ? null : setInterval(tick, TICK_MS);
  timer?.unref?.();

  return {
    greenOf: (k): GreenGiantPicture | null => {
      const r = kept.get(k);
      return r ? (r.green ? "green" : "notGreen") : null;
    },
    coloursOf: (k) => (kept.size ? (kept.get(k)?.colours ?? null) : undefined),
    rows: () => kept,
    add(pictures) {
      for (const { number, at, colours, green } of pictures) {
        if (Number.isFinite(at) && colours.length === GIANT_LAYERS && colours.every(isColour)) wait(number, { at, colours, green });
      }
    },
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

const isColour = (c: unknown): c is GiantColour => Array.isArray(c) && c.length === 3 && c.every((v) => Number.isFinite(v));

function load(file: string | null): Map<string, GiantScanRow> {
  const out = new Map<string, GiantScanRow>();
  if (!file || !existsSync(file)) return out;
  try {
    const raw = JSON.parse(readFileSync(file, "utf8")) as { giants?: Record<string, GiantScanRow> };
    for (const [k, r] of Object.entries(raw.giants ?? {})) {
      if (!r || !Array.isArray(r.colours) || r.colours.length !== GIANT_LAYERS || !r.colours.every(isColour) || typeof r.green !== "boolean") continue;
      if (r.sent && !Array.isArray(r.sent.sources)) delete r.sent; // unreadable: sent once more rather than never
      out.set(k, r);
    }
  } catch {
    // A broken file starts empty rather than stopping the app, moved aside first.
    setAsideUnreadable(file);
  }
  return out;
}
