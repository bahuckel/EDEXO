/**
 * The Boxels screen's labels, page sizes and small helpers (moved out of Boxel.tsx, audit 2026-10-22).
 */
import { ODDS_FILTER_FROM, type BoxelTableRowDTO, type PredictedStarDTO } from "@shared/boxel";
import { NOTABLE_KINDS, type NotableKind } from "@shared/notices";
import { STAR_CLASSES } from "@shared/galaxyTraits";
import { isStrArr } from "../usePersistedState";

export const NOTABLE_LABEL = Object.fromEntries(NOTABLE_KINDS.map((k) => [k.key, k.label])) as Record<
  NotableKind,
  string
>;

export const FROM_TITLE = {
  index: "From the galaxy index (EDSM / Spansh records)",
  lookup: "From Spansh (Look up)",
  route: "From a route you plotted or a system you targeted in the galaxy map: the main star's class only",
} as const;

/** A fact from the galaxy index or a Spansh look-up (not your own scan) reads dimmer, and says so on hover. */
export function fromIndex(r: BoxelTableRowDTO, text: string) {
  return r.from === "index" || r.from === "lookup" || r.from === "route" ? (
    <span className="boxel-from-index" title={FROM_TITLE[r.from]}>
      {text}
    </span>
  ) : (
    <span>{text}</span>
  );
}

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
  const [long, short] = keyText(top.key, p.sub);
  const unsure = top.share < 0.95;
  const rare = odds.slice(1).find((o) => RARE_KEYS.has(o.key) && o.share >= 0.05);
  const [rareLong, rareShort] = rare ? keyText(rare.key, p.sub) : ["", ""];
  return {
    text: `${long}${unsure ? `? ${pctText(top.share)}` : ""}${rare ? ` · ${rareLong} ${pctText(rare.share)}` : ""}`,
    short: `${short}${unsure ? "?" : ""}${rare ? ` / ${rareShort}` : ""}`,
  };
}

const AGE_SEEN_TEXT: Record<NonNullable<PredictedStarDTO["ageSeen"]>, string> = {
  alive:
    "The boxel's known systems on path A or old hold living stars, so its age window is a young one and this star should be alive too.",
  dead: "A known system of the boxel on path A or old holds a black hole or a neutron star, so its age window is an old one: its heavy stars are dead.",
  mixed: "The boxel's known systems on path A or old hold living and dead stars.",
  small:
    "The boxel's known systems on path A or old hold only small stars (K, M, T Tauri …): it replaces its stars, and what stands in their place is a T Tauri star most often.",
  none: "No known system of the boxel shows its age window, so these are the odds of every such system; a Spansh look-up of the boxel may sharpen them.",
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
  // With no settled window, the ages the windows its boxel can have give (docs/boxel-star-placement-23112026.md §3x).
  const where =
    p.window === "wide"
      ? "1,000 ly or more from the galaxy's plane, where the boxels are old,"
      : "under 1,000 ly from the galaxy's plane";
  const age =
    p.aged === "dice"
      ? "its age is on the system's own dice"
      : p.aged === "height"
        ? `its age is not known, but ${p.chance != null ? `${pct(p.chance)} % of the ages` : "every age"} a system can have ${where} give${p.chance != null ? "" : "s"} this answer`
        : `its age follows from the ages of the systems you scanned in this boxel${p.chance != null ? ` (${pct(p.chance)} % of the ages they leave give this answer)` : ""}`;
  if (p.noScoop) {
    // 99.7 % would round to "100 %": one decimal from 99 % up.
    const share = p.right >= 0.99 && p.right < 1 ? (Math.floor(p.right * 1000) / 10).toFixed(1) : String(pct(p.right));
    return {
      text: `not scoopable${mark}`,
      short: `no scoop${mark}`,
      title: [
        `${how} from the system's address, not seen by anyone: not a star to scoop.`,
        "A brown dwarf (L, T or Y) most often, now and then a T Tauri star; which one the address does not tell.",
        `Right for about ${share} % of such answers.`,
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
        wolf && p.sub ? `A Wolf-Rayet star born this heavy is a ${p.sub} most often.` : "",
        wolf ? "What makes one a Wolf-Rayet and not the same star a little later (an O or B star) is on no roll found." : "",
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
        ? "Its own roll picks it for a young star, whatever age its dice give otherwise, and it is born heavy enough for a Herbig one"
        : p.aged === "kind"
        ? `In this boxel stars this heavy are replaced${by}, as your scans here show${tail}`
        : p.aged === "near"
          ? `The boxels round this one replace stars this heavy${by}, as scans there show (other commanders' or yours), and such boxels come in regions${tail}`
          : p.aged === "place"
            ? `This close to Sol or to the galaxy's centre stars this heavy are replaced${by}${tail}`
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
    text: `${p.cls}${mark}`,
    short: `${p.cls}${mark}`,
    title: [
      `${how} from the system's address, not seen by anyone: class ${p.cls}${p.aged ? "" : " if the star is still on the main sequence"}.`,
      `Right for about ${pct(p.right)} % of such stars${p.sharpened ? ", sharpened by an arrival star you scanned in this boxel" : ""}.`,
      p.likely ? "Scan one arrival star of this boxel and the rest of it gets sharper." : "",
      p.aged
        ? `The star should still be itself: ${age} (right for about ${pct(alive)} %).`
        : `About ${Math.max(1, pct(1 - alive))} % of this mass code's arrival stars are something else by now (a dead star, a giant, a T Tauri star, a small star in its place).`,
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

const STAR_RANK = new Map(STAR_CLASSES.map((c, i) => [c.key, i]));

/**
 * The Main star column's sort: classes in spectral order (O, B, A … Y, then T Tauri, Herbig, Wolf-Rayet, carbon,
 * white dwarfs, neutron stars, black holes, giants), a recorded star by its subclass, a predicted one ("≈") after the
 * recorded ones of its class, likely ones last. A small star in another's place sorts with the M dwarfs, a "not
 * scoopable" mark (a brown dwarf most often) with the T dwarfs. Null: nothing recorded or predicted.
 */
export function mainStarSortKey(r: BoxelTableRowDTO): number | null {
  if (r.mainStar) {
    const i = STAR_RANK.get(r.starClasses[0] ?? "");
    if (i == null) return STAR_CLASSES.length * 100;
    const sub = /^[A-Za-z]+(\d)/.exec(r.mainStar)?.[1];
    return i * 100 + (sub ? Number(sub) : 0);
  }
  const p = r.predictedStar;
  if (!p) return null;
  // With odds, the likeliest type, the surer ones of it first.
  const top = p.odds?.[0];
  const key = p.noScoop ? "T" : p.stage === "small" ? "M" : top ? top.key : (predictedStarKeys(p)[0] ?? "");
  const i = STAR_RANK.get(key) ?? STAR_CLASSES.length;
  return i * 100 + 50 + (top ? Math.round((1 - top.share) * 40) : p.likely ? 10 : 0);
}

/** A scanned star in the words of the check (shared/boxel.ts `BoxelStarCheckDTO.real`). */
export const scannedStarText = (real: string): string =>
  (
    ({
      small: "a small star in its place",
      giant: "a giant",
      whiteDwarf: "a white dwarf",
      neutron: "a neutron star",
      blackHole: "a black hole",
      tTauri: "a T Tauri star",
      herbig: "a Herbig star",
      wolfRayet: "a Wolf-Rayet star",
      other: "another kind of star",
    }) as Record<string, string>
  )[real] ?? `class ${real}`;

/** Previous boxels drawn at once: a long log holds thousands. */
export const PREV_PAGE = 60;
export const PREV_RANGES: { days: number; label: string }[] = [
  { days: 1, label: "24h" },
  { days: 7, label: "7d" },
  { days: 30, label: "30d" },
  { days: 90, label: "90d" },
  { days: 365, label: "365d" },
  { days: 0, label: "All" },
];
export const STAR_LABEL = Object.fromEntries(STAR_CLASSES.map((c) => [c.key, c.label])) as Record<string, string>;

export type SideTab = "saved" | "explored" | "history";

/** Other stars listed in a row before "+N more". */
export const OTHER_STARS_SHOWN = 2;

export const isIncluded = (v: unknown): v is string[] | null => v === null || isStrArr(v);
export const json = { "Content-Type": "application/json" };
