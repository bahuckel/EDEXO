/**
 * The body pane's expected-value hover text (BodyPane.tsx glance bar).
 */
import type { TriageRow } from "@shared/systemTriage";
import { fmtCrShort } from "@shared/format";

/** The glance bar's expected-value hover: what the number is, and whether a DSS would settle most of it. */
export function expectedValueTitle(row: TriageRow, mapped: boolean): string {
  const scored = row.candidates.filter((c) => c.probability != null).length;
  const lines = [
    `Expected value ≈ ${fmtCrShort(row.expectedCredits)} CR: each listed species' chance here × its price` +
      (row.multiplier === 5 ? " × 5 for first footfall" : "") +
      `, added up over ${scored} of ${row.candidates.length} listed species.`,
    "What the body is likely worth; the price range beside it is the best and worst case.",
  ];
  if (row.coverage < 1) lines.push(`${row.candidates.length - scored} listed species have no chance yet and add nothing.`);
  if (row.risk.mapFirst && !mapped && row.risk.topSpecies) {
    lines.push(
      `${Math.round(row.risk.concentration * 100)} % of it rests on ${row.risk.topSpecies}, which is less likely than not: ` +
        "a DSS shows whether its genus is there before you land.",
    );
  } else if (!mapped) {
    lines.push("A DSS names the genera and narrows this.");
  }
  return lines.join("\n");
}
