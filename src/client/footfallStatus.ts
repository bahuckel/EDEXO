/** A body's first-footfall status in a word, its colour and what it means: the Advanced look's tile and the Simple look's cards. */
import type { ExoPayoutRangeDTO } from "@shared/types";

export interface FootfallStatus {
  word: string;
  tone: "yours" | "open" | "unknown" | "other";
  hint: string;
}

type Known = Pick<ExoPayoutRangeDTO, "journalWasFootfalled" | "commanderFirstFootfall"> &
  Partial<Pick<ExoPayoutRangeDTO, "noFootfallSystemKind" | "footfallSeenLabel">>;

const SETTLED: Record<NonNullable<ExoPayoutRangeDTO["noFootfallSystemKind"]>, { word: string; hint: string }> = {
  bubble: {
    word: "BUBBLE",
    hint: "A system Frontier populated: its planets were walked long ago, so no first-footfall bonus is paid here.",
  },
  colony: { word: "COLONY", hint: "A player colony: no first-footfall bonus is paid in populated systems." },
  colonising: {
    word: "COLONISING",
    hint: "Being colonised: builders have been on the ground, so no first-footfall bonus is expected here.",
  },
  facility: {
    word: "FACILITY",
    hint: "No residents, but something runs here (security or a controlling faction, e.g. a detention centre): no first-footfall bonus expected.",
  },
};

export function footfallStatus(f: Known): FootfallStatus {
  if (f.commanderFirstFootfall) {
    return {
      // ⬢ first footfall (a body), ◆ first discovery (the system): one glyph each.
      word: "⬢ YOURS",
      tone: "yours",
      hint: "Your commander is flagged for first-footfall organic bonus here (disembark / journal).",
    };
  }
  if (f.noFootfallSystemKind) return { ...SETTLED[f.noFootfallSystemKind], tone: "other" };
  if (f.journalWasFootfalled === true) {
    return {
      word: "OTHER CMDR",
      tone: "other",
      hint: "Journal reports footfall; organics still pay ×1 until your run qualifies for the organic bonus where applicable.",
    };
  }
  if (f.journalWasFootfalled !== false) {
    // No word either way: never shown as an opportunity (shared/footfallValue.ts), as the "×1 ?" beside a price.
    return { word: "OPEN ?", tone: "unknown", hint: "Not known whether somebody has landed here: a detailed scan of the body says." };
  }
  // A `false` is a claim about a moment, and it only ever gets staler: say when it was observed.
  const seen = f.footfallSeenLabel ? ` (${f.footfallSeenLabel})` : "";
  return { word: "OPEN", tone: "open", hint: `Not footfalled as of the last detailed scan${seen} — the bonus was intact then.` };
}
