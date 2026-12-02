/**
 * What a system nobody has scanned likely holds, by its dice (owner 2026-12-01: "build the odds hints";
 * docs/plan-01122026-procgen-checks.md §4).
 *
 * Two of a system's own rolls (shared/stellarPlacement.ts `systemRolls`) go with what it holds, measured on the EDDN
 * year's 7.36 million fully scanned systems (src/shared/planetOddsTable.ts): the **age path** (roll 1 % 100 up to 50:
 * path A, else B; mass code a one roll later) — in mass code e path B systems hold half again as many bodies and twice
 * the landable ones, in f to h the other way — and the **richness** roll (the roll four before the placement's phase,
 * % 50, in tenths; phase 7 on path A, 8 on B) — gas giants, ringed bodies and the body count rise with it in mass codes
 * a to e (b: a gas giant in 20 % of the poorest systems, 26 % of the richest; 0.47 against 0.76 a system). The table holds the means per mass code,
 * path and richness tenth. They shift the odds; one system still differs a lot from the mean (judged on half the
 * systems, the body count is about 7 off either way), so they are shown as odds against the mass code's average, the
 * way the biology chance is.
 */
import { PLANET_ODDS, type PlanetStatsRow } from "./planetOddsTable.js";
import { systemRolls } from "./stellarPlacement.js";

export interface PlanetStats {
  /** Systems measured. */
  n: number;
  /** Stars, planets and moons (the honk's body count). */
  bodies: number;
  gasGiants: number;
  /** Share of such systems with a gas giant. */
  gasGiantShare: number;
  landable: number;
  ringed: number;
  /** Share with an Earth-like, water or ammonia world. */
  valuableShare: number;
}

export interface PlanetOdds extends PlanetStats {
  path: "A" | "B";
  /** The richness roll in tenths, 0 (poorest) to 9 (richest). */
  richness: number;
  /** The same for every fully scanned system of the mass code. */
  average: PlanetStats;
  /**
   * Sharpened by the boxel's systems whose bodies are known (`sharpenByBoxel`): how many, and what they moved the body
   * count and the gas giant share by.
   */
  boxel?: { systems: number; bodies: number; gasGiantShare: number };
}

/**
 * A boxel's systems are alike in what they hold beyond their dice (docs/plan-01122026-queue.md item 6): the boxel
 * explains a quarter of the gas giants' spread in d (the sector 7 %). Its other systems' mean departure from their own
 * odds, shrunk by n / (n + 8), sharpens an unscanned system's: on the EDDN year's fully scanned systems, judged on half
 * the boxels with k fitted on the other, the body count's error falls 3-8 % and "a gas giant" 5-10 % (Brier d 0.224 →
 * 0.202, c 0.229 → 0.214; docs/perf/procgen-sample-01122026/bodies_sharpen.ts).
 */
export const SHARPEN_K = 8;
export interface KnownBodies {
  /** The system's own odds by its dice. */
  odds: PlanetStats;
  /** Its body count, all of it. */
  bodies: number;
  hasGasGiant: boolean;
}
/**
 * `o` with the boxel's known systems' mean departures (none: `o` as it was). `gasGiants` false: the body count only
 * (a helium-rich gas giant has no body trait of its own, so in a helium-rich boxel its systems would look bare).
 */
export function sharpenByBoxel(o: PlanetOdds, known: readonly KnownBodies[], gasGiants = true): PlanetOdds {
  if (!known.length) return o;
  const n = known.length;
  const w = n / (n + SHARPEN_K);
  const dBodies = (w * known.reduce((t, k) => t + (k.bodies - k.odds.bodies), 0)) / n;
  const dShare = gasGiants ? (w * known.reduce((t, k) => t + ((k.hasGasGiant ? 1 : 0) - k.odds.gasGiantShare), 0)) / n : 0;
  const bodies = Math.max(1, o.bodies + dBodies);
  const gasGiantShare = Math.min(0.99, Math.max(0.01, o.gasGiantShare + dShare));
  return {
    ...o,
    bodies: Math.round(bodies * 10) / 10,
    gasGiantShare: Math.round(gasGiantShare * 1000) / 1000,
    boxel: { systems: n, bodies: Math.round(dBodies * 10) / 10, gasGiantShare: Math.round(dShare * 1000) / 1000 },
  };
}

/** Gas giants this much likelier than the mass code's average are marked. */
export const GAS_GIANTS_LIKELIER = 1.25;

const statsOf = (r: PlanetStatsRow): PlanetStats => ({
  n: r[0],
  bodies: r[1],
  gasGiants: r[2],
  gasGiantShare: r[3],
  landable: r[4],
  ringed: r[5],
  valuableShare: r[6],
});

/** A system's dice: its age path and its richness tenth. */
export function planetDice(code: string, address: bigint): { path: "A" | "B"; richness: number } {
  const at = code === "a" ? 1 : 0;
  const v = systemRolls(address, 14);
  const b = v[1 + at]! % 100 > 50;
  const phase = (b ? 8 : 7) + at;
  return { path: b ? "B" : "A", richness: Math.floor((v[phase - 4]! % 50) / 5) };
}

/** What a system of mass code `code` at `address` likely holds; null for a mass code not measured. */
export function planetOddsOf(code: string, address: bigint): PlanetOdds | null {
  const t = PLANET_ODDS[code];
  if (!t) return null;
  const { path, richness } = planetDice(code, address);
  const row = t.cells[path === "A" ? 0 : 1]?.[richness];
  if (!row) return null;
  return { ...statsOf(row), path, richness, average: statsOf(t.all) };
}

const pct = (x: number) => `${x < 0.1 ? (x * 100).toFixed(1) : Math.round(x * 100)} %`;
const one = (x: number) => (x >= 10 ? String(Math.round(x)) : x.toFixed(1));

/** The cell ("≈ 10", "GG 38 %"), the CSV text and the hover text of a system's planet odds. */
export function planetOddsWords(o: PlanetOdds): { bodies: string; gasGiants: string; csv: string; title: string; likelier: boolean } {
  const likelier = o.average.gasGiantShare > 0 && o.gasGiantShare >= o.average.gasGiantShare * GAS_GIANTS_LIKELIER;
  const rich = o.richness >= 7 ? "a rich draw" : o.richness <= 2 ? "a poor draw" : "a middling draw";
  return {
    bodies: `≈ ${Math.round(o.bodies)}`,
    gasGiants: `GG ${pct(o.gasGiantShare)}`,
    csv: `≈ ${Math.round(o.bodies)} (gas giant ${pct(o.gasGiantShare)})`,
    likelier,
    title: [
      `Nobody has scanned it. By its address (age path ${o.path}, ${rich}: ${o.richness + 1} of 10), systems with the same dice hold`,
      `${one(o.bodies)} bodies on average (${one(o.average.bodies)} for this mass code),`,
      `a gas giant in ${pct(o.gasGiantShare)} of them (${pct(o.average.gasGiantShare)}),`,
      `${one(o.landable)} landable bodies (${one(o.average.landable)}),`,
      `an Earth-like, water or ammonia world in ${pct(o.valuableShare)} (${pct(o.average.valuableShare)}).`,
      `Measured on ${o.n.toLocaleString("en-US")} fully scanned systems like it of the EDDN year; one system can differ a lot from these.`,
      o.boxel
        ? `Sharpened by ${o.boxel.systems} system${o.boxel.systems === 1 ? "" : "s"} of this boxel whose bodies are known: boxels hold alike (${o.boxel.bodies >= 0 ? "+" : ""}${one(o.boxel.bodies)} bodies, gas giants ${o.boxel.gasGiantShare >= 0 ? "+" : "−"}${Math.round(Math.abs(o.boxel.gasGiantShare) * 100)} points).`
        : "",
    ]
      .filter(Boolean)
      .join(" "),
  };
}
