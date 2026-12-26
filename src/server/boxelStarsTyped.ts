/**
 * Mass codes f to h: the odds of every star type (split out of server/boxelStars.ts: the file
 * was back over 800 lines). What the boxel's known main stars show of its age window ({@link windowVerdictOf}), each
 * system's odds from it and its own dice ({@link typedStarSet}), and the words both the table and the self-check use.
 */
import { parseBoxel, type PredictedStarDTO } from "../shared/boxel.js";
import type { BoxelFrame } from "../shared/stellarPlacement.js";
import type { Vec3 } from "../shared/boxelOrder.js";
import { withScoop } from "../shared/scoopShare.js";
import { STAR_CLASS_SURE } from "../shared/stellarClass.js";
import { agePathOfAddress, fgStarOdds, hStarOdds, typedCode, typedStarGap, type StarOdds, type WindowVerdict } from "../shared/stellarTypes.js";
import { STAR_CLASSES, starClassIndex } from "../shared/galaxyTraits.js";
import { boxelFrameFor, boxelPositionSet, frameInBubble, PREDICT_MAX_NUMBER, unpredictedNumbersOf, type BoxelPositionSet } from "./boxelPositions.js";
import type { BoxelStarSet } from "./boxelStars.js";
import { hVerdictOfKind } from "./hBoxels.js";

const addressOf = (frame: BoxelFrame, n: number) => frame.base | (BigInt(n) << frame.shift);

/** Shares rounded and sorted, none under 1 %. */
export function sortedOdds(odds: StarOdds): StarOdds {
  return odds
    .map((o) => ({ key: o.key, share: Math.round(o.share * 1000) / 1000 }))
    .filter((o) => o.share >= 0.01)
    .sort((a, b) => b.share - a.share);
}

/** Odds given the stage is right (`of`): each share times how often it is. */
export const scaleOdds = (odds: StarOdds, of: number): StarOdds => sortedOdds(odds.map((o) => ({ ...o, share: o.share * of })));

/** The Star type filter's key a known main star (Spansh's words, the index's, or the journal's StarType) has. */
export const keyOf = (star: string): string | undefined => STAR_CLASSES[starClassIndex(star)]?.key;
const ALIVE_KEYS = new Set(["O", "B", "A", "W", "AeBe"]);
/** A mixed boxel with this share of dead calm witnesses or more is read as a dead one (forge_types14.py). */
const MIXED_DEAD_FROM = 0.6;

/**
 * What a mass code f, g or h boxel's known systems show of its age window (boxel-star-placement-23112026
 * §3z): the main or arrival stars of its systems on path A or old, alive (O, B, A, Wolf-Rayet, Herbig, their giants),
 * dead (black hole, neutron star), both, or only other stars ("small": K, M, T Tauri …, a boxel that replaces its
 * stars, where most are T Tauri stars). "none": known systems, but only young ones; null: none known. A star the void
 * cross replaces (shared/heavyStarGap.ts) says nothing of the boxel's age: left out.
 */
export function windowVerdictOf(frame: BoxelFrame, known: ReadonlyMap<number, string>): WindowVerdict {
  let alive = 0;
  let dead = 0;
  let other = 0;
  for (const [n, star] of known) {
    const address = addressOf(frame, n);
    if (!star.trim() || agePathOfAddress(address) === "young") continue;
    if (typedCode(frame.code) && typedStarGap(frame.code, address)) continue;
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

/** The share of T Tauri stars among a void cross boxel's known replaced stars (shared/heavyStarGap.ts); null: none known. */
export function gapSeenOf(frame: BoxelFrame, known: ReadonlyMap<number, string>): number | null {
  if (!typedCode(frame.code)) return null;
  let n = 0;
  let tTauri = 0;
  for (const [i, star] of known) {
    const key = keyOf(star);
    if (!key || !typedStarGap(frame.code, addressOf(frame, i))) continue;
    n++;
    if (key === "TTS") tTauri++;
  }
  return n ? tTauri / n : null;
}

/** A scanned star's Star type key in the self-check's words (shared/boxel.ts `BoxelStarCheckDTO.real`). */
export const REAL_OF_KEY: Partial<Record<string, string>> = {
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
 * main star as anyone recorded it). They use the placement where there is one: it tells the Herbig roll, and in h the
 * boxel's age too, for which a system's place is a surer sign than its star. Catalogue stars are real stars, not rolled: left out. Null for another mass code, a boxel whose frame
 * is not known, or one listed too far.
 */
export function typedStarSet(
  prefix: string,
  upTo: number,
  here: { name: string; pos: Vec3 } | null,
  known: ReadonlyMap<number, string>,
  /**
   * The self-checks (review R2): `only` predicts that one system instead of every one up to `upTo` (each system's odds
   * stand on the boxel's verdict and its own dice, not on the others'), and `placed` is the placement made once.
   */
  part?: { only: number; placed: BoxelPositionSet | null },
): BoxelStarSet | null {
  const code = parseBoxel(`${prefix}0`)?.massCode;
  if (!code || !typedCode(code) || !(upTo >= 0) || upTo > PREDICT_MAX_NUMBER) return null;
  const placed = part ? part.placed : boxelPositionSet(prefix, upTo, here);
  const frame = placed?.frame ?? boxelFrameFor(prefix);
  if (!frame || frame.code !== code || frameInBubble(frame)) return null;
  const verdict = (code === "h" ? hVerdictOfKind(placed?.kind) : null) ?? windowVerdictOf(frame, known);
  const gapSeen = gapSeenOf(frame, known);
  const extra: Partial<PredictedStarDTO> = {
    ageSeen:
      verdict === null || verdict === "none"
        ? "none"
        : verdict === "mixedDead" || verdict === "mixedAlive"
          ? "mixed"
          : verdict,
  };
  const skip = unpredictedNumbersOf(frame.base);
  const stars = new Map<number, PredictedStarDTO>();
  const from = part ? part.only : 0;
  const to = part ? Math.min(part.only, upTo) : upTo;
  for (let n = from; n <= to; n++) {
    if (skip.has(n)) continue;
    const address = addressOf(frame, n);
    let star: PredictedStarDTO | null;
    if (code === "h") {
      const h = hStarOdds(address, verdict, gapSeen, placed?.after?.get(n) ?? null);
      star = starFromOdds(h.odds, {
        ...extra,
        ...(h.gap ? { ageSeen: "gap" as const } : {}),
        ...(h.odds.some((o) => o.key === "W") && h.sub ? { sub: h.sub } : {}),
        ...(h.gone >= 0.01 ? { gone: h.gone } : {}),
      });
    } else {
      const fg = fgStarOdds(code, address, placed?.after?.get(n) ?? null, verdict, gapSeen);
      star = starFromOdds(fg.odds, fg.gap ? { ...extra, ageSeen: "gap" } : extra);
    }
    star = withScoop(code, star);
    if (star) stars.set(n, star);
  }
  return { stars, witnesses: 0, factor: null, window: null, replaced: { heavy: null, light: null } };
}
