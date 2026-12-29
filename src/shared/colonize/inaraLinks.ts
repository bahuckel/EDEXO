/**
 * Links to Inara's pages. Its API only takes a commander's data in (server/inaraUpload.ts): markets, stations and
 * systems are looked up on its website, by the commander.
 */

import { inaraCommodityPa1 } from "./inaraCommodityIds";

export type InaraBuySearchOptions = {
  /** Construction-site star — never the commander's current system. */
  nearSystem?: string | null;
  excludeFleetCarriers?: boolean;
};

/** A station's page, in the form Inara's documentation gives for links from other tools: the station, then its system. */
export function inaraStationUrl(station: string, system: string): string {
  return `https://inara.cz/elite/station/?search=${encodeURIComponent(`${station} [${system}]`)}`;
}

/**
 * Buy-search URL that actually runs Inara's commodities form.
 * `formbrief=1` submits the search. `pi1=1` = I want to buy.
 * Commodity is `pa1[]` (TomSelect), not `pi2`. `ps1` = near star.
 * `edexo=1` lets the Chrome addon sync the form if Inara kept a previous commodity.
 */
export function inaraCommoditySearchUrl(
  commodityLabel: string,
  referenceSystem?: string | null,
  opts?: InaraBuySearchOptions,
): string {
  const q = commodityLabel.trim();
  const near = (opts?.nearSystem ?? referenceSystem)?.trim() || "";
  const base = "https://inara.cz/elite/commodities/";
  const params = new URLSearchParams();
  params.set("formbrief", "1");
  params.set("edexo", "1");
  params.set("pi1", "1");
  const pa1 = q ? inaraCommodityPa1(q) : null;
  if (pa1 != null) params.append("pa1[]", String(pa1));
  else if (q) params.set("search", q);
  if (near) params.set("ps1", near);
  if (opts?.excludeFleetCarriers) params.set("pi8", "0");
  return `${base}?${params.toString()}`;
}
