/**
 * Helium-rich boxels (owner 2026-12-01: "build the helium mark"; shared/heliumRich.ts). A boxel's gas giants all read
 * about the same helium share, so one gas giant scan anywhere in it says whether its other systems' gas giants are
 * likely helium-rich. Two sources, his own over the file's:
 * - his gas giant scans in the boxel's systems (`systemHeliumOf`, from his journals);
 * - `data/boxel/boxel-helium.bin`: EDAstro's gas giants (CC BY-NC-SA 3.0, CMDR Orvidius; allowed while EDEXO is
 *   non-commercial — NOTICE.md), the boxels whose systems read 29.5 % helium and more (84,814 boxels, 0.4 MB), built
 *   by docs/perf/procgen-sample-01122026/helium_export.py.
 */
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import type { BoxelHelium } from "../shared/heliumRich.js";
import { gasSharePercent } from "../shared/atmosphereGasShare.js";
import type { PlanetScan } from "../shared/types.js";

const MAGIC = "EDEXOHEL";

export interface HeliumTable {
  meta: Record<string, unknown>;
  /** Boxel base address (its system 0's) → helium % and the systems that read it. */
  boxels: Map<number, { helium: number; systems: number }>;
}

export function parseHeliumTable(buf: Buffer): HeliumTable {
  if (buf.length < 16 || buf.toString("latin1", 0, 8) !== MAGIC) throw new Error("not a boxel-helium file");
  const version = buf.readUInt32LE(8);
  if (version !== 1) throw new Error(`boxel-helium version ${version} is not supported`);
  const metaLen = buf.readUInt32LE(12);
  let at = 16 + metaLen;
  if (at > buf.length) throw new Error("boxel-helium file is truncated");
  const meta = JSON.parse(buf.toString("utf8", 16, at)) as Record<string, unknown>;
  const boxels = new Map<number, { helium: number; systems: number }>();
  while (at < buf.length) {
    if (at + 5 > buf.length) throw new Error("boxel-helium file is truncated");
    const mc = buf.readUInt8(at);
    const count = buf.readUInt32LE(at + 1);
    at += 5;
    let key = 0;
    for (let i = 0; i < count; i++) {
      let gap = 0;
      let scale = 1;
      for (;;) {
        if (at >= buf.length) throw new Error("boxel-helium file is truncated");
        const b = buf[at++]!;
        gap += (b & 0x7f) * scale;
        scale *= 128;
        if (b < 0x80) break;
      }
      if (i > 0 && gap === 0) throw new Error("boxel-helium file is not sorted");
      key += gap;
      if (at + 3 > buf.length) throw new Error("boxel-helium file is truncated");
      boxels.set(key * 8 + mc, { helium: buf.readUInt16LE(at) / 100, systems: buf.readUInt8(at + 2) });
      at += 3;
    }
  }
  return { meta, boxels };
}

let cache: { root: string; table: HeliumTable | null } | null = null;

/** The shipped table under `root` (the app's data folder's parent), read once; null when it is missing or broken. */
export function loadHeliumTable(root: string): HeliumTable | null {
  if (cache?.root === root) return cache.table;
  const file = path.join(root, "data", "boxel", "boxel-helium.bin");
  let table: HeliumTable | null = null;
  try {
    table = existsSync(file) ? parseHeliumTable(readFileSync(file)) : null;
  } catch {
    table = null;
  }
  cache = { root, table };
  return table;
}

export function clearHeliumTable(): void {
  cache = null;
}

/**
 * The helium his scans of one system read: its gas giants' lowest helium share (a helium-rich giant reads a little
 * more than the others); null when he scanned no gas giant there with its atmosphere.
 */
export function systemHeliumOf(records: Iterable<{ planetClass?: string | null; atmosphereComposition?: unknown }>): number | null {
  let low: number | null = null;
  for (const r of records) {
    if (!/gas giant/i.test(r.planetClass ?? "")) continue;
    const he = gasSharePercent(r as unknown as PlanetScan, "Helium");
    if (he == null || !(he > 0)) continue;
    if (low == null || he < low) low = he;
  }
  return low;
}

/**
 * A boxel's helium (`base`: its system 0's address): the mean of what his scans read in its systems (`mine`), else
 * the file's; null when neither knows it or the file's boxel is under the mark.
 */
export function boxelHeliumOf(base: number, mine: readonly number[], table: HeliumTable | null): BoxelHelium | null {
  if (mine.length) return { helium: mine.reduce((t, x) => t + x, 0) / mine.length, systems: mine.length, from: "scan" };
  const t = table?.boxels.get(base);
  return t ? { helium: t.helium, systems: t.systems, from: "edastro" } : null;
}
