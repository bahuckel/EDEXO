/**
 * The order of the exobiology bodies: the switch under "BODY". One choice for all: the server keeps it with the settings
 * and orders the bodies by it (server/bodyOrder.ts), so the body tabs, the phone, the streamer view and the HUD's line
 * of bodies always show the same order, the HUD also with no window of Compare open.
 *
 * - **System order**: orbit groups, planet and its moons together. The default.
 * - **Most profitable**: the ×5-aware headline the sell-range card shows, highest first. Pure value order: bodies
 *   already analysed keep their place; at the end they hid the next best body in a long strip.
 * - **Alphabetical**: natural order on the tab label, so `1 a` < `1 b` < `2` < `10`.
 * - **Expected value**: each listed species' chance × its price × the first-footfall bonus, added up
 *   (`bodyExpectedValue`): what the body is likely worth, where "Most profitable" is the best case.
 * - **Closest**: from where the ship is (`AppSnapshot.shipProximity`): the arrival star after a jump, then the body it
 *   approached or landed on.
 * - **Scan route**: as the Scan route flies them, from where the ship is; the bodies that are no stop of it (done,
 *   skipped, under its minimum) follow in system order.
 */
import type { BodyComputed, ShipProximityDTO, SystemMapSnapshot } from "./types.js";
import { buildBodyOrbitGroups, groupTabBodiesIntoHostCards } from "./bodyTabGroups.js";
import { bodyFootfallOf } from "./exoFilter.js";
import { settledMultiplier } from "./footfallValue.js";
import { payoutHeadline } from "./payoutHeadline.js";
import { DEFAULT_MIN_DSS_CR, SKIP_MAX } from "./scanRoute.js";
import { bodyExpectedValue } from "./systemTriage.js";

export type BodySortMode = "system" | "profit" | "expected" | "alpha" | "closest" | "route";

export const BODY_SORT_OPTIONS: { value: BodySortMode; label: string }[] = [
  { value: "system", label: "System order" },
  { value: "profit", label: "Most profitable" },
  { value: "expected", label: "Expected value" },
  { value: "alpha", label: "Alphabetical" },
  { value: "closest", label: "Closest" },
  { value: "route", label: "Scan route" },
];

export const parseBodySort = (v: unknown): BodySortMode | null => BODY_SORT_OPTIONS.find((o) => o.value === v)?.value ?? null;

/** What the "Scan route" order is planned with: the thresholds and skipped stops of the app's own Scan route. */
export interface BodyRouteSettings {
  minDssCr: number;
  bioMinCr: number;
  codexOn: boolean;
  /** [system address, body ids]. */
  skips: readonly (readonly [string, readonly number[]])[];
}

export const DEFAULT_BODY_ROUTE: BodyRouteSettings = { minDssCr: DEFAULT_MIN_DSS_CR, bioMinCr: 0, codexOn: false, skips: [] };
/** The systems whose skipped stops are kept. */
export const SKIP_SYSTEMS = 50;

/** The settings as they may be kept; anything unreadable falls back to its default. */
export function parseBodyRoute(raw: unknown): BodyRouteSettings {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const cr = (v: unknown, def: number) => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : def);
  const skip = (e: unknown): e is [string, number[]] =>
    Array.isArray(e) && typeof e[0] === "string" && /^\d{1,20}$/.test(e[0]) && Array.isArray(e[1]) && e[1].every((n) => Number.isInteger(n));
  return {
    minDssCr: cr(r.minDssCr, DEFAULT_BODY_ROUTE.minDssCr),
    bioMinCr: cr(r.bioMinCr, 0),
    codexOn: r.codexOn === true,
    skips: (Array.isArray(r.skips) ? r.skips : []).filter(skip).slice(-SKIP_SYSTEMS).map(([a, ids]) => [a, ids.slice(0, SKIP_MAX)] as const),
  };
}

/** The figure "Most profitable" ranks by: the sell-range headline, else the best candidate's price. */
export function bodyProfitValue(b: BodyComputed): number {
  if (b.exoPayoutRange) return payoutHeadline(b.exoPayoutRange).max;
  const best = b.matches.reduce((m, x) => (x.unlikely ? m : Math.max(m, x.priceCredits ?? 0)), 0);
  return best * (settledMultiplier(bodyFootfallOf(b)) ?? 1);
}

/** The figure "Expected value" ranks by; 0 for a body with no listed candidates. */
export function bodyExpectedCredits(b: BodyComputed): number {
  return bodyExpectedValue(b)?.expectedCredits ?? 0;
}

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });

/** The bodies in the chosen order. "system" leaves the input as it is. */
export function sortBodies(
  bodies: BodyComputed[],
  mode: BodySortMode,
  proximity: ShipProximityDTO | null | undefined,
  route: readonly string[] = [],
): BodyComputed[] {
  if (mode === "system") return bodies;
  const byName = (a: BodyComputed, b: BodyComputed) => collator.compare(a.tabLabel, b.tabLabel);
  const out = [...bodies];
  if (mode === "alpha") return out.sort(byName);
  if (mode === "profit" || mode === "expected") {
    // Each body's figure once, not per comparison (the expected value rebuilds the body's triage input).
    const value = new Map(out.map((x) => [x, mode === "profit" ? bodyProfitValue(x) : bodyExpectedCredits(x)]));
    return out.sort((a, b) => value.get(b)! - value.get(a)! || byName(a, b));
  }
  if (mode === "route") {
    const stop = new Map(route.map((k, i) => [k, i]));
    const at = (b: BodyComputed) => stop.get(b.state.key) ?? route.length;
    return out.sort((a, b) => at(a) - at(b));
  }
  const dist = proximity?.distanceLsByBodyKey ?? {};
  const d = (b: BodyComputed) => dist[b.state.key] ?? Number.POSITIVE_INFINITY;
  // The body the ship is at comes first (distance 0); unknown distances go last.
  return out.sort((a, b) => d(a) - d(b) || byName(a, b));
}

export interface BodyTabSection {
  key: string;
  /** What its separator says; null: the separator alone. */
  label: string | null;
  /** One card per outlined box: a world and its moons, or one body. */
  hostCards: BodyComputed[][];
}

/**
 * The tab strip's sections: in system order one per orbit group, else a single one. `matching` (keys) are the bodies the
 * exobiology filter shows something of; in system order the others stand at the back, out of their groups.
 */
export function bodyTabSections(
  bodies: BodyComputed[],
  mode: BodySortMode,
  systemMap: SystemMapSnapshot | null | undefined,
  matching: ReadonlySet<string>,
): BodyTabSection[] {
  if (mode !== "system") return [{ key: "sorted", label: null, hostCards: bodies.map((b) => [b]) }];
  return [
    ...buildBodyOrbitGroups(bodies, systemMap).map((g) => ({
      key: g.key,
      label: null,
      hostCards: groupTabBodiesIntoHostCards(bodies.filter((b) => g.bodyKeys.has(b.state.key) && matching.has(b.state.key)), systemMap),
    })),
    { key: "no-match", label: null, hostCards: bodies.filter((b) => !matching.has(b.state.key)).map((b) => [b]) },
  ].filter((s) => s.hostCards.length > 0);
}
