/**
 * Green gas giants seen by edexo_hud.dll's GGG detector (owner 2026-12-19: "EDEXO alert if GGG is detected even from
 * the DLL, but make it different from the one we get from the journals, like a notable body 'Body 2 - Green Gas Giant
 * (d3d11)'"). His exe only: started where ownerTools.ts is on.
 *
 * The DLL's owner build (native/edexo-hud/src/gggdetect.h) writes a row to
 * %LOCALAPPDATA%/ED Exo Compare/hud-dll/ggg-palettes/ggg-found.tsv for every gas giant palette that holds the game's
 * default green (a cloud layer on a band border): the game's own verdict, nudged temperature or not. The row names
 * the palette's .bin, whose pixel shader constants hold the picture's flattening: c2 = (size/4, 1+e, 1-e, 1+e), and
 * e = 0.418 ω²R³/(GM) from the journal's RotationPeriod, Radius and MassEM (docs ggg-other-tools-18122026.md, 209
 * palettes matched). So the body is found among the scans: the current system's first, then every scan.
 */
import { closeSync, existsSync, openSync, readFileSync, readSync, statSync } from "node:fs";
import path from "node:path";
import { bodyKey as toBodyKey } from "../shared/bodyKey.js";

/** e / (ω²R³/GM), fitted on 209 palettes (#55 0.419, Phraa Flya HY-S c20-59 1 0.417). */
export const FLATTENING_K = 0.418;
const G = 6.674e-11;
const EARTH_KG = 5.97219e24;

export interface GggFoundRow {
  utc: string;
  shader: string;
  rows: number;
  picturePx: number;
  c0: string;
  green: number;
  greenFirst: number;
  greenPeak: number;
  /** The palette's PNG, beside ggg-found.tsv; its .bin has the same name. */
  file: string;
}

/** One ggg-found.tsv line (the header and broken lines: null). */
export function parseFoundRow(line: string): GggFoundRow | null {
  const p = line.replace(/[\r\n]+$/, "").split("\t");
  if (p.length < 16 || !/^\d{4}-\d\d-\d\dT/.test(p[0]!)) return null;
  const rows = Number(p[2]!.split("x")[1]);
  const file = p[15]!.split(" ")[0]!;
  if (!Number.isFinite(rows) || !file.endsWith(".png")) return null;
  return {
    utc: p[0]!,
    shader: p[1]!,
    rows,
    picturePx: Number(p[3]),
    c0: p[5]!,
    green: Number(p[11]),
    greenFirst: Number(p[12]),
    greenPeak: Number(p[14]),
    file,
  };
}

/** The picture's flattening e from the palette's .bin (slot 0-3: byte count, then the bytes; c2.y is slot 2's float 9). */
export function flatteningOfBin(buf: Buffer): number | null {
  let at = 0;
  for (let slot = 0; slot < 4 && at + 4 <= buf.length; slot++) {
    const n = buf.readUInt32LE(at);
    if (slot === 2) {
      if (n < 48 || at + 4 + 40 > buf.length) return null;
      const e = buf.readFloatLE(at + 4 + 36) - 1;
      return e > 0 ? e : null;
    }
    at += 4 + n;
  }
  return null;
}

export interface FlatBody {
  systemAddress: number;
  bodyId: number;
  bodyName: string;
  starSystem: string;
  planetClass?: string;
  massEM?: number;
  radius?: number;
  rotationPeriod?: number;
}

/** The flattening a body's picture gets, from its scan; null without rotation, radius or mass. */
export function expectedFlattening(b: FlatBody): number | null {
  if (!b.rotationPeriod || !b.radius || !b.massEM) return null;
  const w = (2 * Math.PI) / Math.abs(b.rotationPeriod);
  return (FLATTENING_K * w * w * b.radius ** 3) / (G * b.massEM * EARTH_KG);
}

export interface FlatMatch<B extends FlatBody> {
  body: B;
  /** |log(seen / expected)|. */
  d: number;
  /** Another gas giant fits about as well (two lookalikes in one system): say both. */
  runnerUp: B | null;
}

/** The gas giant whose expected flattening is closest; null when none is within 10 %. */
export function matchFlattening<B extends FlatBody>(e: number, bodies: Iterable<B>): FlatMatch<B> | null {
  let best: { b: B; d: number } | null = null;
  let second: { b: B; d: number } | null = null;
  for (const b of bodies) {
    if (!/giant/i.test(b.planetClass ?? "")) continue;
    const x = expectedFlattening(b);
    if (!x) continue;
    const d = Math.abs(Math.log(e / x));
    if (!best || d < best.d) {
      second = best;
      best = { b, d };
    } else if (!second || d < second.d) second = { b, d };
  }
  if (!best || best.d > 0.1) return null;
  const close = second && second.d - best.d < 0.03 && second.d <= 0.1 ? second.b : null;
  return { body: best.b, d: best.d, runnerUp: close };
}

/** `Phraa Flya HY-S c20-59 2` in `Phraa Flya HY-S c20-59` -> `Body 2`. */
export function shortBodyLabel(bodyName: string, system: string): string {
  const rest = system && bodyName.toLowerCase().startsWith(system.toLowerCase()) ? bodyName.slice(system.length).trim() : "";
  return rest ? `Body ${rest}` : bodyName;
}

/** The cloud layer (1 = the surface) the palette's greenest entry stands for: entry 255 is layer 1, entry 0 layer 7. */
export function greenLayer(peak: number): number | null {
  if (!(peak >= 0 && peak <= 255)) return null;
  return Math.round(1 + (6 * (255 - peak)) / 255);
}

export interface GggD3d11Notice {
  id: string;
  system: string;
  systemAddress: number | null;
  body: string | null;
  bodyKey: string | null;
  title: string;
  text: string;
}

/** The notice for one found row: the body when it is known, else what the picture says. */
export function noticeFor(row: GggFoundRow, m: FlatMatch<FlatBody> | null): GggD3d11Notice {
  const layer = greenLayer(row.greenPeak);
  const seen = `the game coloured its picture with the default green${layer ? ` on cloud layer ${layer} of 7` : ""} (edexo_hud.dll, ${row.utc.slice(11, 16)} UTC)`;
  if (!m) {
    return {
      id: `ggg-d3d11:c0:${row.c0}`,
      system: "",
      systemAddress: null,
      body: null,
      bodyKey: null,
      title: "Unknown body - Green Gas Giant (d3d11)",
      text: `A gas giant not among your scans (no scan with its rotation, radius and mass): ${seen}.`,
    };
  }
  const b = m.body;
  const label = shortBodyLabel(b.bodyName, b.starSystem);
  const or = m.runnerUp ? ` (or ${shortBodyLabel(m.runnerUp.bodyName, m.runnerUp.starSystem)}: both spin and flatten alike)` : "";
  return {
    id: `ggg-d3d11:${toBodyKey(b.systemAddress, b.bodyId)}`,
    system: b.starSystem,
    systemAddress: b.systemAddress,
    body: label.replace(/^Body /, ""),
    bodyKey: toBodyKey(b.systemAddress, b.bodyId),
    title: `${label} - Green Gas Giant (d3d11)`,
    text: `${b.bodyName} in ${b.starSystem}${or}: ${seen}.`,
  };
}

export interface GggD3d11Watcher {
  /** Reads the rows added since the last call; true when a notice went out. */
  tick(): boolean;
  stop(): void;
}

/** %LOCALAPPDATA%/ED Exo Compare/hud-dll/ggg-palettes, where the DLL writes. */
export function gggPalettesDir(env: NodeJS.ProcessEnv = process.env): string | null {
  return env.LOCALAPPDATA ? path.join(env.LOCALAPPDATA, "ED Exo Compare", "hud-dll", "ggg-palettes") : null;
}

export function createGggD3d11Watcher(opts: {
  dir: string;
  currentSystemBodies: () => Iterable<FlatBody>;
  allBodies: () => Iterable<FlatBody>;
  notify: (n: GggD3d11Notice, at: string) => boolean;
  /** Push the notices out (the timer's own call; tick's callers push themselves). */
  onAdded?: () => void;
  everyMs?: number;
}): GggD3d11Watcher {
  const found = path.join(opts.dir, "ggg-found.tsv");
  let offset = 0;
  let rest = "";
  let first = true;

  function read(): string {
    if (!existsSync(found)) return "";
    const size = statSync(found).size;
    if (size < offset) {
      offset = 0; // a new file
      rest = "";
    }
    if (size === offset) return "";
    const fd = openSync(found, "r");
    try {
      const buf = Buffer.alloc(size - offset);
      readSync(fd, buf, 0, buf.length, offset);
      offset = size;
      return buf.toString("utf8");
    } finally {
      closeSync(fd);
    }
  }

  function tick(): boolean {
    let text: string;
    try {
      text = rest + read();
    } catch {
      return false; // the DLL is writing; next time
    }
    const lines = text.split("\n");
    rest = lines.pop() ?? "";
    // The rows already there when EDEXO starts came while it was closed: the system the commander was in then is not
    // known, so they count only when their body is (a picture key alone would make a puzzling notice).
    const old = first;
    first = false;
    let added = false;
    for (const line of lines) {
      const row = parseFoundRow(line);
      if (!row) continue;
      let e: number | null = null;
      try {
        e = flatteningOfBin(readFileSync(path.join(opts.dir, row.file.replace(/\.png$/, ".bin"))));
      } catch {
        /* no .bin: the body stays unknown */
      }
      // The current system first (FSS, cockpit); then every scan, where only a close and lone fit counts: among
      // thousands of giants many flatten within a few per cent of any picture (a system map of another system).
      let m = e ? matchFlattening(e, opts.currentSystemBodies()) : null;
      if (!m && e) {
        const g = matchFlattening(e, opts.allBodies());
        m = g && g.d < 0.01 && !g.runnerUp ? g : null;
      }
      if (!m && old) continue;
      if (opts.notify(noticeFor(row, m), row.utc)) added = true;
    }
    return added;
  }

  const timer = setInterval(() => {
    if (tick()) opts.onAdded?.();
  }, opts.everyMs ?? 3000);
  timer.unref?.();
  return { tick, stop: () => clearInterval(timer) };
}
