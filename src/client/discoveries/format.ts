/**
 * The cell formatters the three discoveries tabs share (moved out of DiscoveriesTables.tsx, audit
 * 2026-10-22).
 */
import { fmtCrExact } from "@shared/format";

export const cr = fmtCrExact;
export const num = (n: number | null | undefined, digits = 0) =>
  n == null || !Number.isFinite(n) ? "—" : n.toLocaleString("en-US", { maximumFractionDigits: digits });
export const date = (iso: string | null) => (iso ? iso.slice(0, 10) : "—");

/** `—` for a zero count, so a dense table reads as data rather than as a field of noughts. */
export const count = (n: number) => (n > 0 ? n.toLocaleString("en-US") : "—");

/** A biology floor and ceiling (GitHub issue 3): one figure when they agree, `—` with none. */
export const crRange = (min: number | null | undefined, max: number | null | undefined) =>
  min == null || max == null || max <= 0 ? "—" : min === max ? fmtCrExact(min) : `${fmtCrExact(min)} – ${fmtCrExact(max)}`;

/**
 * The Worth chips (GitHub issue 3, owner 2026-12-08: "search for the most profitable bodies and systems in the
 * filters"): the biology's floor at least this much. Two picked means the higher.
 */
export const WORTH_PREFIX = "worth:";
export function worthOptions(steps: readonly number[]) {
  return steps.map((n) => ({
    key: `${WORTH_PREFIX}${n}`,
    label: `≥ ${n >= 1e6 ? `${n / 1e6} M` : n.toLocaleString("en-US")}`,
    title: "Biology worth at least this much, by its floor: the species found, or the cheapest candidates of an unworked body",
  }));
}
/** The highest Worth chip picked, 0 with none. */
export function worthFloor(picked: ReadonlySet<string>): number {
  let floor = 0;
  for (const k of picked) if (k.startsWith(WORTH_PREFIX)) floor = Math.max(floor, Number(k.slice(WORTH_PREFIX.length)) || 0);
  return floor;
}
