/**
 * The Boxels screen's labels, page sizes and small helpers (moved out of Boxel.tsx, audit 2026-10-22).
 */
import { lookupSourceName } from "@shared/lookupSource";
import type { BoxelTableRowDTO } from "@shared/boxel";
import { predictedStarKeys } from "@shared/predictedStarWords";
import { NOTABLE_KINDS, type NotableKind } from "@shared/notices";
import { STAR_CLASSES } from "@shared/galaxyTraits";
import { isStrArr } from "../usePersistedState";

// The words of a predicted star live in shared code now (the server writes them into the procgen check file).
export { oddsText, predictedClassText, predictedStarKeys, predictedStarLabel } from "@shared/predictedStarWords";

export const NOTABLE_LABEL = Object.fromEntries(NOTABLE_KINDS.map((k) => [k.key, k.label])) as Record<
  NotableKind,
  string
>;

export const FROM_TITLE = {
  index: "From the galaxy index (EDSM / Spansh records)",
  lookup: "From Spansh (Look up)",
  route: "From a route you plotted or a system you targeted in the galaxy map: the main star's class only",
} as const;

/** Who a row's look-up asked (owner 2026-12-10: "Lookups should show EDEXO-API"). */
export function lookupName(r: Pick<BoxelTableRowDTO, "lookupFrom">): string {
  return lookupSourceName(r.lookupFrom);
}

/** A fact from the galaxy index or a look-up (not your own scan) reads dimmer, and says so on hover. */
export function fromIndex(r: BoxelTableRowDTO, text: string) {
  return r.from === "index" || r.from === "lookup" || r.from === "route" ? (
    <span className="boxel-from-index" title={r.from === "lookup" ? `From ${lookupName(r)} (Look up)` : FROM_TITLE[r.from]}>
      {text}
    </span>
  ) : (
    <span>{text}</span>
  );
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
