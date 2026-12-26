/**
 * The arrival star each system of a boxel should hold, worked out from its address (shared/stellarClass.ts): for the
 * systems nobody has recorded, so the Boxels table and the shortest order can say what star to expect.
 *
 * It stands on the boxel's placement (server/boxelPositions.ts): a star's own rolls are counted from where the
 * system's dice stand once it is placed, so nothing is predicted unless the boxel's kind is known. Two things of the
 * boxel no address holds: its temperature factor, which sharpens the classes of the rest, and its age window, which
 * says what each other star is by now (itself, a small star in its place, a giant, a dead star). The commander's own
 * scans of the boxel's arrival stars show both; where they do not, other commanders' do (server/boxelOthers.ts: the
 * factor and the ages from the app's files, and the types of the boxel's known main stars). Before the window is
 * settled the boxel's height says which kind of window it has, and the stage is the one most of that kind's windows
 * give. And a third: whether the boxel replaces its heavier stars by small ones at any age, as boxels around Sol and at
 * the galaxy's centre do (in mass code e by young T Tauri stars, most often); without a scan the boxel's place and
 * the boxels round it say how likely that is.
 *
 * And the predictions are checked as he flies ({@link boxelStarCheck}): each star he scanned against what would have
 * been predicted for it from everything else known of the boxel.
 *
 * Mass code a gets no class, only a "not scoopable" mark where the star's birth mass rules out an M dwarf
 * (shared/stellarScoop.ts `notScoopableShare`), checked against his scans the same way.
 */
import { boxelIndexOf, parseBoxel, type BoxelStarCheckDTO, type PredictedStarDTO } from "../shared/boxel.js";
import type { BoxelFrame } from "../shared/stellarPlacement.js";
import type { Vec3 } from "../shared/boxelOrder.js";
import {
  ageReading,
  E_REPLACED_T_TAURI,
  predictArrivalStar,
  STAR_CLASS_ALIVE,
  STAR_CLASS_SURE,
  STAR_STAGE_SHARE,
  calmItselfShare,
  unagedItself,
  YOUNG_T_TAURI_FROM,
  youngTTauriShare,
  type AgeReading,
  type AgeWindow,
  type AgeWindows,
  type ArrivalStarScan,
} from "../shared/stellarClass.js";
import {
  boxelTemperatureFactor,
  notScoopableShare,
  scoopableStarType,
  temperatureWitness,
} from "../shared/stellarScoop.js";
import { classOdds } from "../shared/stellarClassOdds.js";
import { typeReading, type TypeReading } from "../shared/stellarNeighbours.js";
import { starGapOf } from "../shared/heavyStarGap.js";
import { boxelReplacement, replacedShare, replacementWitness } from "../shared/stellarReplaced.js";
import { agePathName } from "../shared/bioByAgePath.js";
import { nebulaDistances, nebulaTTauriShare, type NebulaDistances } from "../shared/nebulaTTauri.js";
import type { SpatialPoint } from "../shared/spatialGates.js";
import { withScoop } from "../shared/scoopShare.js";
import { livingOddsByStar } from "../shared/stellarLiving.js";
import { systemAgeClass } from "../shared/systemAgeClass.js";
import {
  eHerbigShare,
  giantOdds,
  typedCode,
} from "../shared/stellarTypes.js";
import { visitedEntry, type VisitedSystem } from "./boxel.js";
import {
  boxelFrameFor,
  boxelPositionSet,
  frameInBubble,
  PREDICT_MAX_NUMBER,
  prefixInBubble,
  unpredictedNumbersOf,
} from "./boxelPositions.js";
import { boxelOthers, boxelWindow, othersWithout, type BoxelOthers } from "./boxelOthers.js";
import { developerNumbersIn } from "./developerPopulatedSystems.js";
import { keyOf, REAL_OF_KEY, scaleOdds, sortedOdds, typedStarSet, windowVerdictOf } from "./boxelStarsTyped.js";

/**
 * Whether the boxels round a place replace their heavy stars (server/boxelReplacedMap.ts: the EDDN year's verdicts,
 * his own boxels' over them; owner, 2026-11-29: "ship the file and my scans override"). `share`: given the place's
 * share from the distance tables, the share with the neighbours in, and how many of them spoke; `exclude`: a boxel
 * left out of its own neighbours (the self-check). `note`: what his scans showed of a boxel. Null: the tables alone.
 */
export interface BoxelReplacedSource {
  share(at: Vec3, prior: number, exclude?: number): { share: number; witnesses: number };
  note(base: number, at: Vec3, replaced: boolean): void;
  version(): number;
}
let replacedSource: BoxelReplacedSource | null = null;
export function setBoxelReplacedSource(source: BoxelReplacedSource | null): void {
  replacedSource = source;
}

/**
 * The nebulae (data/exomastery/spatial-catalogue.json, real and procgen) for the b and c T Tauri share by the place
 * (shared/nebulaTTauri.ts; owner 2026-12-05: "Nebula T Tauri table - do it"). Read on the first question; null (or
 * a build without the file): the Sol-only table on the young path, as before.
 */
let nebulaSource: (() => readonly SpatialPoint[] | null) | null = null;
const nebulaNear = new Map<string, NebulaDistances | null>();
export function setBoxelNebulaSource(source: (() => readonly SpatialPoint[] | null) | null): void {
  nebulaSource = source;
  nebulaNear.clear();
}
/** Refresh exomastery: the catalogue may have new nebulae, so the distances are measured again. */
export function clearBoxelNebulaCache(): void {
  nebulaNear.clear();
}
function nebulaeNear(base: string, at: Vec3): NebulaDistances | null {
  if (!nebulaSource) return null;
  let near = nebulaNear.get(base);
  if (near === undefined) {
    const pts = nebulaSource();
    near = pts?.length ? nebulaDistances(pts, at) : null;
    if (nebulaNear.size > 4096) nebulaNear.clear();
    nebulaNear.set(base, near);
  }
  return near;
}

/** The galaxy's centre: a boxel's factor is spread wider the farther from it (shared/stellarClassOdds.ts). */
const GALAXY_CENTRE: Vec3 = [25.21875, -20.90625, 25899.96875];
const centreOf = (frame: BoxelFrame): Vec3 => {
  const half = frame.cubeLy / 2;
  return [frame.origin[0] + half, frame.origin[1] + half, frame.origin[2] + half];
};

export interface BoxelStarSet {
  /** System number → the star its address predicts, for every number up to the boxel's highest. */
  stars: Map<number, PredictedStarDTO>;
  /** How many of his scans showed the boxel's temperature factor. */
  witnesses: number;
  /**
   * The boxel's temperature factor as his own scans read it (its metallicity, shared/metallicity.ts); null: no
   * witness of his, whatever the files say of the boxel.
   */
  factor: number | null;
  /**
   * Whether the boxel replaces its stars by small ones, as his scans show it: the share of its other heavy stars
   * (1.44 solar masses and more) and of its lighter ones that are then replaced; null where no scan tells.
   */
  replaced: { heavy: number | null; light: number | null };
  /**
   * The boxel's age window as scans show it, his and others' (shared/stellarClass.ts `boxelAgeWindowFrom`): its width
   * and its base (the two it may be while no two scans read 128 My apart); null while the scans do not tell.
   */
  window: AgeWindow | null;
}

/** His scans of a boxel's arrival stars, by system number: `arrival` reads one flown system's (null: none). */
export function boxelArrivalScans(
  prefix: string,
  visited: Iterable<VisitedSystem>,
  arrival: (systemAddress: number) => ArrivalStarScan | null,
): Map<number, ArrivalStarScan> {
  const out = new Map<number, ArrivalStarScan>();
  for (const v of visited) {
    const { name, addr } = visitedEntry(v);
    const n = addr != null ? boxelIndexOf(name, prefix) : null;
    const scan = n != null ? arrival(addr!) : null;
    if (scan) out.set(n!, scan);
  }
  return out;
}

/**
 * A star is called a small one in another's place when that is at least this likely (one scanned replaced star in
 * the boxel makes it 86 %); under 95 % it is shown as likely, like any other answer.
 */
const REPLACED_LIKELY = 0.6;
/** The same in the void cross's inner strips: every d and e boxel of the replaced map there replaces them. */
const GAP_REPLACED = 0.99;
/** A class's digit is told from here on. */
const DIGIT_FROM = 0.9;
/** The most a class is ever called right: what the check on later days gave the surest ones. */
const CLASS_MOST = 0.998;
/** Nor of its digit: the surest ones were right 99.1 % of the time on stars new to the fit. */
const DIGIT_MOST = 0.99;
/** Born with 1.44 solar masses and more (1/256 solar masses): the stars most such boxels replace. */
const HEAVY_FROM_MASS = 369;

/** From this chance on a star's odds name it a Herbig star. */
const HERBIG_FROM = 0.05;

/** What one of his scans says about its boxel. */
interface Evidence {
  n: number;
  at: number;
  scan: ArrivalStarScan;
  temperature: { ratio: number; calm: boolean } | null;
  reading: AgeReading | null;
  type: TypeReading | null;
  /** Mass code e: what the star says of its boxel being a living one (shared/stellarLiving.ts). */
  living: number | null;
}

/**
 * What is known of a boxel: its temperature factor, its age window, and whether it replaces its stars. With no
 * settled window, `windows`: the ones its height and the readings leave (shared/stellarClass.ts `boxelAgeWindows`).
 */
interface Verdicts {
  /** The factor the classes are read with, and whose stars showed it. */
  factor: number | null;
  factorBy: PredictedStarDTO["sharpened"];
  /** His own scans' factor and how many of them showed it. */
  own: number | null;
  witnesses: number;
  window: AgeWindow | null;
  windows: AgeWindows | null;
  agedBy: PredictedStarDTO["agedBy"];
  /** Mass code e: the chance that the boxel is a living one; 1 for the others. */
  living: number;
  swapped: { heavy: number | null; light: number | null };
}

const addressOf = (frame: BoxelFrame, n: number) => frame.base | (BigInt(n) << frame.shift);

function evidenceOf(
  frame: BoxelFrame,
  after: ReadonlyMap<number, number>,
  scans: ReadonlyMap<number, ArrivalStarScan>,
): Evidence[] {
  const out: Evidence[] = [];
  // Frontier's own systems are hand-placed (owner 2026-12-04): their stars are not the dice's, so they neither witness
  // the boxel's kind nor get judged (review 2026-12-04: the self-checks judged them while the table left them out).
  const handPlaced = developerNumbersIn(frame.base);
  for (const [n, scan] of scans) {
    const at = after.get(n);
    if (at == null || handPlaced.has(n)) continue;
    out.push({
      n,
      at,
      scan,
      temperature: temperatureWitness(addressOf(frame, n), frame.code, at, scan),
      reading: scan.age != null ? ageReading(addressOf(frame, n), scan.age) : null,
      type: typeReading(addressOf(frame, n), frame.code, scan.starType),
      living: frame.code === "e" ? livingOddsByStar(addressOf(frame, n), scan.starType) : null,
    });
  }
  return out;
}

/**
 * What one scan says of the boxel replacing its stars, under one age window: null when its age alone makes it a small
 * star (it says nothing), else its witness (null: none). The same for every left-out set that leaves the same window,
 * so the self-checks keep it per system and window (review R2: they were quadratic in BigInt dice).
 */
type SwapMemo = Map<string, { heavy: boolean; replaced: boolean } | null | "small">;

function verdictsOf(frame: BoxelFrame, evidence: readonly Evidence[], others: BoxelOthers, swapMemo?: SwapMemo): Verdicts {
  const witnesses = evidence.flatMap((e) => (e.temperature ? [e.temperature] : []));
  const own = boxelTemperatureFactor(witnesses);
  // A young star is a poor witness: others' stars are asked before one, and never before a calm star of his.
  const mine = own != null && (witnesses.some((w) => w.calm) || !others.factor);
  const { window, windows, agedBy, living = 1 } = boxelWindow(frame.code, centreOf(frame)[1], evidence, others);
  // Whether the boxel replaces its stars: his scans, less the ones whose age alone makes them a small star.
  const swaps: { heavy: boolean; replaced: boolean }[] = [];
  const windowKey = window ? `${window.width}|${window.bases.join()}` : "-";
  for (const e of evidence) {
    const key = `${e.n}|${windowKey}`;
    let got = swapMemo?.get(key);
    if (got === undefined) {
      got =
        predictArrivalStar(addressOf(frame, e.n), frame.code, e.at, 1, window)?.stage === "small"
          ? "small"
          : replacementWitness(addressOf(frame, e.n), frame.code, e.at, e.scan);
      swapMemo?.set(key, got);
    }
    if (got && got !== "small") swaps.push(got);
  }
  return {
    factor: mine ? own : (others.factor?.factor ?? null),
    factorBy: mine ? "scans" : others.factor ? "others" : undefined,
    own,
    witnesses: witnesses.length,
    window,
    windows,
    agedBy,
    living,
    swapped: boxelReplacement(swaps),
  };
}

/**
 * The star predicted for system `n`, given what is known of its boxel; null for a mass code without a rule.
 * `alone`: the boxel's own verdict is left out of its neighbours (the self-check judges it without it).
 */
function starOf(frame: BoxelFrame, n: number, at: number, v: Verdicts, alone = false): PredictedStarDTO | null {
  const star = withScoop(frame.code, starAnswerOf(frame, n, at, v, alone));
  if (!star) return null;
  // How young it is (mass codes d and e): the Bodies and Biology cells move their odds by it. A small star in a
  // replaced star's place carries its own age on the young path (shared/stellarClass.ts replacedYoungAge).
  const replaced = star.stage === "small" && (star.aged === "kind" || star.aged === "near" || star.aged === "place" || star.aged === "cross");
  const ageClass = systemAgeClass(addressOf(frame, n), frame.code, at, v.window, v.windows, replaced);
  return ageClass ? { ...star, ageClass } : star;
}

/** {@link starOf} before its scoop share. */
function starAnswerOf(frame: BoxelFrame, n: number, at: number, v: Verdicts, alone: boolean): PredictedStarDTO | null {
  const stillAlive = STAR_CLASS_ALIVE[frame.code];
  const star = stillAlive != null
    ? predictArrivalStar(addressOf(frame, n), frame.code, at, v.factor ?? 1, v.window, v.windows)
    : null;
  if (stillAlive == null || !star) return null;
  // Mass code e past 1,024 ly from the plane: what the ages give holds as far as the boxel is of that kind.
  const ofKind = frame.code === "e" && v.windows && star.dice.calm ? (v.windows.kind === "disc" ? v.living : 1 - v.living) : 1;
  if (star.aged && ofKind < 0.99) star.chance = (star.chance ?? 1) * ofKind;
  const centre = centreOf(frame);
  const fromSol = Math.hypot(...centre);
  const fromCentreLy = Math.hypot(...centre.map((x, i) => x - GALAXY_CENTRE[i]!));
  // The class while it is itself: the likeliest, and as sure as its temperature is far from a class limit.
  const { cls, right, digit, digitRight } = classOdds(frame.code, star.dice, { factor: v.factor, fromCentreLy, fromSolLy: fromSol });
  const staged = STAR_STAGE_SHARE[frame.code];
  const aged = staged ? star.aged : undefined;
  const byAge = aged ? star.stage : undefined;
  // Ages from the windows the boxel can have: the share of them that give the answer, and which kind they were.
  const chance = aged ? (star.chance ?? 1) : 1;
  const told = aged
    ? {
        aged,
        ...(star.chance != null ? { chance: star.chance } : {}),
        ...(star.window ? { window: star.window } : {}),
        ...(aged === "base" && v.agedBy ? { agedBy: v.agedBy } : {}),
      }
    : {};
  const sure = (right: number) => (right < STAR_CLASS_SURE ? { likely: true as const } : {});
  // Is it replaced by a small star, as some boxels do to all such stars? His scans tell when they show the stars
  // kept; when they show them replaced, the place may say it louder. Asked before the age: such a boxel replaces its
  // stars at any age (boxel-star-placement-23112026 §3l), so a star its age makes a giant or a dead one is
  // the small star there too (§3v: every such dead-by-age call was wrong, 0 of about 1,700). For the heavy stars the
  // place is its distance tables and, where the file or his scans know them, the boxels round it (§3w).
  const birthMass = Math.round(star.solarMasses * 256);
  const heavy = birthMass >= HEAVY_FROM_MASS || frame.code === "e";
  const seen = heavy ? v.swapped.heavy : v.swapped.light;
  const tables = replacedShare(frame.code, birthMass, centre);
  // In the void cross every heavy star is replaced, and no lighter one is a giant or dead (shared/heavyStarGap.ts).
  const gap = (heavy || (byAge && byAge !== "small")) && starGapOf(frame.code, frame.origin, birthMass) != null;
  const near = heavy && !gap ? replacedSource?.share(centre, tables, alone ? Number(frame.base) : undefined) : undefined;
  const place = gap ? GAP_REPLACED : near ? near.share : tables;
  const replaced = seen == null ? place : seen < 0.5 ? seen : Math.max(seen, place);
  if (replaced >= REPLACED_LIKELY) {
    // Mass code e: what such boxels hold in a heavy star's place is a young T Tauri star most often (§3x).
    const young = frame.code === "e";
    const right = Math.min(0.99, replaced) * (young ? E_REPLACED_T_TAURI : 1);
    const how = seen != null ? "kind" : gap ? "cross" : near?.witnesses ? "near" : "place";
    return { cls, right, stage: young ? "tTauri" : "small", aged: how, ...sure(right) };
  }
  // A giant or a dead star by its age: that is the answer. A mass code d giant's type goes by its birth mass (carbon
  // and S-type stars among the lightest: boxel-star-placement-23112026 §3z).
  if (byAge && byAge !== "small") {
    const right = staged!.base.stage * chance;
    const types = byAge === "giant" && frame.code === "d" ? giantOdds(birthMass) : null;
    return {
      cls,
      right,
      stage: byAge,
      ...told,
      ...sure(right),
      ...(types ? { odds: scaleOdds(types.odds, right), sub: types.sub } : {}),
    };
  }
  // A small star by its age (the last twentieth of its main sequence), where that answer holds often enough.
  if (byAge && staged!.young.small >= 0.5) {
    const right = staged!.young.small * chance;
    return { cls, right, stage: byAge, ...told, ...sure(right) };
  }
  // The class, and how often the star is still itself. Mass codes b and c are not aged: their young path is read here.
  const youngBC = (frame.code === "b" || frame.code === "c") && !star.dice.calm;
  // Mass codes d and e with no age told: how often the star is still itself goes by the boxel's height and the
  // system's age path (stellarClass.ts UNAGED_ITSELF: about a quarter in the old zone, the "wall").
  // A calm star of a living mass code e boxel: how many of the ages it can have lie under its life.
  const ownAges = !aged && frame.code === "e" && v.windows?.kind === "disc" ? calmItselfShare(addressOf(frame, n), v.windows, ofKind) : null;
  const unaged = aged ? null : (ownAges ?? unagedItself(frame.code, centre[1], agePathName(frame.code, addressOf(frame, n))));
  const itself = byAge
    ? (staged!.young.itself ?? 0.5)
    : aged
      ? staged![aged === "dice" ? "young" : "base"].main * chance
      : (unaged ?? stillAlive);
  const alive = itself * (1 - replaced);
  // Mass code e: its Herbig roll picked it and it is born heavy enough, so it is a Herbig star while its system is under
  // 100 My old in a living boxel (shared/stellarTypes.ts eHerbigShare); its class takes what is left of being alive.
  const herbig = frame.code === "e" ? Math.round(eHerbigShare(addressOf(frame, n), at, v.living, v.window, v.windows) * (1 - replaced) * 100) / 100 : 0;
  if (herbig >= HERBIG_FROM) {
    const rest = Math.max(0, Math.round(((aged === "dice" ? 1 - replaced : alive) - herbig) * 100) / 100);
    const odds = sortedOdds([
      { key: "AeBe", share: herbig },
      { key: cls, share: rest },
    ]);
    return herbig >= rest
      ? { cls, right: herbig, stage: "herbig", ...told, ...sure(herbig), odds }
      : { cls, right: Math.round(Math.min(CLASS_MOST, right) * 1000) / 1000, alive: rest, ...told, ...sure(rest), odds };
  }
  // Mass codes b and c: some are still T Tauri stars, and which ones is on no roll found; how many goes by the age
  // path, the distance from Sol and the distance to the nearest nebula (shared/nebulaTTauri.ts: on the young path a
  // fifth near Sol, about 1 % beyond 10,000 ly, 3 to 6 times the far share within 50 ly of a real nebula; path A and
  // old 0.4 % far from one, up to 7 % next to one). Without the nebulae, the young path by the distance from Sol
  // (stellarClass.ts YOUNG_T_TAURI). Shown as likely, with that share in its odds.
  const nebulae = frame.code === "b" || frame.code === "c" ? nebulaeNear(String(frame.base), centre) : null;
  // The class in full where it is told: its digit while that holds nine times in ten, and whose stars sharpened it.
  const inFull = {
    ...(digit != null && digitRight! >= DIGIT_FROM ? { digit, digitRight: Math.round(Math.min(DIGIT_MOST, digitRight!) * 1000) / 1000 } : {}),
    ...(v.factorBy ? { sharpened: v.factorBy } : {}),
  };
  const classShare = Math.round(Math.min(CLASS_MOST, right) * 1000) / 1000;
  const tTauri =
    (nebulae ? nebulaTTauriShare(frame.code, agePathName(frame.code, addressOf(frame, n)), fromSol, nebulae) : null) ??
    (youngBC ? youngTTauriShare(frame.code, fromSol) : null);
  if (tTauri != null && tTauri >= YOUNG_T_TAURI_FROM) {
    const stillItself = Math.min(alive, (1 - tTauri) * (1 - replaced));
    const top = Math.round(classShare * stillItself * 1000) / 1000;
    return {
      cls,
      right: classShare,
      alive: Math.round(stillItself * 100) / 100,
      ...told,
      ...sure(top),
      ...inFull,
      youngTTauri: true,
      odds: sortedOdds([
        { key: cls, share: top },
        { key: "TTS", share: tTauri * (1 - replaced) },
      ]),
    };
  }
  // Shown as predicted only when both hold for 95 %: the class, and that the star is still itself. With no age told
  // it stays likely: a path A star of e in the disc is nearly always itself, but its class from the system's own dice
  // holds for only about 85 % of them in the app's check (the rest are B stars of another birth mass).
  return {
    cls,
    right: classShare,
    alive: Math.round(alive * 100) / 100,
    ...told,
    ...(unaged != null ? { likely: true as const } : sure(Math.min(classShare, alive))),
    ...inFull,
  };
}

/**
 * Mass code a (owner, 2026-11-29: "only the not scoopable mark"): no class, only "not scoopable" where the star's
 * birth mass says so (shared/stellarScoop.ts `notScoopableShare`). That is on each system's own dice, wherever it
 * sits, so the boxel's frame is enough: no placement needed. Catalogue stars are real stars, not rolled: left out.
 * Null when the boxel is not of mass code a, its frame is not known, or it is listed too far.
 */
function noScoopBoxel(prefix: string, upTo: number): { frame: BoxelFrame; skip: Set<number> } | null {
  if (parseBoxel(`${prefix}0`)?.massCode !== "a" || !(upTo >= 0) || upTo > PREDICT_MAX_NUMBER) return null;
  const frame = boxelFrameFor(prefix);
  return frame?.code === "a" && !frameInBubble(frame) ? { frame, skip: unpredictedNumbersOf(frame.base) } : null;
}

/** The "not scoopable" mark of system `n` of a mass code a boxel; null where its birth mass gives none. */
function noScoopStar(frame: BoxelFrame, n: number): PredictedStarDTO | null {
  const right = notScoopableShare(frame.code, addressOf(frame, n));
  if (right == null) return null;
  return withScoop(frame.code, { cls: "L/T/Y", right, noScoop: true, ...(right < STAR_CLASS_SURE ? { likely: true } : {}) });
}

/** The last answer per placement: the table and the order ask again after every refresh. */
const memo = new WeakMap<Map<number, number>, { key: string; set: BoxelStarSet }>();

/**
 * The predicted stars of the boxel `prefix`, listed up to `upTo` (`here`: as server/boxelPositions.ts takes it).
 * `scans`: his scans of its arrival stars; `known`: system number → its main star as the index, a Spansh look-up or a
 * plotted route has it, which tells of the boxel's age window (mass codes d and f to h). Null when the boxel's stars
 * cannot be predicted: a mass code without a rule, a boxel whose kind is not known, or one listed too far. Mass code
 * a: only the "not scoopable" marks. Mass codes f to h: odds of every type.
 */
export function boxelStarSet(
  prefix: string,
  upTo: number,
  here: { name: string; pos: Vec3 } | null,
  scans: ReadonlyMap<number, ArrivalStarScan>,
  known: ReadonlyMap<number, string> = new Map(),
): BoxelStarSet | null {
  const code = parseBoxel(`${prefix}0`)?.massCode;
  if (code && typedCode(code)) {
    const all = new Map(known);
    for (const [n, scan] of scans) all.set(n, scan.starType);
    return typedStarSet(prefix, upTo, here, all);
  }
  const a = noScoopBoxel(prefix, upTo);
  if (a) {
    const stars = new Map<number, PredictedStarDTO>();
    for (let n = 0; n <= upTo; n++) {
      const star = a.skip.has(n) ? null : noScoopStar(a.frame, n);
      if (star) stars.set(n, star);
    }
    return { stars, witnesses: 0, factor: null, window: null, replaced: { heavy: null, light: null } };
  }
  const { frame, after } = boxelPositionSet(prefix, upTo, here);
  if (!frame || !after || STAR_CLASS_ALIVE[frame.code] == null) return null;
  const v = verdictsOf(frame, evidenceOf(frame, after, scans), boxelOthers(frame, known));
  // What his scans show of this boxel speaks for its neighbours too (server/boxelReplacedMap.ts), over the file's.
  if (v.swapped.heavy != null) replacedSource?.note(Number(frame.base), centreOf(frame), v.swapped.heavy >= 0.5);
  const key = `${v.factor}|${v.factorBy}|${v.agedBy}|${v.living}|${v.window?.width}|${v.window?.bases.join()}|${JSON.stringify(v.windows?.ranges ?? null)}|${v.swapped.heavy}|${v.swapped.light}|${replacedSource?.version() ?? ""}|${nebulaSource ? 1 : 0}`;
  const had = memo.get(after);
  if (had?.key === key) return had.set;
  const stars = new Map<number, PredictedStarDTO>();
  // Frontier's own systems are hand-placed: no star predicted (the Bubble's boxels have no placement at all).
  const handPlaced = developerNumbersIn(frame.base);
  for (const [n, at] of after) {
    if (handPlaced.has(n)) continue;
    const star = starOf(frame, n, at, v);
    if (star) stars.set(n, star);
  }
  const set = { stars, witnesses: v.witnesses, factor: v.own, window: v.window, replaced: v.swapped };
  memo.set(after, { key, set });
  return set;
}

const GIANT = /Giant$|^(S|MS|CN|CJ|C)$/;
const SMALL_CLASSES: readonly string[] = ["K", "G", "M", "L", "T", "Y", "F", "A"];

/**
 * What a scanned arrival star is, in the words a prediction uses: its class while it is the star the system was
 * born with, else "small" (the small star in its place), "giant", "whiteDwarf", "neutron", "blackHole", "tTauri",
 * "herbig" or "other".
 */
function scannedAs(frame: BoxelFrame, e: Evidence): string {
  const w = replacementWitness(addressOf(frame, e.n), frame.code, e.at, e.scan);
  if (w) return w.replaced ? "small" : e.scan.starType;
  const t = e.scan.starType;
  // A dwarf lighter than the star the system was born with: the small star of the main sequence's last twentieth
  // (its mass is not the replaced stars' roll).
  const born = predictArrivalStar(addressOf(frame, e.n), frame.code, e.at)?.solarMasses;
  if (born != null && e.scan.stellarMass < born && SMALL_CLASSES.includes(t)) return "small";
  if (t === "N") return "neutron";
  if (t === "H") return "blackHole";
  if (/^D/.test(t)) return "whiteDwarf";
  if (t === "TTS") return "tTauri";
  if (t === "AeBe") return "herbig";
  return GIANT.test(t) ? "giant" : "other";
}

/**
 * Whether a prediction holds for the star he found (owner 2026-12-01: "count by the letter, keep the flag in the check
 * file"). A stage holds when the star is that stage. A class holds when the star is a main-sequence star of that
 * letter, even where it is not the one the system's dice made (its mass is not their birth mass, or it is lighter:
 * {@link scannedAs} calls it "other" or "small"); `diceOff` then says so, for the corrections.
 */
function hitOf(predicted: PredictedStarDTO, realAs: string, scannedType: string | null): { hit: boolean; diceOff: boolean } {
  if (predicted.stage)
    return {
      hit: predicted.stage === realAs || (predicted.stage === "collapsed" && (realAs === "neutron" || realAs === "blackHole")),
      diceOff: false,
    };
  if (predicted.cls === realAs) return { hit: true, diceOff: false };
  const letter = scannedType != null && LETTERS.test(scannedType) && scannedType === predicted.cls;
  return { hit: letter, diceOff: letter };
}
const LETTERS = /^[OBAFGKML]$/;

/**
 * The predictions checked against his own scans: for each system of the boxel whose arrival star he scanned, what
 * would have been predicted for it from everything else known of the boxel (never from its own scan), against what the
 * star is. Null when the boxel's stars cannot be predicted or none is
 * scanned. Mass code a: each "not scoopable" mark against whether the star he scanned can be scooped.
 */
export function boxelStarCheck(
  prefix: string,
  upTo: number,
  here: { name: string; pos: Vec3 } | null,
  scans: ReadonlyMap<number, ArrivalStarScan>,
  known: ReadonlyMap<number, string> = new Map(),
): Omit<BoxelStarCheckDTO, "boxelId"> | null {
  const misses: BoxelStarCheckDTO["misses"] = [];
  let checked = 0;
  // Mass codes f to h: each scanned star against the likeliest type its odds give from everything else known of the
  // boxel (his other scans, the recorded main stars), itself left out.
  const code = parseBoxel(`${prefix}0`)?.massCode;
  if (code && typedCode(code)) {
    const placed = !(upTo >= 0) || upTo > PREDICT_MAX_NUMBER ? null : boxelPositionSet(prefix, upTo, here);
    for (const [n, scan] of scans) {
      if (n > upTo) continue;
      // Everything known of the boxel but this system: the recorded main stars, his other scans over them.
      const others = new Map(known);
      for (const [m, sc] of scans) others.set(m, sc.starType);
      others.delete(n);
      const predicted = typedStarSet(prefix, upTo, here, others, { only: n, placed })?.stars.get(n);
      if (!predicted?.odds?.length) continue;
      checked++;
      const key = keyOf(scan.starType) ?? "other";
      if (predicted.odds[0]!.key !== key) misses.push({ n, predicted, real: REAL_OF_KEY[key] ?? key });
    }
    return checkOf(checked, misses);
  }
  const a = noScoopBoxel(prefix, upTo);
  if (a) {
    for (const [n, scan] of scans) {
      const predicted = n <= upTo && !a.skip.has(n) ? noScoopStar(a.frame, n) : null;
      if (!predicted) continue;
      checked++;
      const t = scan.starType;
      if (scoopableStarType(t)) misses.push({ n, predicted, real: GIANT.test(t) ? "giant" : t });
    }
    return checkOf(checked, misses);
  }
  const { frame, after } = boxelPositionSet(prefix, upTo, here);
  if (!frame || !after || STAR_CLASS_ALIVE[frame.code] == null) return null;
  const evidence = evidenceOf(frame, after, scans);
  const others = boxelOthers(frame, known);
  const swapMemo: SwapMemo = new Map();
  for (const e of evidence) {
    const rest = othersWithout(others, e.n, e.temperature?.ratio ?? null);
    const predicted = starOf(frame, e.n, e.at, verdictsOf(frame, evidence.filter((x) => x !== e), rest, swapMemo), true);
    if (!predicted) continue;
    checked++;
    const real = scannedAs(frame, e);
    if (!hitOf(predicted, real, e.scan.starType).hit) misses.push({ n: e.n, predicted, real });
  }
  return checkOf(checked, misses);
}

/**
 * One visited system checked (owner 2026-12-01, plan-01122026-procgen-checks: "every visited star goes through
 * the procgen to check if it predicted it properly and why it showed the result it did").
 */
export interface ArrivalStarCheck {
  /** What would have been shown before he saw the star: his scan of it and its known main star left out. */
  predicted: PredictedStarDTO | null;
  /**
   * Why there is no prediction: no rule for its mass code, a number the prediction does not reach, or a boxel in the
   * Bubble (owner 2026-12-04, shared/bubble.ts: left out on purpose).
   */
  none?: "rule" | "far" | "bubble";
  /** The star in the prediction's own words (its class, "small", "giant", "neutron" …); null when not known. */
  realAs: string | null;
  /** From his scan of the star, or only the class the jump named (no mass: a small star in another's place is not told). */
  realFrom: "scan" | "jump" | null;
  verdict: "right" | "wrong" | "unknown" | "none";
  /**
   * Right by the letter, but the star is not the one the system's dice made (its mass is not their birth mass): kept
   * for the corrections ({@link hitOf}).
   */
  diceOff?: true;
  /** What it stood on: his scans of the boxel's other arrival stars, and the other main stars known that told its age. */
  evidence: { scans: number; known: number };
}

/** The class a jump names (`StartJump` / `FSDTarget` StarClass) in the prediction's words, without the mass. */
function jumpClassAs(t: string): string {
  if (t === "N") return "neutron";
  if (t === "H" || t === "SupermassiveBlackHole") return "blackHole";
  if (/^D/.test(t)) return "whiteDwarf";
  if (t === "TTS") return "tTauri";
  if (t === "AeBe") return "herbig";
  if (GIANT.test(t)) return "giant";
  return t;
}

/**
 * The systems `ns` of the boxel `prefix` checked, each from everything else known of the boxel (`scans`: his arrival-
 * star scans; `known`: main stars as anyone recorded them; `jumpClassOf`: the class the jump named, for a star he did
 * not scan) — the same comparison as {@link boxelStarCheck}, for every system and with the reasons kept. One
 * placement for the whole boxel. A system whose boxel has no rule or that sits past the reach gets verdict "none".
 */
export function checkBoxelArrivalStars(
  prefix: string,
  ns: readonly number[],
  scans: ReadonlyMap<number, ArrivalStarScan>,
  known: ReadonlyMap<number, string>,
  jumpClassOf: (n: number) => string | null,
): Map<number, ArrivalStarCheck> {
  const out = new Map<number, ArrivalStarCheck>();
  const code = parseBoxel(`${prefix}0`)?.massCode;
  const noneOf = (none: "rule" | "far" | "bubble"): ArrivalStarCheck => ({
    predicted: null,
    none,
    realAs: null,
    realFrom: null,
    verdict: "none",
    evidence: { scans: 0, known: 0 },
  });
  if (!code || !ns.length) {
    for (const n of ns) out.set(n, noneOf("rule"));
    return out;
  }
  // In the Bubble nothing is predicted on purpose: say so, not "no rule" (review 2026-12-04).
  const noRule = prefixInBubble(prefix) ? "bubble" : "rule";
  const limit = PREDICT_MAX_NUMBER;
  const want = ns.filter((n) => n <= limit);
  for (const n of ns) if (n > limit) out.set(n, noneOf("far"));
  if (!want.length) return out;
  const upTo = Math.min(limit, Math.max(...want, ...[...scans.keys()].filter((n) => n <= limit), ...[...known.keys()].filter((n) => n <= limit)));
  const leaveOut = <V>(m: ReadonlyMap<number, V>, n: number): Map<number, V> => {
    const c = new Map(m);
    c.delete(n);
    return c;
  };
  const realOf = (n: number): { type: string | null; from: "scan" | "jump" | null } => {
    const scan = scans.get(n);
    if (scan) return { type: scan.starType, from: "scan" };
    const j = jumpClassOf(n)?.trim();
    return j ? { type: j, from: "jump" } : { type: null, from: null };
  };
  const judged = (
    n: number,
    predicted: PredictedStarDTO | null,
    realAs: string | null,
    from: "scan" | "jump" | null,
    hit: boolean,
    evidence: ArrivalStarCheck["evidence"],
    diceOff = false,
  ): ArrivalStarCheck =>
    predicted
      ? {
          predicted,
          realAs,
          realFrom: from,
          verdict: realAs == null ? "unknown" : hit ? "right" : "wrong",
          ...(diceOff && realAs != null ? { diceOff: true as const } : {}),
          evidence,
        }
      : { ...noneOf(noRule), evidence };

  if (typedCode(code)) {
    const placed = boxelPositionSet(prefix, upTo, null);
    for (const n of want) {
      const otherScans = leaveOut(scans, n);
      const others = new Map(known);
      others.delete(n);
      for (const [m, sc] of otherScans) others.set(m, sc.starType);
      const predicted = typedStarSet(prefix, upTo, null, others, { only: n, placed })?.stars.get(n) ?? null;
      const { type, from } = realOf(n);
      const key = type ? (keyOf(type) ?? "other") : null;
      out.set(
        n,
        judged(n, predicted, key ? (REAL_OF_KEY[key] ?? key) : null, from, !!key && predicted?.odds?.[0]?.key === key, {
          scans: otherScans.size,
          known: others.size - otherScans.size,
        }),
      );
    }
    return out;
  }
  const a = noScoopBoxel(prefix, upTo);
  if (a) {
    for (const n of want) {
      const predicted = a.skip.has(n) ? null : noScoopStar(a.frame, n);
      const { type, from } = realOf(n);
      const scoop = type ? scoopableStarType(type) : false;
      out.set(n, judged(n, predicted, type ? (GIANT.test(type) ? "giant" : type) : null, from, !scoop, { scans: 0, known: 0 }));
    }
    return out;
  }
  const { frame, after } = boxelPositionSet(prefix, upTo, null);
  if (!frame || !after || STAR_CLASS_ALIVE[frame.code] == null) {
    for (const n of want) out.set(n, noneOf(noRule));
    return out;
  }
  const all = evidenceOf(frame, after, scans);
  const recorded = boxelOthers(frame, known);
  const swapMemo: SwapMemo = new Map();
  for (const n of want) {
    const at = after.get(n);
    if (at == null) {
      out.set(n, noneOf("rule"));
      continue;
    }
    const others = all.filter((e) => e.n !== n);
    const own = all.find((e) => e.n === n);
    const rest = othersWithout(recorded, n, own?.temperature?.ratio ?? null);
    const predicted = starOf(frame, n, at, verdictsOf(frame, others, rest, swapMemo), true);
    const { type, from } = realOf(n);
    let realAs: string | null = null;
    if (own) realAs = scannedAs(frame, own);
    else if (type) {
      realAs = jumpClassAs(type);
      // Without the mass a K or M dwarf may be the small star in another's place: as the prediction says, it is one.
      if (predicted?.stage === "small" && SMALL_CLASSES.includes(type)) realAs = "small";
    }
    const h = predicted && realAs != null ? hitOf(predicted, realAs, own ? own.scan.starType : null) : null;
    out.set(n, judged(n, predicted, realAs, own ? "scan" : from, h?.hit ?? false, { scans: others.length, known: rest.types.length }, h?.diceOff));
  }
  return out;
}

function checkOf(checked: number, misses: BoxelStarCheckDTO["misses"]): Omit<BoxelStarCheckDTO, "boxelId"> | null {
  if (!checked) return null;
  misses.sort((x, y) => x.n - y.n);
  return { checked, right: checked - misses.length, misses };
}

export { windowVerdictOf };
