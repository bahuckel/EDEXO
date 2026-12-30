/**
 * The order of the body tabs (owner, 2026-09-26, Discord batch O-F): a switch under "BODY".
 *
 * - **System order** — what the strip always did: orbit groups, planet and its moons together. The
 *   default.
 * - **Most profitable** — the ×5-aware headline the sell-range card shows, highest first. Pure value
 *   order: bodies already analysed keep their place (he asked for that, 2026-09-26 — the analysed dot
 *   marks them, and sending them to the end hid the next best body in a long strip).
 * - **Alphabetical** — natural order on the tab label, so `1 a` < `1 b` < `2` < `10`.
 * - **Expected value** (1.2.19) — each listed species' chance × its price × the first-footfall bonus, added up
 *   (`bodyExpectedValue`): what the body is likely worth, where "Most profitable" is the best case.
 * - **Closest** — from where the ship is (`AppSnapshot.shipProximity`): the arrival star after a
 *   jump, then the body it approached or landed on.
 * - **Scan route** — as the Scan route flies them (scanRoute/useRouteOrder.ts), from where the ship is; the bodies that
 *   are no stop of it (done, skipped, under its minimum) follow in system order.
 *
 * A sorted strip is only re-sorted on a jump, a landing, a new body or a change of mode — never on
 * an ordinary snapshot — so tabs do not move under the cursor while values tick. "Most profitable"
 * also re-sorts when a body's figure changes: a DSS map narrows the genera and
 * moves the value, and freezing the order before that left a 95 M body behind a 7 M one.
 */
import { useMemo, useRef } from "react";
import type { BodyComputed, ShipProximityDTO } from "@shared/types";
import { bodyFootfallOf } from "@shared/exoFilter";
import { settledMultiplier } from "@shared/footfallValue";
import { bodyExpectedValue } from "@shared/systemTriage";
import { payoutHeadline } from "./ExoPayoutRangePanel";

export type BodySortMode = "system" | "profit" | "expected" | "alpha" | "closest" | "route";

export const BODY_SORT_OPTIONS: { value: BodySortMode; label: string }[] = [
  { value: "system", label: "System order" },
  { value: "profit", label: "Most profitable" },
  { value: "expected", label: "Expected value" },
  { value: "alpha", label: "Alphabetical" },
  { value: "closest", label: "Closest" },
  { value: "route", label: "Scan route" },
];

const PREF_KEY = "edexo.bodySort";

export function readBodySortPref(): BodySortMode {
  try {
    const v = localStorage.getItem(PREF_KEY);
    return BODY_SORT_OPTIONS.some((o) => o.value === v) ? (v as BodySortMode) : "system";
  } catch {
    return "system";
  }
}

export function writeBodySortPref(mode: BodySortMode): void {
  try {
    localStorage.setItem(PREF_KEY, mode);
  } catch {
    /* the choice lasts until the page reloads */
  }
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

/**
 * The sorted strip, held still between re-sorts.
 *
 * The order is recomputed only when the mode, the system, the ship's body (for Closest and Most
 * profitable), the set of bodies or the `route` changes; in between, the held order is filled with the current
 * body objects so the tabs still show fresh numbers.
 */
export function useSortedBodies(
  bodies: BodyComputed[],
  mode: BodySortMode,
  proximity: ShipProximityDTO | null | undefined,
  systemFocusKey: number | null,
  route?: readonly string[],
): BodyComputed[] {
  const held = useRef<{ sig: string; keys: string[] } | null>(null);
  const keySet = useMemo(
    () =>
      bodies
        .map((b) => b.state.key)
        .sort()
        .join(","),
    [bodies],
  );
  // What the figures are, for "Most profitable" and "Expected value": the order follows them when they move,
  // not only on a jump.
  const valueSig = useMemo(() => {
    if (mode !== "profit" && mode !== "expected") return "";
    const value = mode === "profit" ? bodyProfitValue : bodyExpectedCredits;
    return bodies.map((b) => `${b.state.key}=${Math.round(value(b))}`).join(",");
  }, [bodies, mode]);
  const sig = `${mode}|${systemFocusKey ?? "-"}|${mode === "system" ? "" : (proximity?.originBodyKey ?? "")}|${keySet}|${valueSig}|${mode === "route" ? (route ?? []).join(",") : ""}`;

  return useMemo(() => {
    if (mode === "system") {
      held.current = null;
      return bodies;
    }
    if (!held.current || held.current.sig !== sig) {
      held.current = { sig, keys: sortBodies(bodies, mode, proximity, route).map((b) => b.state.key) };
    }
    const byKey = new Map(bodies.map((b) => [b.state.key, b]));
    return held.current.keys.map((k) => byKey.get(k)).filter((b): b is BodyComputed => b !== undefined);
    // `proximity` and `route` are read only when the signature moves — that is the point.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bodies, mode, sig]);
}

/** What the exobiology filter says about the tabs, for {@link pickBodyTab} and {@link stepBodyTab}. */
export interface TabFilterState {
  /** Bodies with something that matches it. */
  matching: ReadonlySet<string>;
  /** The body he opened himself (a click, a target nothing has replaced since, a notice's Show): it stays open without a match. */
  byHand: string | null;
}

/**
 * Which body tab is selected: the current one while it is still listed; otherwise the body the ship
 * is at, then the targeted body, then the first in the sort. A reload after landing used to open
 * on whatever sorted first, because the land-and-follow switch is a one-shot (owner, 2026-09-26).
 *
 * A body without a match in his filter is never opened by itself (owner, 2026-12-23), only by his own hand, and when no body here matches: then the filter does not count, so there is always one on show.
 */
export function pickBodyTab(
  orderedKeys: readonly string[],
  current: string | null,
  shipBodyKey: string | null,
  destBodyKey: string | null,
  filter?: TabFilterState,
): string | null {
  if (!orderedKeys.length) return null;
  const listed = (k: string | null): k is string => k != null && orderedKeys.includes(k);
  const free = !filter || !orderedKeys.some((k) => filter.matching.has(k));
  const matches = (k: string) => free || filter!.matching.has(k);
  const wanted = (k: string) => matches(k) || k === filter!.byHand;
  if (listed(current) && wanted(current)) return current;
  if (listed(shipBodyKey) && matches(shipBodyKey)) return shipBodyKey;
  if (listed(destBodyKey) && wanted(destBodyKey)) return destBodyKey;
  return orderedKeys.find(matches)!;
}

/** The tab one step on or back from `at`, round the end, over the bodies that match the filter (all, when none does). */
export function stepBodyTab(
  orderedKeys: readonly string[],
  at: string | null,
  dir: number,
  matching?: ReadonlySet<string>,
): string | null {
  const n = orderedKeys.length;
  if (!n) return null;
  const free = !matching || !orderedKeys.some((k) => matching.has(k));
  const ok = (k: string) => free || matching!.has(k);
  const from = at ? orderedKeys.indexOf(at) : -1;
  if (from < 0) return orderedKeys.find(ok)!;
  for (let i = 1; i <= n; i++) {
    const k = orderedKeys[(((from + i * dir) % n) + n) % n]!;
    if (ok(k)) return k;
  }
  return orderedKeys[from]!;
}
