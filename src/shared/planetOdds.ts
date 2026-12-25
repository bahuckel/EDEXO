/**
 * What a system nobody has scanned likely holds, by its dice (owner 2026-12-01: "build the odds hints";
 * plan-01122026-procgen-checks §4).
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
import { metalLine, withMetalMix, type BoxelMetal, type MetalLevel } from "./metallicity.js";
import { ageClassLine, type SystemAgeClass } from "./systemAgeClass.js";
import { holdsBasis, type SystemHolds } from "./systemHolds.js";
import { PLANET_ODDS, type PlanetStatsRow } from "./planetOddsTable.js";
import { PLANET_MIX } from "./planetMixTable.js";
import { agePathOfRolls, systemRolls } from "./stellarPlacement.js";
import { STAR_CLASSES, starClassIndex } from "./galaxyTraits.js";

/**
 * Planets or none (owner 2026-12-02: "build the bodies cell"; research-edastro-01122026, "the number of bodies"):
 * about a third of systems have no planets at all and the rest ~15 bodies, so one average ("≈ 10") is wrong for most.
 * The share with planets and the bodies with them, by the main star where it is known or predicted (an h system with a
 * Wolf-Rayet or O star has planets 9 % of the time, with a black hole 62 %; a T Tauri star 11-41 %).
 */
export interface PlanetMix {
  planetShare: number;
  withPlanets: number;
  without: number;
  /** What it stands on: the main star seen, the predicted one, or the mass code alone. */
  from: "star" | "predicted" | "code";
}

/** A main star's group in shared/planetMixTable.ts: its class letter, or neutron / whiteDwarf / … / giant. */
export function mixGroupOf(star: string): string | null {
  // "K5 V" (a scan's class with its subclass): the letter.
  const key = STAR_CLASSES[starClassIndex(star)]?.key ?? /^([OBAFGKMLTY])\d/.exec(star.trim())?.[1];
  if (!key) return null;
  if (/giant/i.test(star)) return "giant";
  const named: Record<string, string> = { N: "neutron", D: "whiteDwarf", H: "blackHole", TTS: "tTauri", AeBe: "herbig", W: "wolfRayet", SG: "giant", C: "giant" };
  return named[key] ?? key;
}

/** A predicted star's words (its odds keys, its stage) in the table's groups; "small" and the rest: the code's row. */
const STAGE_GROUP: Record<string, string> = {
  neutron: "neutron",
  whiteDwarf: "whiteDwarf",
  tTauri: "tTauri",
  herbig: "herbig",
  wolfRayet: "wolfRayet",
  blackHole: "blackHole",
  giant: "giant",
};

/**
 * The mixture for a system of mass code `code`: from a main star seen (`star`), else from a prediction's weights
 * (group → share; what they leave is the code's row), else the code's row. Null for a code not measured.
 */
export function planetMixOf(code: string, star: string | null, predicted?: readonly { group: string | null; share: number }[]): PlanetMix | null {
  const t = PLANET_MIX[code];
  const all = t?.all;
  if (!t || !all) return null;
  const seen = star ? mixGroupOf(star) : null;
  const parts: { row: readonly [number, number, number, number]; w: number }[] = [];
  let from: PlanetMix["from"] = "code";
  if (seen && t[seen]) {
    parts.push({ row: t[seen]!, w: 1 });
    from = "star";
  } else if (predicted?.length) {
    let left = 1;
    for (const p of predicted) {
      const row = p.group ? t[p.group] : undefined;
      if (!row || !(p.share > 0)) continue;
      parts.push({ row, w: p.share });
      left -= p.share;
    }
    if (parts.length) from = "predicted";
    if (left > 0) parts.push({ row: all, w: left });
  } else parts.push({ row: all, w: 1 });
  const total = parts.reduce((a, p) => a + p.w, 0);
  const planetShare = parts.reduce((a, p) => a + p.w * p.row[1], 0) / total;
  // Bodies with planets, weighted by how often each part has planets.
  const withW = parts.reduce((a, p) => a + p.w * p.row[1], 0);
  const withPlanets = withW > 0 ? parts.reduce((a, p) => a + p.w * p.row[1] * p.row[2], 0) / withW : all[2];
  const withoutW = parts.reduce((a, p) => a + p.w * (1 - p.row[1]), 0);
  const without = withoutW > 0 ? parts.reduce((a, p) => a + p.w * (1 - p.row[1]) * p.row[3], 0) / withoutW : all[3];
  return {
    planetShare: Math.round(planetShare * 1000) / 1000,
    withPlanets: Math.round(withPlanets * 10) / 10,
    without: Math.round(without * 10) / 10,
    from,
  };
}

/** A predicted star (shared/boxel.ts PredictedStarDTO) as weights for {@link planetMixOf}. */
export function predictedMixWeights(p: {
  cls: string;
  right: number;
  alive?: number;
  stage?: string;
  odds?: readonly { key: string; share: number }[];
  noScoop?: true;
}): { group: string | null; share: number }[] {
  if (p.noScoop) return [];
  if (p.odds?.length) return p.odds.map((o) => ({ group: o.key === "small" ? null : mixGroupOf(o.key), share: o.share }));
  if (p.stage === "collapsed")
    return [
      { group: "neutron", share: p.right / 2 },
      { group: "blackHole", share: p.right / 2 },
    ];
  if (p.stage) return [{ group: STAGE_GROUP[p.stage] ?? null, share: p.right }];
  return [{ group: mixGroupOf(p.cls), share: p.right * (p.alive ?? 1) }];
}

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
  /** Planets or none (owner 2026-12-02), by the main star where known: what the cell shows. */
  mix?: PlanetMix;
  /** Moved by how young the system is (shared/systemAgeClass.ts planetOddsByAge). */
  age?: SystemAgeClass;
  /** Moved by the boxel's metallicity (shared/metallicity.ts withMetal). */
  metal?: BoxelMetal & { level: MetalLevel };
}

/**
 * A boxel's systems are alike in what they hold beyond their dice (plan-01122026-queue item 6): the boxel
 * explains a quarter of the gas giants' spread in d (the sector 7 %). Its other systems' mean departure from their own
 * odds, shrunk by n / (n + 8), sharpens an unscanned system's: on the EDDN year's fully scanned systems, judged on half
 * the boxels with k fitted on the other, the body count's error falls 3-8 % and "a gas giant" 5-10 % (Brier d 0.224 →
 * 0.202, c 0.229 → 0.214). Most of that is the boxel's metallicity: where that is known already (`metal`), n / (n + 8)
 * trusts a few systems too much (c: the body count's error 7.98 against 7.95 with the boxel left out) and n / (n + 32)
 * is best in b to e, for the gas giants as well.
 */
export const SHARPEN_K = 8;
export const SHARPEN_K_METAL = 32;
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
  const w = n / (n + (o.metal ? SHARPEN_K_METAL : SHARPEN_K));
  const dBodies = (w * known.reduce((t, k) => t + (k.bodies - k.odds.bodies), 0)) / n;
  const dShare = gasGiants ? (w * known.reduce((t, k) => t + ((k.hasGasGiant ? 1 : 0) - k.odds.gasGiantShare), 0)) / n : 0;
  const bodies = Math.max(1, o.bodies + dBodies);
  const gasGiantShare = Math.min(0.99, Math.max(0.01, o.gasGiantShare + dShare));
  // The mixture keeps its share with planets; the systems with planets carry the boxel's departure.
  const mix = o.mix ? { ...o.mix, withPlanets: Math.round(Math.max(o.mix.without + 1, o.mix.withPlanets + dBodies / Math.max(0.1, o.mix.planetShare)) * 10) / 10 } : undefined;
  return {
    ...o,
    ...(mix ? { mix } : {}),
    bodies: Math.round(bodies * 10) / 10,
    gasGiantShare: Math.round(gasGiantShare * 1000) / 1000,
    boxel: { systems: n, bodies: Math.round(dBodies * 10) / 10, gasGiantShare: Math.round(dShare * 1000) / 1000 },
  };
}

/**
 * `o` with the chances of a gas giant and of a valuable world by the star, the metallicity and the dice
 * (server/systemHolds.ts) in place of the dice's own; as it was with none.
 */
export function withHolds(o: PlanetOdds, h: SystemHolds | null | undefined): PlanetOdds {
  if (!h) return o;
  return {
    ...o,
    gasGiantShare: h.gg,
    valuableShare: h.valuable,
    average: { ...o.average, gasGiantShare: h.average.gg, valuableShare: h.average.valuable },
  };
}

/** The body count a system's odds expect: from the mixture (planets or none) where it has one, else the average. */
export function expectedBodies(o: Pick<PlanetOdds, "bodies" | "mix">): number {
  const m = o.mix;
  return m ? m.planetShare * m.withPlanets + (1 - m.planetShare) * m.without : o.bodies;
}

/** A boxel system whose bodies are known, for {@link checkBoxelBodies}. */
export interface BodyCheckSystem extends KnownBodies {
  /** Its odds by its dice alone. */
  odds: PlanetOdds;
  n: number;
  /** Its main star's class as the route or the jump named it (planets or none goes by it); null: not known. */
  star: string | null;
  /** His own scan, whole: judged. False: known from elsewhere (a Spansh look-up), only sharpens the others. */
  judged: boolean;
}

/** One judged system: what its dice alone expected, what the Boxels table shows, and the honk's count. */
export interface BodyCheckOne {
  n: number;
  dice: number;
  shown: number;
  real: number;
  /** How many of the boxel's other systems sharpened `shown`. */
  boxel: number;
}

/**
 * The body count predictions against what he found (owner 2026-12-04, plan-1.4.5 §1), like the star check:
 * each judged system's odds from its dice alone, and as the Boxels table shows them for a system nobody has scanned
 * (planets or none by its main star, sharpened by the boxel's other known systems, never by itself), against its honk.
 * `gasGiants` false: the boxel sharpens the body count only (a helium-rich boxel, as the table does). `metal`: the
 * boxel's metallicity, as the table moves its odds (shared/metallicity.ts).
 */
export function checkBoxelBodies(code: string, systems: readonly BodyCheckSystem[], gasGiants = true, metal?: BoxelMetal | null): BodyCheckOne[] {
  const out: BodyCheckOne[] = [];
  for (const s of systems) {
    if (!s.judged) continue;
    // The table's mixture, moved by the boxel's metallicity where known (the odds come in moved already).
    const plain = planetMixOf(code, s.star);
    const mix = plain && metal ? withMetalMix(plain, code, metal) : plain;
    const own: PlanetOdds = { ...s.odds, ...(mix ? { mix } : {}) };
    const others = systems.filter((o) => o !== s);
    const shown = sharpenByBoxel(own, others, gasGiants);
    const r1 = (x: number) => Math.round(x * 10) / 10;
    out.push({ n: s.n, dice: r1(s.odds.bodies), shown: r1(expectedBodies(shown)), real: s.bodies, boxel: others.length });
  }
  return out;
}

/** The mean miss and bias of judged systems, by the dice and as shown (the Boxels line, one boxel). */
export function bodyCheckSummary(
  boxelId: string,
  judged: readonly BodyCheckOne[],
): { boxelId: string; checked: number; dice: { miss: number; bias: number }; shown: { miss: number; bias: number } } {
  const n = judged.length;
  const of = (pick: (j: BodyCheckOne) => number) => {
    const d = judged.map((j) => pick(j) - j.real);
    const r1 = (x: number) => Math.round(x * 10) / 10;
    return n ? { miss: r1(d.reduce((t, x) => t + Math.abs(x), 0) / n), bias: r1(d.reduce((t, x) => t + x, 0) / n) } : { miss: 0, bias: 0 };
  };
  return { boxelId, checked: n, dice: of((j) => j.dice), shown: of((j) => j.shown) };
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
  const b = agePathOfRolls(v, at) !== "a";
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

/**
 * The cell ("≈ 10", "GG 38 %"), the CSV text and the hover text of a system's planet odds. `holds`: what its gas giant
 * and valuable world chances go by, when they are not the dice's own ({@link withHolds}).
 */
export function planetOddsWords(o: PlanetOdds, holds?: SystemHolds | null): { bodies: string; gasGiants: string; csv: string; title: string; likelier: boolean } {
  const likelier = o.average.gasGiantShare > 0 && o.gasGiantShare >= o.average.gasGiantShare * GAS_GIANTS_LIKELIER;
  const rich = o.richness >= 7 ? "a rich draw" : o.richness <= 2 ? "a poor draw" : "a middling draw";
  const m = o.mix;
  const mixLine = m
    ? `${m.from === "star" ? "With its main star, " : m.from === "predicted" ? "With the main star predicted for it, " : ""}${pct(m.planetShare)} of such systems have planets, about ${one(m.withPlanets)} bodies when they do; the rest hold only their stars (about ${one(m.without)}). A system has planets or not, so these two say more than one average.`
    : "";
  return {
    bodies: m ? `planets ${pct(m.planetShare)} · ≈ ${Math.round(m.withPlanets)}` : `≈ ${Math.round(o.bodies)}`,
    gasGiants: `GG ${pct(o.gasGiantShare)}`,
    csv: m
      ? `planets ${pct(m.planetShare)} · ≈ ${Math.round(m.withPlanets)} bodies with them (gas giant ${pct(o.gasGiantShare)})`
      : `≈ ${Math.round(o.bodies)} (gas giant ${pct(o.gasGiantShare)})`,
    likelier,
    title: [
      mixLine,
      o.age ? ageClassLine(o.age) : "",
      `Nobody has scanned it. By its address (age path ${o.path}, ${rich}: ${o.richness + 1} of 10), systems with the same dice hold`,
      `${one(o.bodies)} bodies on average by the discovery scan's count (${one(o.average.bodies)} for this mass code),`,
      ...(holds
        ? [
            `${one(o.landable)} landable (${one(o.average.landable)}).`,
            `By ${holdsBasis(holds)}, ${pct(o.gasGiantShare)} hold a gas giant (${pct(o.average.gasGiantShare)}) and ${pct(o.valuableShare)}`,
            `an Earth-like, water or ammonia world (${pct(o.average.valuableShare)}).`,
          ]
        : [
            `a gas giant in ${pct(o.gasGiantShare)} of them (${pct(o.average.gasGiantShare)}),`,
            `${one(o.landable)} landable bodies (${one(o.average.landable)}),`,
            `an Earth-like, water or ammonia world in ${pct(o.valuableShare)} (${pct(o.average.valuableShare)}).`,
          ]),
      `Measured on ${o.n.toLocaleString("en-US")} fully scanned systems like it of the EDDN year; one system can differ a lot from these.`,
      o.metal ? metalLine(o.metal) : "",
      o.boxel
        ? `Sharpened by ${o.boxel.systems} system${o.boxel.systems === 1 ? "" : "s"} of this boxel whose bodies are known: boxels hold alike (${o.boxel.bodies >= 0 ? "+" : ""}${one(o.boxel.bodies)} bodies, gas giants ${o.boxel.gasGiantShare >= 0 ? "+" : "−"}${Math.round(Math.abs(o.boxel.gasGiantShare) * 100)} points).`
        : "",
    ]
      .filter(Boolean)
      .join(" "),
  };
}
