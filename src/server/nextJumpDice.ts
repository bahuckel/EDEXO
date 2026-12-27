/**
 * The next jump's four facts for the HUD (plan-1.4.6 §89; shared/nextJumpDice.ts): age, bodies, metallicity and birth
 * mass, as the Boxels table's dice columns have them (client/boxel/boxelColumns.tsx), real values first (owner
 * 2026-12-10: "Real first. Dice backup"):
 * - age: his scan of the arrival star, else the system's age path from its dice (window / young / old);
 * - bodies: the FSS's count (his honk, kept after a sale), else what systems with its dice hold, how many have none and
 *   what the rest hold (shared/planetOdds.ts), by its star, metallicity and age (mass codes d and e) and by the systems
 *   of its boxel he has honked;
 * - metallicity: the boxel's, as the System card's chip reads it (server/systemMetal.ts: his scans, else the files);
 * - birth mass: the arrival star's, from the dice only (a scan gives the star's mass now, not at birth);
 * - biology, and an Earth-like, water or ammonia world: how often a system like it holds one (server/systemHolds.ts), by
 *   its main star (his scan, others' data, else the class the game named for the jump), the boxel's metallicity, its
 *   dice and, once honked, its counts. While he scans, the chance is that of the bodies left; gone once one is found or
 *   every body is scanned: the system says it itself then (server/holdsLeft.ts).
 * Between his own and the dice: other commanders' data (§91: "Real first. Dice backup (with EDEXO-API support for
 * this)"): EDEXO-API's system facts (main star age, honk body count; the route asks them, server/edexoApiReads.ts,
 * nothing while it is not answering), else Spansh's copy of a system he looked up (kept 30 days) (`othersFacts`).
 * Asked by the HUD once per next system, only while the option is on: nothing here runs per snapshot.
 */
import type { GameStateStore } from "./gameState.js";
import { boxelIndexOf, parseBoxel, type PredictedStarDTO } from "../shared/boxel.js";
import { inInnerGap } from "../shared/heavyStarGap.js";
import { boxelFrame } from "../shared/stellarPlacement.js";
import { boxelFrameFor, PREDICT_MAX_NUMBER } from "./boxelPositions.js";
import { boxelStarSet } from "./boxelStars.js";
import { ageClassLine, ageClassOfScan, holdsByAge } from "../shared/systemAgeClass.js";
import type { MassCode } from "../shared/boxelAdvice.js";
import type { ArrivalStarScan } from "../shared/stellarScoop.js";
import { systemDiceOf, AGE_PATH_TEXT } from "../shared/systemDice.js";
import {
  bodiesOrNone,
  knownBodiesOf,
  planetOddsKnowing,
  planetOddsOf,
  planetOddsWords,
  predictedMixWeights,
  sharpenByBoxel,
  withHolds,
  type KnownBodies,
} from "../shared/planetOdds.js";
import { METAL_LEVEL_SHORT, type BoxelMetal, type MetalLevel } from "../shared/metallicity.js";
import { biologyTitle, holdsBand, holdsOdds, TECTONICAS_NAMED, worldsTitle, type HoldKey, type SystemHolds } from "../shared/systemHolds.js";
import { notableKindFor } from "../shared/notices.js";
import { bodyKey } from "../shared/bodyKey.js";
import { systemHoldsOf } from "./systemHolds.js";
import { holdsLeft, type ScannedBody } from "./holdsLeft.js";
import { systemMetalAnswer } from "./systemMetal.js";
import { explorationRecordCountsTowardDScanFound, systemBodyTally } from "./snapshotSystemInfo.js";
import { arrivalStarScan } from "./systemScanFacts.js";
import { confirmedOn } from "./discoveries.js";
import { isTerraformableState } from "../shared/terraformState.js";
import { explorationRecordIsStellar } from "./explorationStellar.js";
import type { NextJumpDiceCell, NextJumpDiceDTO } from "../shared/nextJumpDice.js";
import { knownPlanetaryNebula } from "./planetaryNebulae.js";
import { pnChanceFromAge, pnChanceFromDice, remnantKind } from "../shared/planetaryNebula.js";
import { AGE_PERCENTILES_MY, BIRTH_MASS_PERCENTILES_MSUN, percentileOf, rankBand, type RankBand } from "../shared/galacticRanks.js";
import type { EdexoApiSystemFacts } from "./edexoApiReads.js";

/** The system's exact address from its procedural name and its boxel's frame (as the Boxels table builds it). */
function diceAddress(name: string, address: number): { code: string; address: bigint } | null {
  const b = parseBoxel(name);
  if (!b || b.index == null) return null;
  const own = Number.isSafeInteger(address) && address > 0 ? boxelFrame(address) : null;
  const frame = own?.code === b.massCode ? own : boxelFrameFor(b.prefix);
  if (!frame) return null;
  return { code: frame.code, address: frame.base | (BigInt(b.index) << frame.shift) };
}

const fmtMass = (m: number) => (m >= 10 ? m.toFixed(1) : m.toFixed(2));

/**
 * His scan of the arrival star: its type and age, whatever its temperature (a black hole reads 0 K, which
 * arrivalStarScan turns away).
 */
function arrivalKindAge(store: GameStateStore, address: number): { starType: string; age?: number } | null {
  const stars = [...store.liveScansInSystem(address), ...store.soldScansInSystem(address)].filter(
    (r) => !r.isSynthetic && explorationRecordIsStellar(r) && !!r.starType?.trim(),
  );
  const main = stars.find((r) => r.bodyId === 0) ?? stars.find((r) => !((r.distanceFromArrivalLs ?? 0) > 0));
  return main ? { starType: main.starType!.trim(), ...(main.ageMy != null && main.ageMy >= 0 ? { age: main.ageMy } : {}) } : null;
}

/**
 * A planetary nebula (owner 2026-12-11, research-pn-11122026): on EDAstro's list, else the chance its arrival
 * star's kind and age give (his scan first, then other commanders'), else, with no age known, the chance its dice give
 * (mark C: an old system born heavy enough), unless a scan shows a living arrival star; else none.
 */
function nebulaCell(
  root: string,
  name: string,
  code: string | null,
  scan: { starType: string; age?: number } | null,
  others: { age: number | null; mainStar: string | null; where: string } | null,
  dice: { path: string; birthMass: number } | null,
): NextJumpDiceCell | null {
  const known = knownPlanetaryNebula(root, name);
  if (known) {
    return {
      text: known.label ?? "Known",
      title: `A planetary nebula${known.label ? ` (${known.label})` : ""}, on EDAstro's list of planetary nebulae`,
      from: "list",
      band: "highest",
    };
  }
  const read = scan?.age != null ? { type: scan.starType, age: scan.age, from: "scan" as const, where: "your scan of its arrival star" } : null;
  const theirs = !read && others?.age != null ? { type: others.mainStar, age: others.age, from: "others" as const, where: others.where } : null;
  const src = read ?? theirs;
  if (!src) {
    // No age known. A star seen and not a remnant (his scan, or the main star in others' data): no nebula forms there.
    const seen = scan?.starType || others?.mainStar;
    if (seen && !remnantKind(seen)) return null;
    const c = dice ? pnChanceFromDice(code, dice.path, dice.birthMass) : null;
    if (c == null) return null;
    return {
      text: `≈ ${c < 10 ? c.toFixed(1) : Math.round(c)} %`,
      title:
        `A planetary nebula possible, from the system's dice: an old system whose arrival star was born with ` +
        `${fmtMass(dice!.birthMass)} solar masses, heavy enough to be dead by now. Of such systems somebody visited, ${c} % ` +
        `have one (no scan of its arrival star yet)`,
      from: "dice",
    };
  }
  const chance = pnChanceFromAge(code, src.type, src.age);
  if (chance == null) return null;
  const kind = /^(N|neutron)/i.test(src.type ?? "") ? "neutron star" : "black hole";
  return {
    text: `≈ ${chance < 10 ? chance.toFixed(1) : Math.round(chance)} %`,
    title:
      `A planetary nebula possible: a ${kind} ${Math.round(src.age)} My old (from ${src.where}). Of such systems somebody ` +
      `visited, ${chance} % have one (planetary nebulae form only around young dead stars: none past 400 My)`,
    from: src.from,
    ...(chance >= 30 ? { band: "high" as const } : {}),
  };
}

/** The metallicity levels on the galactic bands (the System card's metal chip: poor / low grey-blue, high bright, rich gold). */
const METAL_BAND: Record<MetalLevel, RankBand> = { poor: "lowest", low: "low", average: "mid", high: "high", rich: "highest" };

/**
 * Where an age / a birth mass sits in the galaxy (owner 2026-12-11: coloured "based on how low and high they are in the
 * galactic range"): its band for the chip's colour, and a line for its hover text.
 */
function ageRank(my: number): { band: ReturnType<typeof rankBand>; title: string } {
  const p = percentileOf(my, AGE_PERCENTILES_MY);
  return { band: rankBand(p), title: `
${rankWords(p, "older", "younger")} than ${rankShare(p)} of arrival stars in the galaxy` };
}
function massRank(m: number): { band: ReturnType<typeof rankBand>; title: string } {
  const p = percentileOf(m, BIRTH_MASS_PERCENTILES_MSUN);
  return { band: rankBand(p), title: `
${rankWords(p, "heavier", "lighter")} at birth than ${rankShare(p)} of arrival stars in the galaxy` };
}
/** The larger side: "older than 82 %" rather than "younger than 18 %". */
const rankWords = (p: number, up: string, down: string) => (p >= 50 ? up.charAt(0).toUpperCase() + up.slice(1) : down.charAt(0).toUpperCase() + down.slice(1));
const rankShare = (p: number) => `${Math.round(p >= 50 ? p : 100 - p)} %`;

/**
 * What other commanders' scans say of a system: the arrival star's age and the honk's body count. EDEXO-API's answer
 * (plan-1.4.6 §90: its system endpoint carries the main star's age and the body count) for what it has, the rest from
 * Spansh's copy of a system he looked up (store.remoteSystems, kept 30 days).
 */
function othersFacts(
  store: GameStateStore | null,
  address: number | null,
  api?: EdexoApiSystemFacts | null,
): { age: number | null; bodies: number | null; where: string; whereBodies: string; mainStar: string | null } | null {
  const sys = store && address != null ? store.remoteSystems.get(address) : undefined;
  const spansh = sys ? spanshFacts(sys) : null;
  const apiWhere = "EDEXO-API (other commanders' scans)";
  const age = api?.age ?? spansh?.age ?? null;
  const bodies = api?.bodies ?? spansh?.bodies ?? null;
  if (age == null && bodies == null) return null;
  return {
    age,
    bodies,
    // The main star's type from the same source as the age (the planetary nebula chance reads the two together).
    mainStar: api?.age != null ? (api.mainStar ?? null) : (spansh?.mainStar ?? null),
    where: api?.age != null ? apiWhere : (spansh?.where ?? apiWhere),
    whereBodies: api?.bodies != null ? apiWhere : (spansh?.where ?? apiWhere),
  };
}

function spanshFacts(
  sys: NonNullable<ReturnType<GameStateStore["remoteSystems"]["get"]>>,
): { age: number | null; bodies: number | null; where: string; mainStar: string | null } | null {
  const stars = sys.records.filter((r) => !r.isSynthetic && explorationRecordIsStellar(r) && !!r.starType?.trim());
  const main = stars.find((r) => r.bodyId === 0) ?? stars.find((r) => !((r.distanceFromArrivalLs ?? 0) > 0));
  const age = main?.ageMy != null && main.ageMy >= 0 ? main.ageMy : null;
  const bodies = typeof sys.bodyCount === "number" && sys.bodyCount > 0 ? sys.bodyCount : null;
  return age == null && bodies == null
    ? null
    : { age, bodies, where: `Spansh (other commanders' scans, fetched ${sys.fetchedAt.slice(0, 10)})`, mainStar: main?.starType?.trim() || null };
}

/** The main star's class the game named for a system not scanned: the jump under way, the target, the route. */
function namedStarClass(store: GameStateStore, address: number): string | null {
  const jump = store.lastJumpTarget?.systemAddress === address ? store.lastJumpTarget.starClass : null;
  const hop = store.liveNavRoute?.find((w) => w.systemAddress === address)?.starClass;
  return (jump || store.targetedSystems.get(address)?.starClass || hop || "").trim() || null;
}

/** What his scans of the system have shown so far: the bodies, and the kinds found. */
function scannedSoFar(store: GameStateStore, address: number): { bodies: ScannedBody[]; found: HoldKey[] } {
  const bodies = new Map<number, ScannedBody>();
  const found = new Set<HoldKey>();
  for (const r of [...store.liveScansInSystem(address), ...store.soldScansInSystem(address)]) {
    if (r.edsmHydrated || r.isSynthetic || !explorationRecordCountsTowardDScanFound(r)) continue;
    const star = explorationRecordIsStellar(r);
    if (star) {
      bodies.set(r.bodyId, { id: r.bodyId, star });
      continue;
    }
    const kind = notableKindFor(r.planetClass);
    if (kind === "earthlike" || kind === "water" || kind === "ammonia") {
      found.add("valuable");
      found.add(kind === "earthlike" ? "elw" : kind === "water" ? "ww" : "aw");
    }
    const terra = isTerraformableState(r.terraformState);
    if (terra) found.add("terra");
    const atmosphere = r.atmosphereType?.trim();
    const landAtm = !!r.landable && !!atmosphere && atmosphere !== "None";
    if (landAtm) found.add("landAtm");
    const body = store.bodies.get(bodyKey(address, r.bodyId));
    const species = confirmedOn(body);
    const bio = species.length > 0 || (body?.biologicalSignals ?? 0) > 0;
    if (bio) found.add("bio");
    if (species.some((s) => /tectonicas/i.test(s))) found.add("tectonicas");
    bodies.set(r.bodyId, { id: r.bodyId, star, planetClass: r.planetClass, temp: r.surfaceTemperature, ls: r.distanceFromArrivalLs, landable: !!r.landable, landAtm, terra, bio });
  }
  return { bodies: [...bodies.values()], found: [...found] };
}

/** What he knows of a system's boxel: his arrival star scans, the main stars known, and the bodies he honked. */
interface BoxelSeen {
  prefix: string;
  /** This system's number, and the highest known. */
  index: number;
  upTo: number;
  scans: Map<number, ArrivalStarScan>;
  stars: Map<number, string>;
  honked: { n: number; address: number; bodies: number }[];
}
function boxelSeen(store: GameStateStore | null, name: string): BoxelSeen | null {
  const b = parseBoxel(name);
  if (!b || b.index == null || b.index > PREDICT_MAX_NUMBER) return null;
  const seen: BoxelSeen = { prefix: b.prefix, index: b.index, upTo: b.index, scans: new Map(), stars: new Map(), honked: [] };
  for (const [addr, system] of store?.visitedSystems ?? []) {
    const n = boxelIndexOf(system, b.prefix);
    if (n == null || n > PREDICT_MAX_NUMBER) continue;
    const bodies = store!.systemBodyCount(addr);
    if (bodies && n !== b.index) seen.honked.push({ n, address: addr, bodies });
    const scan = arrivalStarScan(store!, addr);
    if (scan) seen.scans.set(n, scan);
    const cls = scan?.starType ?? store!.systemStarClass.get(addr);
    if (cls) seen.stars.set(n, cls);
    if (cls || bodies) seen.upTo = Math.max(seen.upTo, n);
  }
  return seen;
}

/**
 * The boxel's main stars as its dice foretell them, with how young each system is, as the Boxels table has them: from
 * his scans there and the stars known, `star` (this system's own) among them. Null where they cannot be told.
 */
function foretoldStars(
  seen: BoxelSeen,
  star: string | null,
  here: { name: string; pos: readonly [number, number, number] } | null,
): ReadonlyMap<number, PredictedStarDTO> | null {
  const known = star ? new Map(seen.stars).set(seen.index, star) : seen.stars;
  return boxelStarSet(seen.prefix, seen.upTo, here, seen.scans, known)?.stars ?? null;
}

/** The systems of its boxel he honked, each against what was to be expected of it: boxels hold alike. */
function honkedAround(seen: BoxelSeen | null, code: string, metal: BoxelMetal | null, stars: ReadonlyMap<number, PredictedStarDTO> | null): KnownBodies[] {
  const out: KnownBodies[] = [];
  for (const { n, address, bodies } of seen?.honked ?? []) {
    const odds = planetOddsOf(code, BigInt(address));
    const foretold = stars?.get(n);
    const at = { star: seen!.stars.get(n) ?? null, predicted: foretold && predictedMixWeights(foretold), metal, age: foretold?.ageClass };
    if (odds) out.push(knownBodiesOf(code, { odds, bodies, hasGasGiant: null }, at));
  }
  return out;
}

/** One of the chances as a cell; none for a kind he has found there already. */
function holdsCell(h: SystemHolds, k: HoldKey, title: string): NextJumpDiceCell | null {
  if (h.found?.includes(k)) return null;
  const band = holdsBand(h, k);
  const age = h.age ? ageClassLine(h.age) : "";
  return { text: holdsOdds(h[k]), title: age ? `${title}\n${age}` : title, from: "dice", ...(band ? { band } : {}) };
}

export function nextJumpDice(
  store: GameStateStore | null,
  root: string,
  name: string,
  address: number,
  here: { name: string; pos: readonly [number, number, number] } | null,
  /** EDEXO-API's facts of the system (the route asks them); undefined / null: none. */
  edexoApi?: EdexoApiSystemFacts | null,
): NextJumpDiceDTO {
  const at = diceAddress(name, address);
  const dice = at ? systemDiceOf(at.code, at.address) : null;
  const odds = at ? planetOddsOf(at.code, at.address) : null;
  const addr = Number.isSafeInteger(address) && address > 0 ? address : null;

  let age: NextJumpDiceCell | null = null;
  const scan = store && addr != null ? arrivalStarScan(store, addr) : null;
  const others = othersFacts(store, addr, edexoApi);
  if (scan?.age != null && scan.age >= 0) {
    age = { text: `${Math.round(scan.age).toLocaleString("en-US")} My`, title: `The system's age, from your scan of its arrival star${ageRank(scan.age).title}`, from: "scan", band: ageRank(scan.age).band };
  } else if (others?.age != null) {
    age = { text: `${Math.round(others.age).toLocaleString("en-US")} My`, title: `The arrival star's age, from ${others.where}${ageRank(others.age).title}`, from: "others", band: ageRank(others.age).band };
  } else if (dice) {
    const t = AGE_PATH_TEXT[dice.path];
    age = { text: t.short, title: `${t.title} (the system's dice; no scan of it yet)`, from: "dice" };
  }

  const m = systemMetalAnswer(store, root, name, address, here);
  const star = (store && addr != null ? arrivalKindAge(store, addr)?.starType : null) ?? others?.mainStar ?? (store && addr != null ? namedStarClass(store, addr) : null);

  let bodies: NextJumpDiceCell | null = null;
  const tally = store && addr != null ? systemBodyTally(store, addr) : null;
  const total = tally?.total ?? null;
  const honk = store && addr != null ? store.fssDiscoveryScanBySystem.get(addr) : null;
  const counted = total ?? others?.bodies ?? null;
  // Not honked: how young it is moves what it holds (d and e), and its foretold star says its kind where none is known.
  const realAge = scan?.age != null && scan.age >= 0 ? scan.age : (others?.age ?? null);
  const aged = at && (at.code === "d" || at.code === "e");
  const seen = at && counted == null ? boxelSeen(store, name) : null;
  const stars = seen && (!star || (aged && (realAge == null || seen.honked.length))) ? foretoldStars(seen, star, here) : null;
  const foretold = stars?.get(seen!.index);
  const ageClass = aged ? (realAge != null ? ageClassOfScan(realAge) : (foretold?.ageClass ?? null)) : null;
  const likely = !star && foretold ? predictedMixWeights(foretold) : undefined;
  const plain = at && !(total != null && tally!.scanned >= total)
    ? systemHoldsOf(at.code, at.address, { star, predicted: likely, metal: m.metal?.metal ?? null, bodies: counted, nonBodies: honk && honk.bodyCount === total ? honk.nonBodies : null })
    : null;
  const whole = plain ? holdsByAge(plain, at!.code as MassCode, ageClass) : null;
  // Honked and scanned in part: the chance of the bodies left.
  const so = whole && total != null ? scannedSoFar(store!, addr!) : null;
  const holds = whole && so ? holdsLeft(whole, so.bodies, so.found) : whole;
  if (total != null && total > 0) {
    bodies = { text: `${total}`, title: "Bodies in the system, from your discovery scan (FSS)", from: "honk" };
  } else if (others?.bodies != null) {
    bodies = { text: `${others.bodies}`, title: `Bodies in the system as a honk counted them, from ${others.whereBodies}`, from: "others" };
  } else if (odds) {
    // By its main star, the boxel's metallicity, its age and the boxel's systems he honked, as the Boxels table has them.
    const metal = m.metal?.metal ?? null;
    const own = withHolds(planetOddsKnowing(odds, at!.code, { star, predicted: likely, metal, age: ageClass }), holds);
    const moved = sharpenByBoxel(own, honkedAround(seen, at!.code, metal, stars), false, at!.code);
    const w = planetOddsWords(moved, holds);
    bodies = { text: bodiesOrNone(moved), title: `${w.title}\n(the system's dice; not honked yet)`, from: "dice" };
  }

  let metal: NextJumpDiceCell | null = null;
  if (m.metal) {
    const v = m.metal.metal;
    const what = m.metal.kind === "helium" ? `gas giant helium ${v.factor.toFixed(2)} %` : `temperature factor ${v.factor.toFixed(4)}`;
    const mine = v.from === "scan" || v.from === "gasGiants";
    metal = {
      text: METAL_LEVEL_SHORT[v.level],
      title: `The boxel's metallicity: ${what}, read from ${mine ? "your scans" : "the shipped data"} (${v.witnesses} ${m.metal.kind === "helium" ? "systems" : "stars"})`,
      from: "boxel",
      // The HUD grid colours it as the System card's chip does (owner 2026-12-11: the colours on the grid too).
      band: METAL_BAND[v.level],
    };
  } else if (m.noData) {
    metal = {
      text: "No data",
      title:
        m.noData.kind === "helium"
          ? "Nothing has read this boxel's metallicity yet: scan a gas giant in it"
          : "Nothing has read this boxel's metallicity yet: scan arrival stars in it",
      from: "boxel",
    };
  }

  const birthMass: NextJumpDiceCell | null = dice
    ? {
        text: `${fmtMass(dice.birthMass)} M☉`,
        title: `The arrival star's birth mass, from the system's dice (solar masses)${massRank(dice.birthMass).title}`,
        from: "dice",
        band: massRank(dice.birthMass).band,
      }
    : null;

  // In the void cross such a star is replaced by a small one: no remnant, no planetary nebula (shared/heavyStarGap.ts).
  const frame = at ? boxelFrame(at.address) : null;
  const nebulaDice = frame && inInnerGap(frame.origin) ? null : dice;
  return {
    system: name,
    dice: !!at,
    age,
    bodies,
    metal,
    birthMass,
    nebula: nebulaCell(root, name, at?.code ?? parseBoxel(name)?.massCode ?? null, store && addr != null ? arrivalKindAge(store, addr) : null, others, nebulaDice),
    biology: holds ? holdsCell(holds, "bio", biologyTitle(holds)) : null,
    worlds: holds ? holdsCell(holds, "valuable", worldsTitle(holds)) : null,
    tectonicas: holds && holds.tectonicas >= TECTONICAS_NAMED ? holdsCell(holds, "tectonicas", biologyTitle(holds)) : null,
  };
}
