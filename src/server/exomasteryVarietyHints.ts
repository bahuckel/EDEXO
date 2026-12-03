/**
 * A species' variety hints for the habitat panel: which parameters the species is concentrated on, ranked by
 * tier-weighted concentration (split out of exomasteryDetail.ts, 1.4.4 §4).
 */
import type { ExomasteryVarietyItemDTO } from "../shared/types.js";
import { exomasteryHabitatTierWeight } from "./exomasteryHabitatTiers.js";
import { shouldOmitExomasterySciencePath } from "./exomasteryPathHygiene.js";
import { formatPathLabel } from "./exomasteryFormat.js";
import type { ExomasteryNumericRollup, ExomasteryProfileV1 } from "./exomasteryProfileFile.js";
import { varietyHintsMemo } from "./exomasteryHabitat.js";

export function buildExomasteryVarietyHints(profile: ExomasteryProfileV1): ExomasteryVarietyItemDTO[] {
  const hit = varietyHintsMemo.get(profile);
  if (hit) return hit;
  const built = buildExomasteryVarietyHintsUncached(profile);
  varietyHintsMemo.set(profile, built);
  return built;
}

function buildExomasteryVarietyHintsUncached(profile: ExomasteryProfileV1): ExomasteryVarietyItemDTO[] {
  const rows: { label: string; concentration: number; rank: number }[] = [];
  // Lower-cased, because the loader hands back `rock` where the measured path is `…solidComposition.Rock`.
  const measured = new Map(
    Object.entries(profile.parameterImportance ?? {}).map(([k, v]) => [k.toLowerCase(), v]),
  );

  /**
   * Ranked by tier-weighted concentration, displayed with the true one. A tightly clustered orbital
   * period is a real fact about the sample and stays in the list, but it must not head a panel the
   * commander reads as "what this species cares about" - the same demotion the scorer applies.
   */
  const addRow = (path: string, label: string, concentration: number) => {
    /**
     * A measured importance can be negative — the species is *less* concentrated on this parameter
     * than the galaxy at large — which is information the panel has no way to draw. Clamped to zero
     * so such a row sinks rather than sorting as if it were strongly negative-tight.
     */
    const m = measured.get(path.toLowerCase());
    /**
     * Measured where the profile has it, the old proxy where it does not.
     *
     * Dropping unmeasured rows instead was tried and rejected: 13 of the 93 shipped profiles carry no
     * `parameterImportance` at all, and it emptied their panel completely. Falling back leaves those
     * rows exactly as they are today and improves every row that has a measurement, which is a change
     * with no case that gets worse.
     */
    const shown = m !== undefined ? Math.max(0, m) * 100 : concentration;
    rows.push({ label, concentration: shown, rank: shown * exomasteryHabitatTierWeight(path) });
  };

  for (const [path, counts] of Object.entries(profile.categorical ?? {})) {
    if (shouldOmitExomasterySciencePath(path)) continue;
    const vals = Object.values(counts).filter((n) => n > 0);
    if (vals.length === 0) continue;
    const total = vals.reduce((a, b) => a + b, 0);
    const mx = Math.max(...vals);
    addRow(path, formatPathLabel(path), (mx / total) * 100);
  }

  /**
   * The profile's own path for a rollup the loader has already split into bare keys.
   *
   * `profile.materials` holds `Iron`, not `body.materials.Iron`, so this used to build
   * `crust.Iron` / `atmosphere.Carbon dioxide` — paths that exist nowhere else in the project. Two
   * things went wrong with that:
   *
   * 1. Measured importance is keyed on the real path, so none of these rows could ever find it.
   * 2. {@link exomasteryHabitatTier} promotes anything matching "atmosphere" *unless* it also says
   *    "composition" — the guard exists precisely to keep per-gas fractions out of the primary
   *    tier — and `atmosphere.Carbon dioxide` slipped through it. Carbon dioxide was heading the
   *    panel for Tussock ignis on a tier weight it was never meant to have.
   */
  const rollupPath = (labelPrefix: string, key: string): string => {
    if (labelPrefix === "Stat") return key;
    if (labelPrefix === "Crust") return `body.materials.${key}`;
    if (labelPrefix === "Atmosphere") return `body.atmosphereComposition.${key}`;
    return `body.solidComposition.${key}`;
  };

  const addNumericTightness = (labelPrefix: string, map: Record<string, ExomasteryNumericRollup>) => {
    for (const [k, r] of Object.entries(map)) {
      const pathKey = rollupPath(labelPrefix, k);
      if (shouldOmitExomasterySciencePath(pathKey)) continue;
      // Only reached when the profile has no measured importance for this path; see the header.
      const mode = r.mode ?? r.mean;
      const span = (r.max - r.min) / (Math.abs(mode) + 1e-9);
      const tight = 1 / (1 + span / 8);
      addRow(pathKey, `${labelPrefix} · ${k}`, tight * 100);
    }
  };
  addNumericTightness("Stat", profile.numerics);
  addNumericTightness("Crust", profile.materials);
  addNumericTightness("Atmosphere", profile.atmosphereComposition);
  addNumericTightness("Solid", profile.solidComposition ?? {});

  rows.sort((a, b) => b.rank - a.rank || b.concentration - a.concentration);
  return rows.map((r, i) => ({
    id: `exo-var-${i}-${r.label.replace(/[^a-z0-9]+/gi, "-").slice(0, 48)}`,
    label: r.label,
    concentrationPercent: Math.round(r.concentration * 10) / 10,
  }));
}
