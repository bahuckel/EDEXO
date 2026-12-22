/**
 * How good a chance is, as a colour (owner, 2026-12-23: "make percentages both on the HUD and in app yellow/orange/red
 * depending on how bad it is"). One set of steps for the app and the HUD.
 */
export type ChanceTone = "good" | "fair" | "low" | "poor";

/** From 50 % as it always looked; 25-50 yellow, 10-25 orange, under 10 red. Null without a chance. */
export function chanceTone(percent: number | null | undefined): ChanceTone | null {
  if (typeof percent !== "number" || !Number.isFinite(percent)) return null;
  // Judged on the number as printed, so "25 %" is never orange beside another yellow "25 %".
  const p = Math.round(percent);
  return p >= 50 ? "good" : p >= 25 ? "fair" : p >= 10 ? "low" : "poor";
}
