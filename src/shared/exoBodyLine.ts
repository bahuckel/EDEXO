/**
 * The HUD's line of exobiology bodies (owner, 2026-12-23: "Bodies: [1 A - 19M CR] | 1 B - 1M CR | …"): the body tabs in
 * the app's order, each with the number its tab shows. Made on the server for the HUD's push (server/wsChannels.ts).
 */
import type { BodyComputed } from "./types.js";
import { bodyBestPrice, bodyFinished, exoFilterView, type ExoFilter } from "./exoFilter.js";

export interface ExoBodyLineItem {
  key: string;
  label: string;
  /** The dearest candidate his filter shows; null when none is known yet. */
  credits: number | null;
  /** `credits` is five times the list price: nobody has landed here, and he asked for that. */
  x5?: true;
  /** Every signal here is analysed. */
  done?: true;
  /** Nothing here matches his filter; listed only because it is the body on show. */
  noMatch?: true;
}

export interface ExoBodyLineDTO {
  bodies: ExoBodyLineItem[];
  /** Bodies with signals that his filter leaves out of the line. */
  leftOut: number;
}

type LineBody = Pick<BodyComputed, "state" | "tabLabel" | "mergedScan" | "matches" | "exoPayoutRange" | "estimatedSurfaceTempK">;

/**
 * `order` is the app's tab order; bodies it does not know yet come after it, by body number. `onShow` (the body the
 * HUD's list is about) is always in the line, so the pill never disappears.
 */
export function exoBodyLine(
  bodies: readonly LineBody[],
  filter: ExoFilter,
  order: readonly string[],
  onShow: string | null,
): ExoBodyLineDTO {
  const at = new Map(order.map((k, i) => [k, i]));
  const place = (b: LineBody) => at.get(b.state.key) ?? order.length + b.state.bodyId;
  const out: ExoBodyLineItem[] = [];
  let leftOut = 0;
  for (const b of [...bodies].sort((x, y) => place(x) - place(y))) {
    const key = b.state.key;
    const view = exoFilterView(b, filter);
    if (key !== onShow) {
      // Whether an AutoScanned body has life at all is not known before the FSS: a tab, but no exobiology body yet.
      if (b.state.autoScanOnly) continue;
      if (!view.match) {
        leftOut++;
        continue;
      }
    }
    const { credits, x5 } = bodyBestPrice(b, filter);
    out.push({
      key,
      label: b.tabLabel || b.state.bodyName,
      credits: credits > 0 ? credits : null,
      ...(x5 ? { x5: true as const } : {}),
      ...(bodyFinished(b) ? { done: true as const } : {}),
      ...(view.match ? {} : { noMatch: true as const }),
    });
  }
  return { bodies: out, leftOut };
}
