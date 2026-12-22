/**
 * Parsing for what the window sends. Everything that crosses the bridge is untrusted: anything
 * unrecognised falls back to a safe default rather than reaching the checkout engine as-is.
 *
 * Plain Node, so all of it is testable on its own.
 */
import type { DockedStationRef } from "../../../shared/colonize/stationFilter";
import type { BasketCheckoutItem } from "../../../shared/colonize/types";

/** The payload as a record, or an empty one. */
export function asRecord(payload: unknown): Record<string, unknown> {
  return payload && typeof payload === "object" ? (payload as Record<string, unknown>) : {};
}

export function trimmedString(v: unknown): string {
  return typeof v === "string" ? v.trim() : "";
}

/** Non-empty trimmed strings from an array; anything else is dropped. */
export function parseSystemNames(raw: unknown): string[] {
  return Array.isArray(raw)
    ? raw.filter((x): x is string => typeof x === "string" && x.trim().length > 0).map((x) => x.trim())
    : [];
}

/** Distances arrive from the window's state; drop anything that is not a usable number. */
export function parseDistanceBySystem(raw: unknown): Record<string, number> {
  if (!raw || typeof raw !== "object") return {};
  const out: Record<string, number> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof v === "number" && Number.isFinite(v) && v >= 0) out[k] = v;
  }
  return out;
}

export function parseConstructionDepots(raw: unknown) {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((x): x is Record<string, unknown> => Boolean(x && typeof x === "object"))
    .map((x) => ({
      marketId: typeof x.marketId === "string" ? x.marketId : "",
      systemName: typeof x.systemName === "string" ? x.systemName.trim() : "",
      starSystem:
        typeof x.starSystem === "string"
          ? x.starSystem.trim()
          : typeof x.systemName === "string"
            ? x.systemName.trim()
            : "",
      stationName: typeof x.stationName === "string" ? x.stationName.trim() : "",
      constructionSiteLabel:
        typeof x.constructionSiteLabel === "string" ? x.constructionSiteLabel.trim() : null,
      label: typeof x.label === "string" ? x.label.trim() : null,
    }))
    .filter((x) => x.marketId || (x.systemName && x.stationName));
}

export function parseCheckoutItems(raw: unknown): BasketCheckoutItem[] {
  return (Array.isArray(raw) ? raw : [])
    .filter((x): x is Record<string, unknown> => Boolean(x && typeof x === "object"))
    .map((x) => ({
      id: typeof x.id === "string" ? x.id : "",
      name: typeof x.name === "string" ? x.name : "",
      nameLocalised: typeof x.nameLocalised === "string" ? x.nameLocalised : "",
      quantityTons: typeof x.quantityTons === "number" && x.quantityTons > 0 ? x.quantityTons : 1,
    }))
    .filter((x) => Boolean(x.id || x.name || x.nameLocalised));
}

/** Where the commander is docked; null unless both names are given. */
export function parseDockedStation(raw: unknown): DockedStationRef | null {
  const r = asRecord(raw);
  const systemName = trimmedString(r.systemName);
  const stationName = trimmedString(r.stationName);
  return systemName && stationName ? { systemName, stationName } : null;
}
