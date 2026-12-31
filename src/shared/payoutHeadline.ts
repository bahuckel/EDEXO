import type { ExoPayoutRangeDTO } from "./types.js";
import { footfallCertainty, type FootfallCertainty } from "./footfallValue.js";

/**
 * One price, the right one.
 *
 * The ×1 band and the ×5 band side by side on every body said nothing. The journal
 * usually knows which applies (`footfallCertainty`): when it does, only that figure is the price;
 * when it does not, the list price is the price and the ×5 is one small line underneath, worded as
 * the conditional it is. Nothing is lost — the detail modal keeps the full per-species table.
 */
export function payoutHeadline(pr: ExoPayoutRangeDTO): {
  certainty: FootfallCertainty;
  mult: 1 | 5;
  min: number;
  max: number;
  /** Tracked-uppercase tag beside the price. */
  tag: string;
  /** The conditional line under the price when the answer is unknown; null otherwise. */
  alt: { label: string; min: number; max: number } | null;
} {
  const certainty = footfallCertainty({
    journalWasFootfalled: pr.journalWasFootfalled,
    commanderFirstFootfall: pr.commanderFirstFootfall,
  });
  const minList = pr.minTotalSpecies.reduce((s, r) => s + r.listCredits, 0);
  const maxList = pr.maxTotalSpecies.reduce((s, r) => s + r.listCredits, 0);
  if (certainty === "unwalked") {
    return { certainty, mult: 5, min: minList * 5, max: maxList * 5, tag: "×5 first footfall", alt: null };
  }
  if (certainty === "walked") {
    return { certainty, mult: 1, min: minList, max: maxList, tag: "×1 footfalled", alt: null };
  }
  return {
    certainty,
    mult: 1,
    min: minList,
    max: maxList,
    tag: "×1 list · footfall unknown",
    alt: { label: "if first footfall ×5", min: minList * 5, max: maxList * 5 },
  };
}
