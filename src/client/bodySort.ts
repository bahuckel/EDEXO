/**
 * The order under "BODY" on the app's side (the orders themselves: shared/bodySort.ts; the server keeps the choice and
 * sends the bodies in it), and which tab opens.
 */
import { parseBodySort, type BodySortMode } from "@shared/bodySort";

/** The order this browser kept before the server did: told to it once, when it has none. */
export function keptBodySort(): BodySortMode | null {
  try {
    return parseBodySort(localStorage.getItem("edexo.bodySort"));
  } catch {
    return null;
  }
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
 * on whatever sorted first, because the land-and-follow switch is a one-shot.
 *
 * A body without a match in his filter is never opened by itself, only by his own hand, and when no body here matches: then the filter does not count, so there is always one on show.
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
