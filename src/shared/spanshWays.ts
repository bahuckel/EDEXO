/**
 * How a route planned on Spansh is flown, stop by stop: from which stop, in how many jumps, supercharged or not. The
 * server counts with it when the route is flown (server/spanshRoute.ts), the drawer for its table and the map, so all
 * of them say the same, also with stops unticked.
 */
import type { BetweenStopDTO } from "./dto/neutron.js";
import type { SpanshRouteDTO } from "./dto/spanshRoute.js";
import { jumpsCoverLy, jumpsFrom } from "./jumpRange.js";

type Route = Pick<SpanshRouteDTO, "rangeLy" | "boost" | "stops">;
type Pt = { x: number; y: number; z: number };

const apart = (a: Pt, b: Pt) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);

/** The way to a stop from the one flown to before it. */
export interface SpanshWay {
  /** That stop's index in the route. */
  from: number;
  ly: number;
  jumps: number;
  /** The first jump is supercharged; Spansh counts on an FSD injection for it. */
  boosted: boolean;
  inject: boolean;
  /** The stars between the two as Spansh planned them, one jump each; absent where it names none. */
  stars?: readonly BetweenStopDTO[];
}

/** A supercharged jump this many times the range is a ×6 drive's: between the two there are. */
const PAST_FOUR = 5;

/**
 * The range and the supercharge a route is planned with. Where it does not say (a CSV, a route kept by an older
 * version): the least range its own jumps take, and ×6 when one supercharge goes further than ×4 can.
 */
export function spanshDrive(route: Route): { rangeLy: number | null; boost: 4 | 6 } {
  let plain = 0;
  let charged = 0;
  route.stops.forEach((s, i) => {
    const before = route.stops[i - 1];
    if (!before || s.jumps < 1) return;
    const ly = apart(before, s);
    if (!before.neutron && !before.inject) plain = Math.max(plain, ly / jumpsCoverLy(s.jumps, 1));
    else if (before.neutron && s.jumps === 1) charged = Math.max(charged, ly);
  });
  const rangeLy = route.rangeLy ?? (plain || null);
  const boost = route.boost ?? (rangeLy && charged > PAST_FOUR * rangeLy ? 6 : 4);
  return { rangeLy: rangeLy ?? (charged ? charged / boost : null), boost };
}

/**
 * The way to every stop flown to, by its index; null for the start and the stops left out. Past a stop left out the
 * jumps are counted anew at the route's range, and are never more than by way of that stop, unless the ship would have
 * been supercharged or injected there.
 */
export function spanshWays(route: Route, flies: (index: number) => boolean = () => true): (SpanshWay | null)[] {
  const { rangeLy, boost } = spanshDrive(route);
  let from = 0;
  let counted = 0;
  let furtherBy = false;
  return route.stops.map((s, i) => {
    if (i === 0) return null;
    counted += s.jumps;
    if (!flies(i)) {
      furtherBy ||= s.neutron || s.inject;
      return null;
    }
    const a = route.stops[from]!;
    const ly = apart(a, s);
    const way: SpanshWay = { from, ly, jumps: Math.max(1, counted), boosted: false, inject: false };
    if (from === i - 1) {
      way.boosted = a.neutron;
      way.inject = a.inject;
      if (s.way?.length && s.way.length === way.jumps - 1) way.stars = s.way;
    } else if (rangeLy) {
      const j = jumpsFrom(a.neutron, ly, rangeLy, boost);
      way.jumps = Math.max(1, furtherBy ? j.jumps : Math.min(counted, j.jumps));
      way.boosted = j.boosted > 0;
    }
    from = i;
    counted = 0;
    furtherBy = false;
    return way;
  });
}
