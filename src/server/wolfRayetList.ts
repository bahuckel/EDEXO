/**
 * Predicted first-discovery Wolf-Rayet stars across the galaxy. Wolf-Rayets are mass code h stars, and every sector has
 * one h boxel ("Sector AA-A h"). `data/boxel/h-boxels.bin` holds each h boxel Spansh or EDAstro knows systems of: its
 * highest system number, the numbers already known (no first discovery there) and its window verdict from the known main
 * stars. Each unknown number up to the highest gets the app's h odds (shared/stellarTypes.ts `hStarOdds`), times the
 * chance that it is a system at all (`hYoungGone`: in a sector explored to its end the numbers left are gaps).
 *
 * Judged on systems logged after the list was made (1 to 15 December 2026): of 107 listed at 45 % or more, 71 were
 * Wolf-Rayets; of 103 it did not list, none.
 *
 * h boxels are not placed: a system's position is its sector's centre, up to 1,109 ly off, so the list gives names to
 * search in the game's galaxy map. The map tells the star's class to whoever targets the system or plots a route to it,
 * and the journal and NavRoute.json repeat it: {@link checkWolfRayets}.
 */
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import type { Vec3 } from "../shared/boxelOrder.js";
import { boxelFrame } from "../shared/stellarPlacement.js";
import { hExplored, hStarOdds, hYoungGone, type WindowVerdict } from "../shared/stellarTypes.js";
import type { PredictedWolfRayet, WolfRayetCheck, WolfRayetSector } from "../shared/dto/wolfRayets.js";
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

/** Half an h boxel's diagonal: how far a system can be from its sector's centre. */
export const H_WITHIN_LY = Math.round((1280 / 2) * Math.sqrt(3));

/** One h boxel as the list and the checks read it. */
interface Sector {
  box: HBoxel;
  base: bigint;
  shift: bigint;
  centre: Vec3;
  /** How many of its numbers are known. */
  known: number;
}

/** Known numbers a sector needs besides the star judged: with fewer, its verdict would stand on that very star. */
const CHECK_OTHERS = 3;

let cache: { root: string; list: PredictedWolfRayet[] | null; sectors: Map<string, Sector> } | null = null;

const isWolfRayet = (starClass: string) => /^W/i.test(starClass.trim());

/** Every unknown h system with a Wolf-Rayet share of 10 % or more, from the shipped file; null without it. */
export function predictedWolfRayets(root: string): PredictedWolfRayet[] | null {
  if (cache?.root === root) return cache.list;
  let list: PredictedWolfRayet[] | null = null;
  const sectors = new Map<string, Sector>();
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
        let knownCount = 0;
        for (let n = 0; n <= b.highest; n++) if (b.known[n >> 3]! & (1 << (n & 7))) knownCount++;
        const gone = hYoungGone(hExplored(knownCount, b.highest));
        sectors.set(b.sector.toLowerCase(), { box: b, base: frame.base, shift: frame.shift, centre, known: knownCount });
        for (let n = 0; n <= b.highest; n++) {
          if (b.known[n >> 3]! & (1 << (n & 7))) continue;
          if (nebulae.has(n) || handPlaced.has(n)) continue;
          const address = frame.base | (BigInt(n) << frame.shift);
          const h = hStarOdds(address, b.verdict);
          const w = h.odds.find((o) => o.key === "W")?.share ?? 0;
          const share = Math.round(w * (h.young ? 1 - gone : 1) * 1000) / 1000;
          if (share < 0.1) continue;
          list.push({ name: `${b.sector} AA-A h${n}`, address: String(address), share, sub: h.sub ?? null, birthMass: h.birthMass, centre });
        }
      }
    }
  } catch {
    list = null;
  }
  cache = { root, list, sectors };
  return list;
}

/** A main star the game has told: a target, a hop of a plotted route or a visit. */
export interface SeenStar {
  name: string;
  starClass: string;
}

/**
 * Of the systems whose star he knows, those whose likeliest type is a Wolf-Rayet, and whether it was one. The right
 * ones first, then by name. Left out: a sector where hardly any other star is known (Assairts AA-A h0, its only one).
 */
export function checkWolfRayets(root: string, seen: Iterable<SeenStar>): WolfRayetCheck[] {
  if (!predictedWolfRayets(root)) return [];
  const out = new Map<string, WolfRayetCheck>();
  for (const s of seen) {
    if (!s.starClass) continue;
    const m = /^(.*) AA-A h(\d+)$/i.exec(s.name);
    const sector = m ? cache!.sectors.get(m[1]!.toLowerCase()) : undefined;
    if (!m || !sector) continue;
    const n = Number(m[2]);
    const own = n <= sector.box.highest && sector.box.known[n >> 3]! & (1 << (n & 7)) ? 1 : 0;
    if (sector.known - own < CHECK_OTHERS) continue;
    const h = hStarOdds(sector.base | (BigInt(n) << sector.shift), sector.box.verdict);
    if (h.odds[0]?.key !== "W") continue;
    out.set(s.name.toLowerCase(), { name: s.name, starClass: s.starClass, right: isWolfRayet(s.starClass) });
  }
  return [...out.values()].sort((a, b) => Number(b.right) - Number(a.right) || a.name.localeCompare(b.name, "en", { numeric: true }));
}

/**
 * The nearest sectors to `from` with predicted Wolf-Rayets of `minShare` or more (`limit` sectors, each with its
 * `perSector` likeliest systems), and how many such systems the galaxy holds. `seen`: stars he knows; one that is no
 * Wolf-Rayet leaves the list, one that is comes first in its sector. `visited`: systems he has been to, off the list.
 */
export function nearestWolfRayets(
  root: string,
  from: Vec3,
  minShare: number,
  limit: number,
  { perSector = 4, seen = [], visited }: { perSector?: number; seen?: Iterable<SeenStar>; visited?: (address: number) => boolean } = {},
): { total: number; sectors: WolfRayetSector[] } | null {
  const all = predictedWolfRayets(root);
  if (!all) return null;
  const classOf = new Map<string, string>();
  for (const s of seen) if (s.starClass && / AA-A h\d+$/i.test(s.name)) classOf.set(s.name.toLowerCase(), s.starClass);
  const by = new Map<string, PredictedWolfRayet[]>();
  let total = 0;
  for (const s of all) {
    const told = classOf.size ? classOf.get(s.name.toLowerCase()) : undefined;
    if (told ? !isWolfRayet(told) : s.share < minShare) continue;
    if (visited?.(Number(s.address))) continue;
    total++;
    const k = s.name.slice(0, s.name.lastIndexOf(" AA-A h"));
    const l = by.get(k) ?? [];
    l.push(told ? { ...s, share: 1, sub: told, seen: told } : s);
    by.set(k, l);
  }
  const num = (s: PredictedWolfRayet) => Number(s.name.slice(s.name.lastIndexOf("h") + 1));
  const sectors = [...by].map(([sector, list]): WolfRayetSector => {
    const c = list[0]!.centre;
    return {
      sector,
      distanceLy: Math.round(Math.hypot(c[0] - from[0], c[1] - from[1], c[2] - from[2])),
      centre: c,
      count: list.length,
      expected: Math.round(list.reduce((a, s) => a + s.share, 0) * 10) / 10,
      systems: [...list].sort((a, b) => b.share - a.share || num(a) - num(b)).slice(0, perSector),
    };
  });
  sectors.sort((a, b) => a.distanceLy - b.distanceLy || b.count - a.count);
  return { total, sectors: sectors.slice(0, limit) };
}

export function clearWolfRayets(): void {
  cache = null;
}
