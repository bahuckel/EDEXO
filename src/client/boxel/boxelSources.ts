/**
 * The Boxels summary's counts (Boxel.tsx): flown, skipped, catalogue stars, known from elsewhere, and the split of
 * the last for its tooltip.
 */
import type { BoxelTableRowDTO } from "@shared/boxel";

export interface BoxelSources {
  flown: number;
  skipped: number;
  catalogue: number;
  elsewhere: number;
  split: string;
}

/** The summary's counts: flown, skipped, and known from elsewhere (the split for its tooltip). */
export function boxelSources(allRows: readonly BoxelTableRowDTO[]): BoxelSources {
  const n = (keep: (r: BoxelTableRowDTO) => boolean) => allRows.filter(keep).length;
  const index = n((r) => !r.flown && r.from === "index");
  const spansh = n((r) => !r.flown && r.from === "lookup" && !r.lookupFrom);
  const api = n((r) => !r.flown && r.from === "lookup" && r.lookupFrom === "edexo-api");
  const edsm = n((r) => !r.flown && r.from === "lookup" && r.lookupFrom === "edsm");
  const routes = n((r) => !r.flown && !!r.onRoute);
  const gaps = n((r) => !r.flown && !!r.gap);
  const catalogue = n((r) => !!r.catalogue);
  const parts = [
    [index, "in the galaxy index"],
    [api, "from EDEXO-API"],
    [spansh, "from Spansh"],
    [edsm, "from EDSM"],
    [routes, "on your routes (plotted or targeted, not flown)"],
    [gaps, "exist unrecorded (a higher system is known; mass codes a–g number without gaps)"],
    [catalogue, "are catalogue stars (named by their catalogue, not by the boxel)"],
  ] as const;
  return {
    flown: n((r) => r.flown),
    skipped: n((r) => !r.flown && !!r.skipped),
    catalogue,
    elsewhere: n((r) => !r.flown && (r.from === "index" || r.from === "lookup" || r.from === "route" || !!r.onRoute || !!r.gap)),
    split: parts.filter(([k]) => k > 0).map(([k, what]) => `${k.toLocaleString("en-US")} ${what}`).join("\n") || "Nothing known beyond your own journals",
  };
}
