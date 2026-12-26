/**
 * A predicted arrival star in words (moved out of client/boxel/boxelLabels.tsx, 2026-12-01): the Boxels cell, its
 * order-line short form and its hover text, the Star type filter keys it answers to. Shared so the server writes the
 * same words into the procgen check file (server/procgenChecks.ts) and the galaxy map shows them
 * (plan-01122026-procgen-checks).
 */
import { ODDS_FILTER_FROM, type PredictedStarDTO } from "./boxel.js";
import { SCOOP_NOT, SCOOP_SURE } from "./scoopShare.js";

const STAGE_TEXT = {
  small: ["small star", "small", "a small star in the place of the one the system was born with (a K, M or L dwarf, most often)"],
  giant: ["giant", "giant", "a giant: the star has left the main sequence"],
  whiteDwarf: ["white dwarf", "WD", "a white dwarf"],
  neutron: ["neutron star", "N", "a neutron star"],
  collapsed: ["neutron star or black hole", "N / BH", "a neutron star, or a black hole (about one in nine)"],
  tTauri: ["T Tauri star", "TTS", "a T Tauri star, a young star not yet on the main sequence, in the place of the one the system was born with"],
  herbig: ["Herbig Ae/Be", "AeBe", "a Herbig Ae/Be star, a young heavy star not yet on the main sequence (its own roll picks it)"],
  wolfRayet: ["Wolf-Rayet", "WR", "a Wolf-Rayet star"],
  blackHole: ["black hole", "BH", "a black hole"],
} as const;

/** A Star type filter key in the words of a prediction: long (the cell) and short (the order line). */
const KEY_TEXT: Record<string, [string, string]> = {
  W: ["Wolf-Rayet", "WR"],
  AeBe: ["Herbig Ae/Be", "AeBe"],
  C: ["carbon / S-type", "C/S"],
  H: ["black hole", "BH"],
  N: ["neutron star", "N"],
  TTS: ["T Tauri star", "TTS"],
  SG: ["giant", "giant"],
  D: ["white dwarf", "WD"],
  small: ["small star", "small"],
};
/** Types worth naming in the cell even when they are not the likeliest (owner 2026-11-30: the rare ones). */
const RARE_KEYS = new Set(["W", "AeBe", "C"]);
const keyText = (key: string, sub?: string): [string, string] => {
  if (key === "W" && sub) return [`Wolf-Rayet (${sub})`, `WR ${sub}`];
  if (key === "C" && sub && /^C/.test(sub)) return [`carbon star (${sub})`, sub];
  if (key === "SG" && sub && /giant/.test(sub)) return [sub, sub];
  return KEY_TEXT[key] ?? [key, key];
};
const pctText = (share: number) => `${Math.max(1, Math.round(share * 100))} %`;

/** A share as a whole per cent; from 99 on with its first decimal, so 99.7 is not told as 100. */
const pctFine = (share: number): string =>
  share >= 0.99 && share < 1 ? (Math.floor(share * 1000) / 10).toFixed(1) : String(Math.round(share * 100));
/** The class with its digit where that is told: "G2". */
export const predictedClassText = (p: PredictedStarDTO): string => `${p.cls}${p.digit ?? ""}`;

/** A kind of the check file's score (procgenChecks.ts ProcgenKindScore) as a heading: "Black hole", "K star". */
export function predictedKindLabel(kind: string): string {
  const t = kind in STAGE_TEXT ? STAGE_TEXT[kind as keyof typeof STAGE_TEXT][0] : kind === "L/T/Y" ? "brown dwarf (L, T, Y)" : `${kind} star`;
  return t.charAt(0).toUpperCase() + t.slice(1);
}

/** The odds a prediction stands on, in words: "Wolf-Rayet (WO) 61 %, B 20 %, O 15 %". */
export function oddsText(p: PredictedStarDTO): string {
  return (p.odds ?? []).map((o) => `${keyText(o.key, p.sub)[0]} ${pctText(o.share)}`).join(", ");
}

/**
 * The cell and order-line words of a prediction with odds: the likeliest type, with "?" and its share while it is
 * under 95 %, and a rare type (Wolf-Rayet, Herbig, carbon) that is not the likeliest but holds 5 % or more.
 */
function oddsCell(p: PredictedStarDTO): { text: string; short: string } {
  const odds = p.odds!;
  const top = odds[0]!;
  const [long, short] = top.key === p.cls ? [predictedClassText(p), predictedClassText(p)] : keyText(top.key, p.sub);
  const unsure = top.share < 0.95;
  // A young b / c star names its T Tauri share too (owner 2026-12-01: "M? 94 % · T Tauri 6 %").
  const rare = odds.slice(1).find((o) => (RARE_KEYS.has(o.key) || (p.youngTTauri && o.key === "TTS")) && o.share >= 0.05);
  const [rareLong, rareShort] = rare ? keyText(rare.key, p.sub) : ["", ""];
  return {
    text: `${long}${unsure ? `? ${pctText(top.share)}` : ""}${rare ? ` · ${rareLong} ${pctText(rare.share)}` : ""}`,
    short: `${short}${unsure ? "?" : ""}${rare ? ` / ${rareShort}` : ""}`,
  };
}

const AGE_SEEN_TEXT: Record<NonNullable<PredictedStarDTO["ageSeen"]>, string> = {
  alive: "The boxel's age window is a young one, as its known systems or its place in the galaxy show, so this star should be alive too.",
  dead: "The boxel's age window is an old one, as its known systems show: its heavy stars are dead, all but the ones that are young by their own dice.",
  mixed: "The boxel's known systems on path A or old hold living and dead stars.",
  small:
    "The boxel's known systems on path A or old hold only small stars (K, M, T Tauri …): it replaces its stars, and what stands in their place is a T Tauri star most often.",
  gap: "It is in the void cross, where the game puts a small star in the place of one born this heavy.",
  none: "No known system of the boxel shows its age window, so these are the odds of every such system; a Spansh look-up of the boxel may sharpen them.",
};

const HERBIG_WHY =
  "It is born heavy enough for one, and it stays one while its system is under 100 million years old";

/** What a boxel's age window stands on ({@link PredictedStarDTO.agedBy}). */
const AGED_BY_TEXT: Record<NonNullable<PredictedStarDTO["agedBy"]> | "scans", string> = {
  scans: "the ages of the systems you scanned in this boxel",
  ages: "the ages of the systems commanders scanned in this boxel",
  types: "what is known of this boxel's other stars",
};
/** Whose stars showed the boxel's metallicity ({@link PredictedStarDTO.sharpened}). */
const SHARPENED_TEXT: Record<NonNullable<PredictedStarDTO["sharpened"]>, string> = {
  scans: "read with this boxel's metallicity, from an arrival star you scanned in it",
  others: "read with this boxel's metallicity, from arrival stars other commanders scanned in it",
};

/**
 * A star nobody has recorded, as its system's address predicts it (shared/stellarClass.ts; owner, 2026-11-24: "show
 * threshold and mark predicted"): the class, or what the system's age has made of the star, with a "?" while it is
 * only likely; a short form for the order line; and what the prediction stands on.
 */
export function predictedStarLabel(p: PredictedStarDTO): { text: string; short: string; title: string } {
  const pct = (share: number) => Math.round(share * 100);
  const mark = p.likely ? "?" : "";
  const how = p.likely ? "Likely" : "Predicted";
  // With no settled window, the ages the windows its boxel can have give (boxel-star-placement-23112026 §3x).
  const where =
    p.window === "wide"
      ? "1,000 ly or more from the galaxy's plane, where the boxels are old,"
      : "under 1,000 ly from the galaxy's plane";
  const age =
    p.aged === "dice"
      ? "its age is on the system's own dice"
      : p.aged === "height"
        ? `its age is not known, but ${p.chance != null ? `${pct(p.chance)} % of the ages` : "every age"} a system can have ${where} give${p.chance != null ? "" : "s"} this answer`
        : `its age follows from ${AGED_BY_TEXT[p.agedBy ?? "scans"]}${p.chance != null ? ` (${pct(p.chance)} % of the ages they leave give this answer)` : ""}`;
  if (p.noScoop) {
    return {
      text: `not scoopable${mark}`,
      short: `no scoop${mark}`,
      title: [
        `${how} from the system's address, not seen by anyone: not a star to scoop.`,
        "A brown dwarf (L, T or Y) most often, now and then a T Tauri star; which one the address does not tell.",
        `Right for about ${pctFine(p.right)} % of such answers.`,
        p.likely ? "Born near the mass of an M dwarf: about one in eight is one, and that can be scooped." : "",
      ]
        .filter(Boolean)
        .join(" "),
    };
  }
  // Odds with no age told (mass codes f to h, or a Herbig star whose age is not known): what stars like it are.
  if (p.odds?.length && p.aged == null) {
    const cell = oddsCell(p);
    const wolf = p.odds.some((o) => o.key === "W");
    return {
      ...cell,
      title: [
        `${how} from the system's address, not seen by anyone.`,
        `What stars with its dice are, as measured: ${oddsText(p)}.`,
        p.stage === "herbig" ? `${HERBIG_WHY}.` : "",
        wolf && p.sub ? `A Wolf-Rayet star born this heavy is a ${p.sub} most often.` : "",
        p.youngTTauri
          ? "Some such stars are still T Tauri stars (under 212 million years old), and which ones is on no roll found, so it is told as a share: it goes by the distance from Sol and to the nearest nebula (about a fifth of young systems near Sol, 1 % beyond 10,000 ly; next to a nebula more, even where the system's dice say it is not young)."
          : "",
        p.ageSeen ? AGE_SEEN_TEXT[p.ageSeen] : "",
        p.gone
          ? `About one in ${Math.round(1 / p.gone)} such numbers is no system at all: the game lists it but leaves the system out.`
          : "",
      ]
        .filter(Boolean)
        .join(" "),
    };
  }
  if (p.stage) {
    const [text, short, what] = STAGE_TEXT[p.stage];
    // Replaced by small stars; in mass code e mostly by young T Tauri stars.
    const by = p.stage === "tTauri" ? "" : " by small ones";
    const tail =
      p.stage === "tTauri" ? "; in mass code e what takes their place is a young T Tauri star, most often" : "";
    const why =
      p.stage === "herbig"
        ? HERBIG_WHY
        : p.aged === "kind"
        ? `In this boxel stars this heavy are replaced${by}, as your scans here show${tail}`
        : p.aged === "near"
          ? `The boxels round this one replace stars this heavy${by}, as scans there show (other commanders' or yours), and such boxels come in regions${tail}`
          : p.aged === "place"
            ? `This close to Sol or to the galaxy's centre stars this heavy are replaced${by}${tail}`
            : p.aged === "cross"
              ? `In the void cross stars this heavy are replaced${by}${tail}`
            : `The system is old enough for it: ${age}`;
    const types = p.odds?.length
      ? p.stage === "giant"
        ? ` Which giant goes by its birth mass: ${oddsText(p)} (carbon and S-type: CN, CJ, S, MS).`
        : ` What stars like it are: ${oddsText(p)}.`
      : "";
    return {
      ...(p.odds?.length ? oddsCell(p) : { text: `${text}${mark}`, short: `${short}${mark}` }),
      title: `${how} from the system's address, not seen by anyone: ${what}. ${why}. Right for about ${pct(p.right)} % of such answers.${types}`,
    };
  }
  const alive = p.alive ?? 1;
  return {
    ...(p.odds?.length ? oddsCell(p) : { text: `${predictedClassText(p)}${mark}`, short: `${predictedClassText(p)}${mark}` }),
    title: [
      `${how} from the system's address, not seen by anyone: class ${predictedClassText(p)}${p.aged ? "" : " if the star is still on the main sequence"}.`,
      `${p.cls} is right for about ${pctFine(p.right)} % of such stars${p.sharpened ? `, ${SHARPENED_TEXT[p.sharpened]}` : ""}.`,
      p.digit != null
        ? `The ${p.digit} is how hot it is within its class (0 the hottest, 9 the coolest), right for about ${pct(p.digitRight ?? 0)} %.`
        : "",
      p.likely && !p.sharpened ? "Scan one arrival star of this boxel and the rest of it gets sharper." : "",
      p.aged
        ? `The star should still be itself: ${age} (right for about ${pct(alive)} %).`
        : p.odds?.length
          ? ""
          : `About ${Math.max(1, pct(1 - alive))} % of arrival stars like this one are something else by now (a dead star, a giant, a T Tauri star, a small star in its place).`,
      p.odds?.length ? `What stars like it are: ${oddsText(p)}.` : "",
    ]
      .filter(Boolean)
      .join(" "),
  };
}

/**
 * The Star type filter's keys (STAR_CLASSES) a predicted star answers to: its class while it is itself, or what its
 * age has made of it. A small star in another's place names no class (a K, M or L dwarf, which one is not told): it
 * answers to "small" only; a "not scoopable" mark (mass code a) names none either, and answers to "scoop".
 */
export function predictedStarKeys(p: PredictedStarDTO): string[] {
  if (p.noScoop) return [];
  const own = ((): string[] => {
    switch (p.stage) {
      case "giant":
        return ["SG"];
      case "whiteDwarf":
        return ["D"];
      case "neutron":
        return ["N"];
      case "collapsed":
        return ["N", "H"];
      case "tTauri":
        return ["TTS"];
      case "herbig":
        return ["AeBe"];
      case "wolfRayet":
        return ["W"];
      case "blackHole":
        return ["H"];
      case "small":
        return [];
      default:
        return [p.cls];
    }
  })();
  // And every type its odds give 5 % or more (owner 2026-11-30: "everything should be a filter for predictions").
  const more = (p.odds ?? []).filter((o) => o.share >= ODDS_FILTER_FROM).map((o) => o.key);
  return [...new Set([...own, ...more])];
}

/** The share a prediction gives a Star type filter key: its odds' share, else its own answer's. */
export function predictedShareOf(p: PredictedStarDTO, key: string): number {
  const o = p.odds?.find((x) => x.key === key);
  if (o) return o.share;
  return predictedStarKeys(p).includes(key) ? p.right : 0;
}

/**
 * The scoop mark of a predicted star (shared/scoopShare.ts; plan-01122026-queue item 2): scoopable from 90 %,
 * likely scoopable from half, likely not under half, not scoopable under 10 %; `text` for the CSV. Null where no
 * share is told.
 */
export type ScoopMarkKind = "fuel" | "fuel-likely" | "none-likely" | "none";
export function scoopMark(p: PredictedStarDTO): { kind: ScoopMarkKind; text: string; title: string } | null {
  if (p.scoop == null) return null;
  const pc = Math.round(p.scoop * 100);
  const kind: ScoopMarkKind =
    p.scoop >= SCOOP_SURE ? "fuel" : p.scoop >= 0.5 ? "fuel-likely" : p.scoop >= SCOOP_NOT ? "none-likely" : "none";
  const head = { fuel: "Scoopable", "fuel-likely": "Likely scoopable", "none-likely": "Likely not scoopable", none: "Not scoopable" }[kind];
  const share = pc >= 100 ? "nearly all" : pc <= 0 ? "almost none" : `about ${pc} %`;
  return {
    kind,
    text: `scoop ${pc} %`,
    title: `${head}: ${share} of arrival stars predicted like this one can be scooped (O, B, A, F, G, K and M stars, giants too), as measured on stars commanders scanned.`,
  };
}
