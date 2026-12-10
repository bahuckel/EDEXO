/**
 * The tag of a system known only from a route plotted in the game (plan 1.3.3 R-2, owner 2026-10-30: 'with a tag
 * "plotted in-game but not visited, no information from EDSM" or something like that'). Visited: no tag, the
 * commander's own records speak for it.
 */
export function plottedTag(p: { visited: boolean; edsm: boolean | undefined | null; by?: "edexo-api" | null }): string | null {
  if (p.visited) return null;
  // Who answered: EDEXO-API while it is online (owner 2026-12-10), else EDSM; not asked yet: who would be.
  const who = p.by === "edexo-api" ? "EDEXO-API" : "EDSM";
  const edsm = p.edsm === false ? `not on ${who}` : p.edsm === true ? `on ${who}` : "not checked yet";
  return `Plotted in-game, not visited · ${edsm}`;
}
