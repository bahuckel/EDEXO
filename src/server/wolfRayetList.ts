/**
 * Predicted first-discovery Wolf-Rayet stars across the galaxy (owner 2026-12-01, docs/plan-01122026-queue.md item 7:
 * "Galaxy-wide Wolf-Rayet list"). Wolf-Rayets are mass code h stars, and every sector has one h boxel ("Sector AA-A
 * h"). `data/boxel/h-boxels.bin` (docs/perf/procgen-sample-01122026/h_boxels_export.ts) holds each h boxel Spansh or
 * EDAstro knows systems of: its highest system number, the numbers already known (no first discovery there) and its
 * window verdict from the known main stars. Each unknown number up to the highest gets the app's h odds
 * (shared/stellarTypes.ts `hStarOdds`); a young-path number is no system one time in eight (H_YOUNG_GONE). Judged on the
 * h systems Spansh knows (each from the boxel's others): shown 50-60 % Wolf-Rayet → 63 % really, 60-70 % → 61 %,
 * 25-40 % → 32 % (`wr_calib.ts`). h boxels are not placed: a system's position is its sector's centre, up to 1,109 ly
 * off, so the list gives names to search in the game's galaxy map.
 */
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import type { Vec3 } from "../shared/boxelOrder.js";
import { boxelFrame } from "../shared/stellarPlacement.js";
import { H_YOUNG_GONE, hStarOdds, type WindowVerdict } from "../shared/stellarTypes.js";
import { nebulaNumbersIn } from "./nebulaNumbers.js";
import { developerNumbersIn } from "./developerPopulatedSystems.js";
import { cubeTouchesBubble } from "../shared/bubble.js";
import { loadSpatialCatalogue } from "./spatialCatalogue.js";

const MAGIC = "EDEXOWRH";
const VERDICTS: readonly WindowVerdict[] = [null, "alive", "dead", "mixedDead", "mixedAlive", "small", "none"];

export interface HBoxel {
  sector: string;
  base: bigint;
  highest: number;
  verdict: WindowVerdict;
  /** Bit n set: system n is known (Spansh). */
  known: Uint8Array;
}

export function parseHBoxels(buf: Buffer): { meta: Record<string, unknown>; boxels: HBoxel[] } {
  if (buf.length < 20 || buf.toString("latin1", 0, 8) !== MAGIC) throw new Error("not an h-boxels file");
  if (buf.readUInt32LE(8) !== 1) throw new Error("h-boxels version is not supported");
  const metaLen = buf.readUInt32LE(12);
  const meta = JSON.parse(buf.toString("utf8", 16, 16 + metaLen)) as Record<string, unknown>;
  let at = 16 + metaLen;
  const count = buf.readUInt32LE(at);
  at += 4;
  const boxels: HBoxel[] = [];
  for (let i = 0; i < count; i++) {
    if (at >= buf.length) throw new Error("h-boxels file is truncated");
    const len = buf.readUInt8(at);
    const sector = buf.toString("utf8", at + 1, at + 1 + len);
    at += 1 + len;
    if (at + 9 > buf.length) throw new Error("h-boxels file is truncated");
    const base = BigInt(buf.readUIntLE(at, 6));
    const highest = buf.readUInt16LE(at + 6);
    const verdict = VERDICTS[buf.readUInt8(at + 8)] ?? null;
    at += 9;
    const bytes = Math.ceil((highest + 1) / 8);
    if (at + bytes > buf.length) throw new Error("h-boxels file is truncated");
    boxels.push({ sector, base, highest, verdict, known: new Uint8Array(buf.subarray(at, at + bytes)) });
    at += bytes;
  }
  return { meta, boxels };
}

export interface PredictedWolfRayet {
  name: string;
  address: string;
  /** How likely the system is a Wolf-Rayet, its young-path gap taken off. */
  share: number;
  /** The likeliest subtype ("WO", "WC", "WN", "WNC"). */
  sub: string | null;
  /** Birth mass, 1/256 solar masses (the subtype goes by it: {@link wolfRayetSubShare}). */
  birthMass: number;
  /** The sector's centre: the system is up to {@link H_WITHIN_LY} from it. */
  centre: Vec3;
}

/** Half an h boxel's diagonal: how far a system can be from its sector's centre. */
export const H_WITHIN_LY = Math.round((1280 / 2) * Math.sqrt(3));

let cache: { root: string; list: PredictedWolfRayet[] | null } | null = null;

/** Every unknown h system with a Wolf-Rayet share of 10 % or more, from the shipped file; null without it. */
export function predictedWolfRayets(root: string): PredictedWolfRayet[] | null {
  if (cache?.root === root) return cache.list;
  let list: PredictedWolfRayet[] | null = null;
  try {
    const file = path.join(root, "data", "boxel", "h-boxels.bin");
    if (existsSync(file)) {
      list = [];
      // Nebulae take a system number (owner 2026-12-04: Dryi Aoc AA-A h60 was listed, it is a nebula): left out.
      const catalogue = loadSpatialCatalogue(root);
      for (const b of parseHBoxels(readFileSync(file)).boxels) {
        const nebulae = nebulaNumbersIn(catalogue, `${b.sector} AA-A h`);
        const frame = boxelFrame(b.base);
        // The Bubble and Frontier's own systems are not predicted (owner 2026-12-04, shared/bubble.ts).
        if (!frame || frame.code !== "h" || cubeTouchesBubble(frame.origin, frame.cubeLy)) continue;
        const handPlaced = developerNumbersIn(frame.base);
        const half = frame.cubeLy / 2;
        const centre: Vec3 = [frame.origin[0] + half, frame.origin[1] + half, frame.origin[2] + half];
        for (let n = 0; n <= b.highest; n++) {
          if (b.known[n >> 3]! & (1 << (n & 7))) continue;
          if (nebulae.has(n) || handPlaced.has(n)) continue;
          const address = frame.base | (BigInt(n) << frame.shift);
          const h = hStarOdds(address, b.verdict);
          const w = h.odds.find((o) => o.key === "W")?.share ?? 0;
          const share = Math.round(w * (h.young ? 1 - H_YOUNG_GONE : 1) * 1000) / 1000;
          if (share < 0.1) continue;
          list.push({ name: `${b.sector} AA-A h${n}`, address: String(address), share, sub: h.sub ?? null, birthMass: h.birthMass, centre });
        }
      }
    }
  } catch {
    list = null;
  }
  cache = { root, list };
  return list;
}

export interface WolfRayetSector {
  sector: string;
  /** To the sector's centre, light years. */
  distanceLy: number;
  /** Its systems with a share of the asked minimum or more. */
  count: number;
  /** The likeliest of them (at most `perSector`), likeliest first, then by number. */
  systems: PredictedWolfRayet[];
}

/**
 * The nearest sectors to `from` with predicted Wolf-Rayets of `minShare` or more (`limit` sectors, each with its
 * `perSector` likeliest systems), and how many such systems the galaxy holds.
 */
export function nearestWolfRayets(
  root: string,
  from: Vec3,
  minShare: number,
  limit: number,
  perSector = 4,
): { total: number; sectors: WolfRayetSector[] } | null {
  const all = predictedWolfRayets(root);
  if (!all) return null;
  const by = new Map<string, PredictedWolfRayet[]>();
  let total = 0;
  for (const s of all) {
    if (s.share < minShare) continue;
    total++;
    const k = s.name.slice(0, s.name.lastIndexOf(" AA-A h"));
    const l = by.get(k);
    if (l) l.push(s);
    else by.set(k, [s]);
  }
  const num = (s: PredictedWolfRayet) => Number(s.name.slice(s.name.lastIndexOf("h") + 1));
  const sectors = [...by].map(([sector, list]) => {
    const c = list[0]!.centre;
    return {
      sector,
      distanceLy: Math.round(Math.hypot(c[0] - from[0], c[1] - from[1], c[2] - from[2])),
      count: list.length,
      systems: [...list].sort((a, b) => b.share - a.share || num(a) - num(b)).slice(0, perSector),
    };
  });
  sectors.sort((a, b) => a.distanceLy - b.distanceLy || b.count - a.count);
  return { total, sectors: sectors.slice(0, limit) };
}

export function clearWolfRayets(): void {
  cache = null;
}
