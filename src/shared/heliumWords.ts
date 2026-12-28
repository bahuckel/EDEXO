/** How the Expedition says what a boxel reads in helium: in its list, on the map, on the boxel's card and on the HUD. */
import type { BoxelHeliumDTO } from "./dto/expedition.js";

/** Measured in its gas giants, or only expected from its stars. */
export const heliumMeasured = (h: Pick<BoxelHeliumDTO, "from">): boolean => h.from === "scan" || h.from === "edastro";

/** "33.6 % helium, measured" / "≈31.4 % helium expected". */
export function heliumShort(h: BoxelHeliumDTO): string {
  return heliumMeasured(h) ? `${h.pct.toFixed(1)} % helium, measured` : `≈${h.pct.toFixed(1)} % helium expected`;
}

/** Where the number comes from and how sure it is, for the boxel's card. */
export function heliumSource(h: BoxelHeliumDTO): string {
  const n = (one: string, many: string) => `${h.n.toLocaleString("en-US")} ${h.n === 1 ? one : many}`;
  if (h.from === "scan") return `measured in your own gas giant scans in ${n("system", "systems")} there`;
  if (h.from === "edastro") return `measured by other commanders in ${n("system", "systems")} there (EDAstro)`;
  return `expected from ${h.from === "ownStar" ? "your scans of " : ""}${n("main star", "main stars")} there, give or take ${(h.margin ?? 0).toFixed(1)}; no gas giant has been read yet`;
}

/** What to look for with it: how often a system there has a helium-rich gas giant; "" where that is rare. */
export function heliumRichWords(h: BoxelHeliumDTO): string {
  return h.rich == null ? "" : `about ${Math.round(h.rich * 100)} % of its systems with gas giants should have a helium-rich one`;
}
