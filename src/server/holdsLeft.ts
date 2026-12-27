/**
 * The chances of a system he honked and is scanning: how often the bodies not scanned yet hold one of a kind.
 *
 * Two steps. Each body left is taken as likely as the next one: 1 - (1 - p) ^ (the part left), p the honk's chance
 * (server/systemHolds.ts). Then what the scanned ones are moves it: their kinds and temperatures, where the ids not seen
 * yet lie between them (nearer in, further out, across the temperate zone) and how much is left
 * (data/boxel/left-odds.json: for each kind 60 small decision trees, whose leaves add up in hundredths of a logit).
 *
 * Fitted on the scans of 228,000 systems first seen before July 2026, in the order they were made, each stopped at two
 * chance points; judged on 156,000 such stops in 88,000 later ones. Area under the curve, the first step alone and with the second:
 * Stratum Tectonicas 0.813 to 0.893, terraformable 0.838 to 0.893, valuable world 0.800 to 0.845, biology 0.753 to
 * 0.773 (a model with no limit on its size: 0.907, 0.914, 0.860, 0.785). Better at every stage of a scan and in every
 * mass code; what is said is what is held (terraformable 10.0 and 10.2 %, was 11.2 said).
 */
import type { HoldKey, HoldShares, SystemHolds } from "../shared/systemHolds.js";
import raw from "../../data/boxel/left-odds.json";

/** A body scanned so far (stars too, belts not). */
export interface ScannedBody {
  id: number;
  star: boolean;
  planetClass?: string | null;
  /** Its surface temperature (K) and its distance from the arrival star (ls), where the scan says them. */
  temp?: number | null;
  ls?: number | null;
  landable?: boolean;
  /** Landable, with an atmosphere. */
  landAtm?: boolean;
  terra?: boolean;
  bio?: boolean;
}

/** A tree: its splits, four numbers each (fact, threshold, where to go up to it, where above), and its leaves; leaf n is -n - 1. */
type Tree = [splits: number[], leaves: number[]];
const FILE = raw as unknown as { facts: string[]; kinds: Partial<Record<HoldKey, Tree[]>> };

/** Temperature bands of the bodies on both sides of a gap in the ids. */
const GAP_EDGES = [90, 160, 250, 450];

/** What the scanned bodies tell of the rest, by the names the file uses; -1 (or 9 and -9) where nothing tells. */
export function scannedFacts(scanned: readonly ScannedBody[], bodies: number): Record<string, number> {
  const byId = [...scanned].sort((a, b) => a.id - b.id);
  const temp = (b: ScannedBody) => (!b.star && b.temp != null && b.temp > 0 ? b.temp : null);
  const planets = byId.filter((b) => !b.star);
  const count = (of: (b: ScannedBody) => unknown) => planets.reduce((n, b) => n + (of(b) ? 1 : 0), 0);
  const kind = (re: RegExp) => count((b) => re.test(b.planetClass ?? ""));
  const temps = planets.flatMap((b) => temp(b) ?? []);
  const within = (from: number, to: number) => temps.filter((t) => t >= from && t < to).length;
  const most = (xs: number[]) => (xs.length ? Math.max(...xs) : -1);

  // The ids missing between two scanned bodies, by how warm these are. The ids also count belts, rings and barycentres.
  const gaps = [0, 0, 0, 0, 0];
  let gap = 0;
  let head = 0;
  let cross = 0;
  for (let i = 1; i < byId.length; i++) {
    const n = Math.min(8, byId[i]!.id - byId[i - 1]!.id - 1);
    if (n <= 0) continue;
    gap += n;
    const a = temp(byId[i - 1]!);
    const b = temp(byId[i]!);
    if (a == null) head += n;
    const low = Math.min(a ?? Infinity, b ?? Infinity);
    if (low === Infinity) continue;
    const high = Math.max(a ?? 0, b ?? 0);
    if (high >= 250 && low <= 350) cross += n;
    const mean = Math.sqrt(low * high);
    const band = GAP_EDGES.findIndex((e) => mean < e);
    gaps[band < 0 ? GAP_EDGES.length : band]! += n;
  }

  // How far out a body would be at 280 K, by the scanned ones, and the nearest scanned one on either side of it.
  const placed = planets.filter((b) => temp(b) != null && (b.ls ?? 0) > 0);
  const zones = placed.map((b) => (b.temp! / 280) ** 2 * b.ls!).sort((a, b) => a - b);
  const mid = zones.length >> 1;
  const hz = !zones.length ? -1 : zones.length % 2 ? zones[mid]! : (zones[mid - 1]! + zones[mid]!) / 2;
  const ways = placed.map((b) => Math.log(b.ls! / hz));

  const nleft = bodies - scanned.length;
  const stars = scanned.length - planets.length;
  return {
    left: Math.min(1, Math.max(0, nleft / Math.max(1, bodies - stars))),
    nleft,
    seen: scanned.length,
    star: stars,
    land: count((b) => b.landable),
    landAtm: count((b) => b.landAtm),
    bio: count((b) => b.bio),
    terra: count((b) => b.terra),
    gg: kind(/gas giant/i),
    hmc: kind(/^(high metal|metal rich)/i),
    rock: kind(/^rocky/i),
    icy: kind(/^icy/i),
    tmin: temps.length ? Math.min(...temps) : -1,
    tmax: most(temps),
    tlast: (byId.length ? temp(byId.at(-1)!) : null) ?? -1,
    lsmax: most(planets.flatMap((b) => b.ls ?? [])),
    zone: within(230, 450),
    cool: within(90, 230),
    gap,
    head,
    cross,
    tail: Math.max(0, nleft - gap),
    ...Object.fromEntries(gaps.map((n, i) => [`g${i}`, n])),
    hz,
    inn: Math.max(-9, ...ways.filter((w) => w < 0)),
    out: Math.min(9, ...ways.filter((w) => w >= 0)),
  };
}

function treeSum(trees: readonly Tree[], facts: readonly number[]): number {
  let sum = 0;
  for (const [splits, leaves] of trees) {
    let at = splits.length ? 0 : -1;
    while (at >= 0) at = facts[splits[at * 4]!]! <= splits[at * 4 + 1]! ? splits[at * 4 + 2]! : splits[at * 4 + 3]!;
    sum += leaves[-at - 1]!;
  }
  return sum / 100;
}

/**
 * `h` for a system honked and scanned in part: how often the bodies not scanned yet hold one. `found` names the kinds
 * among the scanned ones. Unchanged without a honk, and while only stars are scanned: they tell nothing of planets.
 */
export function holdsLeft(h: SystemHolds, scanned: readonly ScannedBody[], found: readonly HoldKey[] = []): SystemHolds {
  if (h.bodies == null || scanned.every((b) => b.star)) return h;
  const known = scannedFacts(scanned, h.bodies);
  const facts = FILE.facts.map((f) => known[f]!);
  const of = (k: HoldKey): number => {
    const even = 1 - (1 - h[k]) ** known.left!;
    const trees = FILE.kinds[k];
    if (!trees || known.nleft! <= 0) return even;
    const p = Math.min(0.9999, Math.max(0.0001, even));
    return 1 / (1 + Math.exp(-(Math.log(p / (1 - p)) + treeSum(trees, facts))));
  };
  const shares = Object.fromEntries((Object.keys(h.average) as HoldKey[]).map((k) => [k, of(k)])) as HoldShares;
  // Each kind has its own trees: one of the three is never likelier than any of the three.
  shares.valuable = Math.max(shares.valuable, shares.elw, shares.ww, shares.aw);
  for (const k of Object.keys(shares) as HoldKey[]) shares[k] = Math.round(shares[k] * 10000) / 10000;
  return { ...h, ...shares, seen: scanned.length, ...(found.length ? { found: [...found] } : {}) };
}
