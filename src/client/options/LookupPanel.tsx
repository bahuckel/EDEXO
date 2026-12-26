/**
 * Where EDEXO looks systems up, as Options › Online data ticks it: EDEXO-API, and Spansh with EDSM. One of the two stays
 * on. The server keeps it as one choice of three (/api/settings/lookup-mode).
 */
import type { AppSnapshot } from "@shared/types";

export type LookupMode = "api-then-others" | "api-only" | "others-only";

/** What is ticked under a choice. */
export function asked(mode: LookupMode): { api: boolean; others: boolean } {
  return { api: mode !== "others-only", others: mode !== "api-only" };
}

/** The choice two ticks make; null when both would be off. */
export function modeOf(api: boolean, others: boolean): LookupMode | null {
  if (api) return others ? "api-then-others" : "api-only";
  return others ? "others-only" : null;
}

const FRONT_WORDS: Record<string, string> = {
  systems: "systems",
  bodies: "bodies",
  names: "names",
  boxels: "boxels",
  species: "logged species",
  known: "who has been there",
  hotspots: "ring hotspots",
  markets: "markets",
  ages: "star ages",
  honk: "honk body counts",
};

/** What EDEXO-API still lacks, in a line; null when nothing, or when it is not asked. */
export function frontsLine(lookups: AppSnapshot["lookups"], down: boolean): string | null {
  const mode = lookups?.mode ?? "api-then-others";
  if (down || mode === "others-only" || !lookups?.fronts) return null;
  const by = (state: string) =>
    Object.entries(lookups.fronts ?? {})
      .filter(([, s]) => s === state)
      .map(([f]) => FRONT_WORDS[f] ?? f);
  const thin = by("thin");
  const off = by("off");
  const parts = [
    thin.length ? `Still filling: ${thin.join(", ")}${mode === "api-then-others" ? " (Spansh asked beside it)" : ""}.` : "",
    off.length ? `Not served yet: ${off.join(", ")} (Spansh / EDSM).` : "",
  ].filter(Boolean);
  return parts.length ? parts.join(" ") : null;
}
