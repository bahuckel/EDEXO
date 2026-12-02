/**
 * The arrival star each system of a boxel should hold, worked out from its address (shared/stellarClass.ts; owner,
 * 2026-11-24: "Build step E"): for the systems nobody has recorded, so the Boxels table and the shortest order can
 * say what star to expect.
 *
 * It stands on the boxel's placement (server/boxelPositions.ts): a star's own rolls are counted from where the
 * system's dice stand once it is placed, so nothing is predicted unless the boxel's kind is known. The commander's
 * own scans of the boxel's arrival stars show two things of the boxel that no address holds (no data file: owner,
 * 2026-11-24, "own scans only"): its temperature factor, which sharpens the classes of the rest, and its age
 * window, which says what each other star is by now (itself, a small star in its place, a giant, a dead star).
 * Before the window is settled the boxel's height says which kind of window it has, and the stage is the one most of
 * that kind's windows give (owner, 2026-11-29: "build those with tests"; docs/boxel-star-placement-23112026.md §3x).
 * And a third: whether the boxel replaces its heavier stars by small ones at any age, as boxels around Sol and at
 * the galaxy's centre do (in mass code e by young T Tauri stars, most often); without a scan the boxel's place and
 * the boxels round it say how likely that is.
 *
 * And the predictions are checked as he flies ({@link boxelStarCheck}; plan §3 item 4): each star he scanned
 * against what would have been predicted for it from his other scans in the boxel.
 *
 * Mass code a gets no class, only a "not scoopable" mark where the star's birth mass rules out an M dwarf
 * (shared/stellarClass.ts `notScoopableShare`), checked against his scans the same way.
 */
import { boxelIndexOf, parseBoxel, type BoxelStarCheckDTO, type PredictedStarDTO } from "../shared/boxel.js";
import type { BoxelFrame } from "../shared/stellarPlacement.js";
import type { Vec3 } from "../shared/boxelOrder.js";
import {
  ageReading,
  boxelAgeWindowFrom,
  boxelAgeWindows,
  boxelReplacement,
  boxelTemperatureFactor,
  E_REPLACED_T_TAURI,
  notScoopableShare,
  predictArrivalStar,
  replacedShare,
  replacementWitness,
  scoopableStarType,
  STAR_CLASS_SHARE,
  STAR_CLASS_SURE,
  STAR_STAGE_SHARE,
  temperatureWitness,
  unagedItself,
  YOUNG_T_TAURI_FROM,
  youngClassKeep,
  youngTTauriShare,
  type AgeReading,
  type AgeWindow,
  type AgeWindows,
  type ArrivalStarScan,
} from "../shared/stellarClass.js";
import { agePathName } from "../shared/bioByAgePath.js";
import { withScoop } from "../shared/scoopShare.js";
import { systemAgeClass } from "../shared/systemAgeClass.js";
import {
  agePathOfAddress,
  E_HERBIG_FROM_MASS,
  E_HERBIG_SHARE,
  E_HERBIG_SHARE_YOUNG,
  fgStarOdds,
  giantOdds,
  H_YOUNG_GONE,
  herbigPicked,
  hStarOdds,
  typedCode,
  type StarOdds,
  type WindowVerdict,
} from "../shared/stellarTypes.js";
import { STAR_CLASSES, starClassIndex } from "../shared/galaxyTraits.js";
import { visitedEntry, type VisitedSystem } from "./boxel.js";
import {
  boxelFrameFor,
  boxelPositionSet,
  catalogueNumbersOf,
  PREDICT_MAX_NUMBER,
  predictMaxNumber,
} from "./boxelPositions.js";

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
   * Whether the boxel replaces its stars by small ones, as his scans show it: the share of its other heavy stars
   * (1.44 solar masses and more) and of its lighter ones that are then replaced; null where no scan tells.
   */
  replaced: { heavy: number | null; light: number | null };
  /**
   * The boxel's age window as his scans show it (shared/stellarClass.ts `boxelAgeWindowFrom`): its width and its
   * base (the two it may be while no two scans read 128 My apart); null while the scans do not tell.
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
/** Born with 1.44 solar masses and more (1/256 solar masses): the stars most such boxels replace. */
const HEAVY_FROM_MASS = 369;

/** What one of his scans says about its boxel. */
interface Evidence {
  n: number;
  at: number;
  scan: ArrivalStarScan;
  temperature: { ratio: number; calm: boolean } | null;
  reading: AgeReading | null;
}

/**
 * What his scans show of a boxel: its temperature factor, its age window, and whether it replaces its stars. With no
 * settled window, `windows`: the ones its height and his readings leave (shared/stellarClass.ts `boxelAgeWindows`).
 */
interface Verdicts {
  factor: number | null;
  witnesses: number;
  window: AgeWindow | null;
  windows: AgeWindows | null;
  swapped: { heavy: number | null; light: number | null };
}

const addressOf = (frame: BoxelFrame, n: number) => frame.base | (BigInt(n) << frame.shift);

function evidenceOf(
  frame: BoxelFrame,
  after: ReadonlyMap<number, number>,
  scans: ReadonlyMap<number, ArrivalStarScan>,
): Evidence[] {
  const out: Evidence[] = [];
  for (const [n, scan] of scans) {
    const at = after.get(n);
    if (at == null) continue;
    out.push({
      n,
      at,
      scan,
      temperature: temperatureWitness(addressOf(frame, n), frame.code, at, scan),
      reading: scan.age != null ? ageReading(addressOf(frame, n), scan.age) : null,
    });
  }
  return out;
}

function verdictsOf(frame: BoxelFrame, evidence: readonly Evidence[]): Verdicts {
  const witnesses = evidence.flatMap((e) => (e.temperature ? [e.temperature] : []));
  const readings = evidence.flatMap((e) => (e.reading ? [e.reading] : []));
  const window = boxelAgeWindowFrom(frame.code, readings);
  // No settled window: the boxel's height says which kind it is, and one scan is then enough for its base.
  const windows = window ? null : boxelAgeWindows(frame.code, centreOf(frame)[1], readings);
  // Whether the boxel replaces its stars: his scans, less the ones whose age alone makes them a small star.
  const swaps: { heavy: boolean; replaced: boolean }[] = [];
  for (const e of evidence) {
    if (predictArrivalStar(addressOf(frame, e.n), frame.code, e.at, 1, window)?.stage === "small") continue;
    const w = replacementWitness(addressOf(frame, e.n), frame.code, e.at, e.scan);
    if (w) swaps.push(w);
  }
  return {
    factor: boxelTemperatureFactor(witnesses),
    witnesses: witnesses.length,
    window,
    windows,
    swapped: boxelReplacement(swaps),
  };
}

/**
 * The star predicted for system `n`, given what the scans show of its boxel; null for a mass code without a rule.
 * `alone`: the boxel's own verdict is left out of its neighbours (the self-check judges it without it).
 */
function starOf(frame: BoxelFrame, n: number, at: number, v: Verdicts, alone = false): PredictedStarDTO | null {
  const star = withScoop(frame.code, starAnswerOf(frame, n, at, v, alone));
  if (!star) return null;
  // How young it is (mass codes d and e): the Bodies and Biology cells move their odds by it. A small star in a
  // replaced star's place carries its own age on the young path (shared/stellarClass.ts replacedYoungAge).
  const replaced = star.stage === "small" && (star.aged === "kind" || star.aged === "near" || star.aged === "place");
  const ageClass = systemAgeClass(addressOf(frame, n), frame.code, at, v.window, v.windows, replaced);
  return ageClass ? { ...star, ageClass } : star;
}

/** {@link starOf} before its scoop share. */
function starAnswerOf(frame: BoxelFrame, n: number, at: number, v: Verdicts, alone: boolean): PredictedStarDTO | null {
  const share = STAR_CLASS_SHARE[frame.code];
  const star = share
    ? predictArrivalStar(addressOf(frame, n), frame.code, at, v.factor ?? 1, v.window, v.windows)
    : null;
  if (!share || !star) return null;
  const sharpened = v.factor != null && share.sharpened != null;
  const classRight = sharpened ? share.sharpened! : share.right;
  const staged = STAR_STAGE_SHARE[frame.code];
  const aged = staged ? star.aged : undefined;
  const byAge = aged ? star.stage : undefined;
  // Ages from the windows the boxel can have: the share of them that give the answer, and which kind they were.
  const chance = aged ? (star.chance ?? 1) : 1;
  const told = aged
    ? { aged, ...(star.chance != null ? { chance: star.chance } : {}), ...(star.window ? { window: star.window } : {}) }
    : {};
  const sure = (right: number) => (right < STAR_CLASS_SURE ? { likely: true as const } : {});
  // Is it replaced by a small star, as some boxels do to all such stars? His scans tell when they show the stars
  // kept; when they show them replaced, the place may say it louder. Asked before the age: such a boxel replaces its
  // stars at any age (docs/boxel-star-placement-23112026.md §3l), so a star its age makes a giant or a dead one is
  // the small star there too (§3v: every such dead-by-age call was wrong, 0 of about 1,700). For the heavy stars the
  // place is its distance tables and, where the file or his scans know them, the boxels round it (§3w).
  const birthMass = Math.round(star.solarMasses * 256);
  const heavy = birthMass >= HEAVY_FROM_MASS || frame.code === "e";
  const seen = heavy ? v.swapped.heavy : v.swapped.light;
  const centre = centreOf(frame);
  const tables = replacedShare(frame.code, birthMass, centre);
  const near = heavy ? replacedSource?.share(centre, tables, alone ? Number(frame.base) : undefined) : undefined;
  const place = near ? near.share : tables;
  const replaced = seen == null ? place : seen < 0.5 ? seen : Math.max(seen, place);
  if (replaced >= REPLACED_LIKELY) {
    // Mass code e: what such boxels hold in a heavy star's place is a young T Tauri star most often (§3x).
    const young = frame.code === "e";
    const right = Math.min(0.99, replaced) * (young ? E_REPLACED_T_TAURI : 1);
    const how = seen != null ? "kind" : near?.witnesses ? "near" : "place";
    return { cls: star.cls, right, stage: young ? "tTauri" : "small", aged: how, ...sure(right) };
  }
  // A giant or a dead star by its age: that is the answer. A mass code d giant's type goes by its birth mass (carbon
  // and S-type stars among the lightest: docs/boxel-star-placement-23112026.md §3z).
  if (byAge && byAge !== "small") {
    const right = staged!.base.stage * chance;
    const types = byAge === "giant" && frame.code === "d" ? giantOdds(birthMass) : null;
    return {
      cls: star.cls,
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
    return { cls: star.cls, right, stage: byAge, ...told, ...sure(right) };
  }
  // The class, and how often the star is still itself; a young system's class is right less often (its temperature
  // roll is a later one for about one in nine). Mass codes b and c are not aged, so their young path is read here.
  const youngBC = (frame.code === "b" || frame.code === "c") && agePathName(frame.code, addressOf(frame, n)) === "young";
  const right =
    classRight * (aged === "dice" ? share.young : 1) * (youngBC ? youngClassKeep(frame.code, Math.hypot(...centre)) : 1);
  // Mass codes d and e with no age told: how often the star is still itself goes by the boxel's height and the
  // system's age path (stellarClass.ts UNAGED_ITSELF: about a quarter in the old zone, the "wall").
  const unaged = aged ? null : unagedItself(frame.code, centre[1], agePathName(frame.code, addressOf(frame, n)));
  const itself = byAge
    ? (staged!.young.itself ?? 0.5)
    : aged
      ? staged![aged === "dice" ? "young" : "base"].main * chance
      : (unaged ?? share.alive);
  const alive = itself * (1 - replaced);
  // Mass code e: the Herbig roll picked it and it is born heavy enough, so while it is alive it is a Herbig star. The
  // roll overrides the age a young system's dice give (§3z: 86 % of the picked young ones), so only a calm one's
  // chance of being dead by now counts against it.
  if (frame.code === "e" && birthMass >= E_HERBIG_FROM_MASS && herbigPicked(addressOf(frame, n), at)) {
    const living = aged === "dice" ? 1 - replaced : alive;
    const herbig = Math.round((aged === "dice" ? E_HERBIG_SHARE_YOUNG : E_HERBIG_SHARE) * living * 100) / 100;
    return {
      cls: star.cls,
      right: herbig,
      stage: "herbig",
      ...told,
      ...sure(herbig),
      odds: sortedOdds([
        { key: "AeBe", share: herbig },
        { key: star.cls, share: Math.round((living - herbig) * 100) / 100 },
      ]),
    };
  }
  // Mass codes b and c on the young path: some are still T Tauri stars, and which ones is on no roll found; how many
  // goes by the distance from Sol (stellarClass.ts YOUNG_T_TAURI: a fifth near Sol, about 1 % beyond 10,000 ly).
  // Shown as likely, with that share in its odds.
  const tTauri = youngTTauriShare(frame.code, Math.hypot(...centre));
  if (tTauri != null && tTauri >= YOUNG_T_TAURI_FROM && youngBC) {
    const stillItself = Math.min(alive, (1 - tTauri) * (1 - replaced));
    const top = Math.round(right * stillItself * 1000) / 1000;
    return {
      cls: star.cls,
      right,
      alive: Math.round(stillItself * 100) / 100,
      ...told,
      ...sure(top),
      ...(sharpened ? { sharpened: true } : {}),
      youngTTauri: true,
      odds: sortedOdds([
        { key: star.cls, share: top },
        { key: "TTS", share: tTauri * (1 - replaced) },
      ]),
    };
  }
  // Shown as predicted only when both hold for 95 %: the class, and that the star is still itself. With no age told
  // it stays likely: a path A star of e in the disc is nearly always itself, but its class from the system's own dice
  // holds for only about 85 % of them in the app's check (the rest are B stars of another birth mass).
  return {
    cls: star.cls,
    right,
    alive: Math.round(alive * 100) / 100,
    ...told,
    ...(unaged != null ? { likely: true as const } : sure(Math.min(right, alive))),
    ...(sharpened ? { sharpened: true } : {}),
  };
}

/**
 * Mass code a (owner, 2026-11-29: "only the not scoopable mark"): no class, only "not scoopable" where the star's
 * birth mass says so (shared/stellarClass.ts `notScoopableShare`). That is on each system's own dice, wherever it
 * sits, so the boxel's frame is enough: no placement needed. Catalogue stars are real stars, not rolled: left out.
 * Null when the boxel is not of mass code a, its frame is not known, or it is listed too far.
 */
function noScoopBoxel(prefix: string, upTo: number): { frame: BoxelFrame; skip: Set<number> } | null {
  if (parseBoxel(`${prefix}0`)?.massCode !== "a" || !(upTo >= 0) || upTo > PREDICT_MAX_NUMBER) return null;
  const frame = boxelFrameFor(prefix);
  return frame?.code === "a" ? { frame, skip: catalogueNumbersOf(frame.base) } : null;
}

/** The "not scoopable" mark of system `n` of a mass code a boxel; null where its birth mass gives none. */
function noScoopStar(frame: BoxelFrame, n: number): PredictedStarDTO | null {
  const right = notScoopableShare(frame.code, addressOf(frame, n));
  if (right == null) return null;
  return withScoop(frame.code, { cls: "L/T/Y", right, noScoop: true, ...(right < STAR_CLASS_SURE ? { likely: true } : {}) });
}

/** Shares rounded and sorted, none under 1 %. */
function sortedOdds(odds: StarOdds): StarOdds {
  return odds
    .map((o) => ({ key: o.key, share: Math.round(o.share * 1000) / 1000 }))
    .filter((o) => o.share >= 0.01)
    .sort((a, b) => b.share - a.share);
}

/** Odds given the stage is right (`of`): each share times how often it is. */
const scaleOdds = (odds: StarOdds, of: number): StarOdds => sortedOdds(odds.map((o) => ({ ...o, share: o.share * of })));

/** The Star type filter's key a known main star (Spansh's words, the index's, or the journal's StarType) has. */
const keyOf = (star: string): string | undefined => STAR_CLASSES[starClassIndex(star)]?.key;
const ALIVE_KEYS = new Set(["O", "B", "A", "W", "AeBe"]);
/** A mixed boxel with this share of dead calm witnesses or more is read as a dead one (forge_types14.py). */
const MIXED_DEAD_FROM = 0.6;

/**
 * What a mass code f, g or h boxel's known systems show of its age window (docs/boxel-star-placement-23112026.md
 * §3z): the main or arrival stars of its systems on path A or old, alive (O, B, A, Wolf-Rayet, Herbig, their giants),
 * dead (black hole, neutron star), both, or only other stars ("small": K, M, T Tauri …, a boxel that replaces its
 * stars, where most are T Tauri stars). "none": known systems, but only young ones; null: none known.
 */
export function windowVerdictOf(frame: BoxelFrame, known: ReadonlyMap<number, string>): WindowVerdict {
  let alive = 0;
  let dead = 0;
  let other = 0;
  for (const [n, star] of known) {
    if (!star.trim() || agePathOfAddress(addressOf(frame, n)) === "young") continue;
    const key = keyOf(star);
    if (key === "H" || key === "N") dead++;
    else if (key && ALIVE_KEYS.has(key)) alive++;
    else other++;
  }
  // Both: one window, many birth masses, and the share of dead ones tells (60 % and more: the star is dead 68-99 %).
  if (alive && dead) return dead / (alive + dead) >= MIXED_DEAD_FROM ? "mixedDead" : "mixedAlive";
  if (dead) return "dead";
  if (alive) return "alive";
  if (other) return "small";
  return known.size ? "none" : null;
}

/** A scanned star's Star type key in the self-check's words (shared/boxel.ts `BoxelStarCheckDTO.real`). */
const REAL_OF_KEY: Partial<Record<string, string>> = {
  W: "wolfRayet",
  AeBe: "herbig",
  H: "blackHole",
  N: "neutron",
  D: "whiteDwarf",
  TTS: "tTauri",
};

const STAGE_OF_KEY: Partial<Record<string, NonNullable<PredictedStarDTO["stage"]>>> = {
  W: "wolfRayet",
  AeBe: "herbig",
  H: "blackHole",
  N: "neutron",
  TTS: "tTauri",
  small: "small",
};

/** A prediction from a list of odds: the likeliest type is the answer, and how often it is right. */
function starFromOdds(odds: StarOdds, extra: Partial<PredictedStarDTO>): PredictedStarDTO | null {
  const top = odds[0];
  if (!top) return null;
  const stage = STAGE_OF_KEY[top.key];
  const cls = stage ? (odds.find((o) => o.key === "O" || o.key === "B" || o.key === "A")?.key ?? "O") : top.key;
  return {
    cls,
    right: top.share,
    ...(stage ? { stage } : {}),
    ...(top.share < STAR_CLASS_SURE ? { likely: true } : {}),
    odds,
    ...extra,
  };
}

/**
 * Mass codes f, g and h (owner, 2026-11-30: every star type a prediction): each system's odds from its own dice
 * (shared/stellarTypes.ts) and what the boxel's known systems show of its age window (`known`: system number → its
 * main star as anyone recorded it). f and g use the placement where there is one (it tells the Herbig roll); h is
 * not placed. Catalogue stars are real stars, not rolled: left out. Null for another mass code, a boxel whose frame
 * is not known, or one listed too far.
 */
function typedStarSet(
  prefix: string,
  upTo: number,
  here: { name: string; pos: Vec3 } | null,
  known: ReadonlyMap<number, string>,
): BoxelStarSet | null {
  const code = parseBoxel(`${prefix}0`)?.massCode;
  if (!code || !typedCode(code) || !(upTo >= 0) || upTo > predictMaxNumber(code)) return null;
  const placed = code === "h" ? null : boxelPositionSet(prefix, upTo, here);
  const frame = placed?.frame ?? boxelFrameFor(prefix);
  if (!frame || frame.code !== code) return null;
  const verdict = windowVerdictOf(frame, known);
  const extra: Partial<PredictedStarDTO> = {
    ageSeen:
      verdict === null || verdict === "none"
        ? "none"
        : verdict === "mixedDead" || verdict === "mixedAlive"
          ? "mixed"
          : verdict,
  };
  const skip = catalogueNumbersOf(frame.base);
  const stars = new Map<number, PredictedStarDTO>();
  for (let n = 0; n <= upTo; n++) {
    if (skip.has(n)) continue;
    const address = addressOf(frame, n);
    let star: PredictedStarDTO | null;
    if (code === "h") {
      const h = hStarOdds(address, verdict);
      const wolf = h.odds.some((o) => o.key === "W");
      star = starFromOdds(h.odds, { ...extra, ...(wolf && h.sub ? { sub: h.sub } : {}), ...(h.young ? { gone: H_YOUNG_GONE } : {}) });
    } else {
      star = starFromOdds(fgStarOdds(code, address, placed?.after?.get(n) ?? null, verdict).odds, extra);
    }
    star = withScoop(code, star);
    if (star) stars.set(n, star);
  }
  return { stars, witnesses: 0, window: null, replaced: { heavy: null, light: null } };
}

/** The last answer per placement: the table and the order ask again after every refresh. */
const memo = new WeakMap<Map<number, number>, { key: string; set: BoxelStarSet }>();

/**
 * The predicted stars of the boxel `prefix`, listed up to `upTo` (`here`: as server/boxelPositions.ts takes it).
 * `scans`: his scans of its arrival stars. Null when the boxel's stars cannot be predicted: a mass code without a
 * rule, a boxel whose kind is not known, or one listed too far. Mass code a: only the "not scoopable" marks. Mass
 * codes f to h: odds of every type, with `known` (system number → its main star as the index, a Spansh look-up or a
 * plotted route has it) and his scans telling the boxel's age window.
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
    return { stars, witnesses: 0, window: null, replaced: { heavy: null, light: null } };
  }
  const { frame, after } = boxelPositionSet(prefix, upTo, here);
  if (!frame || !after || !STAR_CLASS_SHARE[frame.code]) return null;
  const v = verdictsOf(frame, evidenceOf(frame, after, scans));
  // What his scans show of this boxel speaks for its neighbours too (server/boxelReplacedMap.ts), over the file's.
  if (v.swapped.heavy != null) replacedSource?.note(Number(frame.base), centreOf(frame), v.swapped.heavy >= 0.5);
  const key = `${v.factor}|${v.window?.width}|${v.window?.bases.join()}|${JSON.stringify(v.windows?.ranges ?? null)}|${v.swapped.heavy}|${v.swapped.light}|${replacedSource?.version() ?? ""}`;
  const had = memo.get(after);
  if (had?.key === key) return had.set;
  const stars = new Map<number, PredictedStarDTO>();
  for (const [n, at] of after) {
    const star = starOf(frame, n, at, v);
    if (star) stars.set(n, star);
  }
  const set = { stars, witnesses: v.witnesses, window: v.window, replaced: v.swapped };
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
 * The predictions checked against his own scans (plan §3 item 4: "checks itself as he flies"): for each system of
 * the boxel whose arrival star he scanned, what would have been predicted for it from his other scans in the boxel
 * (never from its own), against what the star is. Null when the boxel's stars cannot be predicted or none is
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
    for (const [n, scan] of scans) {
      if (n > upTo) continue;
      const otherScans = new Map(scans);
      otherScans.delete(n);
      const others = new Map(known);
      others.delete(n);
      const predicted = boxelStarSet(prefix, upTo, here, otherScans, others)?.stars.get(n);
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
  if (!frame || !after || !STAR_CLASS_SHARE[frame.code]) return null;
  const evidence = evidenceOf(frame, after, scans);
  for (const e of evidence) {
    const predicted = starOf(frame, e.n, e.at, verdictsOf(frame, evidence.filter((x) => x !== e)), true);
    if (!predicted) continue;
    checked++;
    const real = scannedAs(frame, e);
    if (!hitOf(predicted, real, e.scan.starType).hit) misses.push({ n: e.n, predicted, real });
  }
  return checkOf(checked, misses);
}

/**
 * One visited system checked (owner 2026-12-01, docs/plan-01122026-procgen-checks.md: "every visited star goes through
 * the procgen to check if it predicted it properly and why it showed the result it did").
 */
export interface ArrivalStarCheck {
  /** What would have been shown before he saw the star: his scan of it and its known main star left out. */
  predicted: PredictedStarDTO | null;
  /** Why there is no prediction: no rule for its mass code, or a number the prediction does not reach. */
  none?: "rule" | "far";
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
  /** What it stood on: his scans of the boxel's other arrival stars, and the other main stars known there. */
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
  const noneOf = (none: "rule" | "far"): ArrivalStarCheck => ({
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
  const limit = predictMaxNumber(code);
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
      : { ...noneOf("rule"), evidence };

  if (typedCode(code)) {
    for (const n of want) {
      const otherScans = leaveOut(scans, n);
      const others = new Map(known);
      others.delete(n);
      for (const [m, sc] of otherScans) others.set(m, sc.starType);
      const predicted = typedStarSet(prefix, upTo, null, others)?.stars.get(n) ?? null;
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
  if (!frame || !after || !STAR_CLASS_SHARE[frame.code]) {
    for (const n of want) out.set(n, noneOf("rule"));
    return out;
  }
  const all = evidenceOf(frame, after, scans);
  for (const n of want) {
    const at = after.get(n);
    if (at == null) {
      out.set(n, noneOf("rule"));
      continue;
    }
    const others = all.filter((e) => e.n !== n);
    const predicted = starOf(frame, n, at, verdictsOf(frame, others), true);
    const own = all.find((e) => e.n === n);
    const { type, from } = realOf(n);
    let realAs: string | null = null;
    if (own) realAs = scannedAs(frame, own);
    else if (type) {
      realAs = jumpClassAs(type);
      // Without the mass a K or M dwarf may be the small star in another's place: as the prediction says, it is one.
      if (predicted?.stage === "small" && SMALL_CLASSES.includes(type)) realAs = "small";
    }
    const h = predicted && realAs != null ? hitOf(predicted, realAs, own ? own.scan.starType : null) : null;
    out.set(n, judged(n, predicted, realAs, own ? "scan" : from, h?.hit ?? false, { scans: others.length, known: 0 }, h?.diceOff));
  }
  return out;
}

function checkOf(checked: number, misses: BoxelStarCheckDTO["misses"]): Omit<BoxelStarCheckDTO, "boxelId"> | null {
  if (!checked) return null;
  misses.sort((x, y) => x.n - y.n);
  return { checked, right: checked - misses.length, misses };
}
