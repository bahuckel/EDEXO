/**
 * EDEXO Trader's words and numbers: commodity names as the game writes them, station kinds, how old a market is, and
 * the sort orders. Pure, tested (tests/traderFormat.test.ts).
 */
import { COMMODITY_SPANSH_SLUGS_BY_NORM_KEY } from "../../shared/colonize/commoditySpanshSlugs.gen";
import type { NO_LIMITS, TradeLimits, TradeRoute, TradeSort, TradeStation } from "./traderTypes";

/** A commodity's name in the game ("thermalcoolingunits" -> "Thermal Cooling Units"); the symbol when not listed. */
export function commodityName(symbol: string): string {
  const known = COMMODITY_SPANSH_SLUGS_BY_NORM_KEY[symbol.toLowerCase()]?.[0];
  return known ?? symbol.charAt(0).toUpperCase() + symbol.slice(1);
}

export type StationKind = { label: string; surface: boolean; carrier: boolean };

/** A station's kind in a few words, from the journal's station type. */
export function stationKind(s: Pick<TradeStation, "type" | "carrier">): StationKind {
  // The journal's symbol ("CraterOutpost") or Spansh's words ("Planetary Outpost"): compared without spaces.
  const t = (s.type ?? "").toLowerCase().replace(/[\s_-]/g, "");
  if (s.carrier || t.includes("carrier")) return { label: "Fleet carrier", surface: false, carrier: true };
  if (t === "onfootsettlement" || t.includes("settlement")) return { label: "Settlement", surface: true, carrier: false };
  if (t === "crateroutpost" || t === "planetaryoutpost") return { label: "Surface outpost", surface: true, carrier: false };
  if (t === "craterport" || t === "planetaryport" || t === "surfacestation") return { label: "Surface port", surface: true, carrier: false };
  if (t === "outpost") return { label: "Outpost", surface: false, carrier: false };
  if (t === "asteroidbase") return { label: "Asteroid base", surface: false, carrier: false };
  if (t === "megaship") return { label: "Megaship", surface: false, carrier: false };
  if (t === "coriolis" || t === "orbis" || t === "ocellus" || t === "bernal" || t.includes("starport")) return { label: "Starport", surface: false, carrier: false };
  if (t.includes("dodec") || t.includes("spacestation")) return { label: "Starport", surface: false, carrier: false };
  return { label: s.type ? s.type.replace(/([a-z])([A-Z])/g, "$1 $2") : "Station", surface: false, carrier: false };
}

/** The biggest pad: L, M, S, or "?" when no docking reported them. */
export function largestPad(p: TradeStation["pads"]): "S" | "M" | "L" | "?" {
  if (!p) return "?";
  return p[2] > 0 ? "L" : p[1] > 0 ? "M" : p[0] > 0 ? "S" : "?";
}

export type AgeTone = "fresh" | "ok" | "old" | "stale";

/** How old a market is, in words, and how far to trust it: a day fresh, a week fine, a month old, beyond stale. */
export function marketAge(iso: string, now = Date.now()): { text: string; tone: AgeTone } {
  const s = (now - Date.parse(iso)) / 1000;
  if (!Number.isFinite(s)) return { text: "age unknown", tone: "stale" };
  const tone: AgeTone = s < 86_400 ? "fresh" : s < 7 * 86_400 ? "ok" : s < 30 * 86_400 ? "old" : "stale";
  if (s < 3600) return { text: `${Math.max(1, Math.round(s / 60))} min old`, tone };
  if (s < 86_400) return { text: `${Math.round(s / 3600)} h old`, tone };
  const d = Math.round(s / 86_400);
  if (d < 60) return { text: `${d} d old`, tone };
  if (d < 730) return { text: `${Math.round(d / 30)} months old`, tone };
  return { text: `${Math.round(d / 365)} years old`, tone };
}

/** "45 s", "7 min", "1 h 05 min". */
export function duration(s: number): string {
  if (!Number.isFinite(s) || s < 0) return "—";
  if (s < 90) return `${Math.round(s)} s`;
  const m = Math.round(s / 60);
  return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, "0")} min`;
}

/** Profit per ton over the whole trip (both ways for a round trip). */
export function profitPerTon(r: TradeRoute): number {
  const tons = (r.out?.qty ?? 0) + (r.back?.qty ?? 0);
  return tons > 0 ? r.profit / tons : 0;
}

/** The routes in the chosen order; the API's own (profit a trip) breaks ties. Per hour without a pace keeps profit. */
export function sortRoutes(rows: readonly TradeRoute[], by: TradeSort): TradeRoute[] {
  const out = [...rows];
  const key: Record<TradeSort, (r: TradeRoute) => number> = {
    profit: (r) => -r.profit,
    perHour: (r) => (r.perHour != null ? -r.perHour : -r.profit / 1e9),
    perTon: (r) => -profitPerTon(r),
    nearest: (r) => r.from.youLy,
    hop: (r) => r.ly,
  };
  const k = key[by];
  return out.sort((a, b) => k(a) - k(b) || b.profit - a.profit);
}

/** The limits the commander set (for the panel's folded summary and the results' line). */
export function limitsSummary(l: TradeLimits): string[] {
  const out: string[] = [];
  if (l.r) out.push(`≤ ${l.r} ly from you`);
  if (l.hop) out.push(`≤ ${l.hop} ly A to B`);
  if (l.maxLs) out.push(`≤ ${Number(l.maxLs).toLocaleString("en-US")} Ls from the star`);
  if (l.maxAgeDays) out.push(`prices ≤ ${l.maxAgeDays} d old`);
  if (!l.surface) out.push("no surface stations");
  if (l.carriers) out.push("fleet carriers too");
  if (!l.prohibited) out.push("no illegal goods");
  if (!l.permit) out.push("no permit systems");
  if (!l.anarchy) out.push("no anarchies");
  if (!l.unusual) out.push("no unusual prices");
  return out;
}

/** The query string for /api/trader/routes: only what is set (empty limits are no limit). */
export function traderQuery(l: TradeLimits, from: { x: number; y: number; z: number } | null): string {
  const p = new URLSearchParams();
  for (const k of ["cargo", "r", "hop", "maxLs", "maxAgeDays"] as const) {
    const v = l[k].trim();
    if (v !== "" && Number.isFinite(Number(v)) && Number(v) > 0) p.set(k, v);
  }
  if (l.pad) p.set("pad", l.pad);
  if (l.carriers) p.set("carriers", "1");
  if (!l.surface) p.set("surface", "0");
  if (!l.prohibited) p.set("prohibited", "0");
  if (!l.permit) p.set("permit", "0");
  if (!l.anarchy) p.set("anarchy", "0");
  if (!l.unusual) p.set("unusual", "0");
  if (from) {
    p.set("x", String(from.x));
    p.set("y", String(from.y));
    p.set("z", String(from.z));
  }
  return p.toString();
}

/** A limits object read back from storage: every field of the right type. */
export function isLimits(v: unknown, base: typeof NO_LIMITS): v is TradeLimits {
  return !!v && typeof v === "object" && Object.keys(base).every((k) => typeof (v as Record<string, unknown>)[k] === typeof base[k as keyof TradeLimits]);
}
