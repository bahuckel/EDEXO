/**
 * What the star predictor (the game's dice read from a system's address: shared/stellarClass.ts, server/boxelStars.ts)
 * is used for outside the Boxels screen (owner, 2026-12-01, docs/plan-01122026-procgen-checks.md): "options to use it
 * for all stars, only neutron (default) and none (none disables the option in the galmap / gray out with note how to
 * enable it)".
 *
 * - `all`: the galaxy map's hover tip, selection card and Finder show a predicted arrival star where none is known,
 *   the route plotter may plan with predicted neutron stars, and every visited system is checked (the check file).
 * - `neutron` (default): the route plotter's predicted neutron stars, and the checks.
 * - `off`: none of it runs; the route plotter's switch is greyed out with a note saying where to turn it on.
 */
export type StarPredictionMode = "all" | "neutron" | "off";

export const DEFAULT_STAR_PREDICTIONS: StarPredictionMode = "neutron";

export const STAR_PREDICTION_MODES: readonly { key: StarPredictionMode; label: string; hint: string }[] = [
  {
    key: "all",
    label: "All stars",
    hint: "The galaxy map shows the predicted arrival star of any system whose star nobody has recorded (hover, the selected system's card, the Finder's main-star filter), and the route plotter may use predicted neutron stars.",
  },
  {
    key: "neutron",
    label: "Neutron stars only",
    hint: "Only the route plotter's predicted neutron stars (its own switch in the galaxy map's Neutron tab).",
  },
  {
    key: "off",
    label: "None",
    hint: "No predictions outside the Boxels screen and nothing running in the background: the predicted neutron stars switch is greyed out and no visited system is checked.",
  },
];

export function parseStarPredictionMode(v: unknown): StarPredictionMode | null {
  return v === "all" || v === "neutron" || v === "off" ? v : null;
}

/** Where to turn predictions back on, for the greyed-out switch's note. */
export const STAR_PREDICTIONS_WHERE = "Options → Star predictions";
