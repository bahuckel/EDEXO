/**
 * The name a look-up's source goes by on screen (owner 2026-12-10: "Lookups should show EDEXO-API"): EDEXO-API while
 * it answers (server/lookupPolicy.ts), else Spansh or EDSM.
 */
export type LookupSource = "edexo-api" | "spansh" | "edsm";

export function lookupSourceName(s: LookupSource | null | undefined): string {
  return s === "edexo-api" ? "EDEXO-API" : s === "edsm" ? "EDSM" : "Spansh";
}

/** Who look-ups go to now, from the snapshot's `lookups` (absent: Spansh, as before EDEXO-API). */
export function primaryLookupName(lookups: { primary: "edexo-api" | "spansh" } | null | undefined): string {
  return lookupSourceName(lookups?.primary);
}
