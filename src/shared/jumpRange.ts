/**
 * The ship's full jump range as flown (owner, 2026-10-08): "sometimes me and other commanders do
 * economical routes … if the commander makes 66-67-68 ly jumps, that's the full potential, and it
 * should also exclude neutron jumps".
 *
 * The journal's `MaxJumpRange` is the range with an empty tank (71.6 ly on his Mandalay against 68 ly
 * flown), and a plain average drops whenever an economical route is plotted. So:
 * - a boosted jump (neutron or white dwarf supercharge, synthesis injection: `BoostUsed` on the
 *   `FSDJump` line) is left out;
 * - a jump shorter than `LONG_SHARE` of the full range is an economical-route hop: it is left out of
 *   the full range, however many of them come in a row;
 * - the full range is the average of the top `TOP_SHARE` of the last `JUMP_RANGE_SAMPLES` long jumps
 *   (owner: "take top 30% of jump ranges (no boosts) and use those" — a jump is only as long as the
 *   next star on the route allows, 64 ly where the drive does 68);
 * - a refit that moves the loadout's own range scales the jumps flown by the same ratio (owner, 2026-10-28: "after
 *   changing something on the ship, EDEXO requires you to do some jumps before it shows your jump range"); each
 *   ship's jumps are kept while another ship is flown, for when it comes back.
 */

export const JUMP_RANGE_SAMPLES = 40;
/** A jump this share of the full range or more is a full-range jump. */
export const LONG_SHARE = 0.6;
/** The share of the long jumps, longest first, the full range averages. */
export const TOP_SHARE = 0.3;
/** Full-range jumps needed before the estimate stands in for the loadout's range. */
export const MIN_LONG_JUMPS = 3;
/** Short jumps kept, to tell an economical route. */
const RECENT = 5;

export interface JumpRangeState {
  /** The ship and its loadout range the samples are from (`Loadout.ShipID`, `MaxJumpRange`). */
  shipId: number | null;
  loadoutLy: number | null;
  /** Full-range jumps (ly), oldest first. */
  long: number[];
  /** The last few unboosted jumps, long or short. */
  recent: number[];
  /** The other ships' jumps, by `ShipID`, as they were when the commander left them. */
  others?: Record<string, { loadoutLy: number | null; long: number[]; recent: number[] }>;
}

/** Other ships remembered; the ones left longest ago go first. */
const OTHER_SHIPS = 12;
/**
 * The key of a ship in `others`: "s" and its ShipID. A bare number is an integer-like key, which objects list in
 * numeric order whatever the order set, so the lowest ShipIDs went first instead of the ships left longest ago.
 */
const shipKey = (id: number | string) => `s${id}`;

type OtherShip = NonNullable<JumpRangeState["others"]>[string];

/** `others` from a saved cache: only well-formed entries (a bad one would break the next refit). */
export function hydrateJumpRangeOthers(raw: unknown): NonNullable<JumpRangeState["others"]> {
  const out: NonNullable<JumpRangeState["others"]> = {};
  if (!raw || typeof raw !== "object") return out;
  const nums = (v: unknown) => (Array.isArray(v) ? v.filter((d): d is number => typeof d === "number" && d > 0) : []);
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (!v || typeof v !== "object") continue;
    const e = v as Record<string, unknown>;
    const entry: OtherShip = {
      loadoutLy: typeof e.loadoutLy === "number" && e.loadoutLy > 0 ? e.loadoutLy : null,
      long: nums(e.long),
      recent: nums(e.recent),
    };
    if (entry.long.length) out[k.startsWith("s") ? k : shipKey(k)] = entry;
  }
  return out;
}

export function emptyJumpRange(): JumpRangeState {
  return { shipId: null, loadoutLy: null, long: [], recent: [], others: {} };
}

/**
 * A `Loadout`. Another ship: this one's jumps are put by and that one's taken back, if it was flown before. A refit
 * that moved the loadout's own range by more than 2 %: the jumps are scaled by the same ratio (the drive and the
 * ship's mass set both alike), so the range is there at once and the next jumps refine it.
 */
export function jumpRangeLoadout(
  st: JumpRangeState,
  shipId: number | null,
  maxJumpRangeLy: number | null,
): void {
  if (shipId != null && shipId !== st.shipId) {
    const others = (st.others ??= {});
    if (st.shipId != null && st.long.length) {
      delete others[shipKey(st.shipId)];
      others[shipKey(st.shipId)] = { loadoutLy: st.loadoutLy, long: st.long, recent: st.recent };
      const keys = Object.keys(others);
      for (const k of keys.slice(0, Math.max(0, keys.length - OTHER_SHIPS))) delete others[k];
    }
    const back = others[shipKey(shipId)];
    delete others[shipKey(shipId)];
    st.shipId = shipId;
    st.loadoutLy = back?.loadoutLy ?? null;
    st.long = back?.long ?? [];
    st.recent = back?.recent ?? [];
  }
  if (maxJumpRangeLy == null) return;
  if (st.loadoutLy != null && Math.abs(maxJumpRangeLy - st.loadoutLy) > 0.02 * st.loadoutLy) {
    const f = maxJumpRangeLy / st.loadoutLy;
    st.long = st.long.map((d) => d * f);
    st.recent = st.recent.map((d) => d * f);
  }
  st.loadoutLy = maxJumpRangeLy;
}

/** An `FSDJump`'s distance. */
export function jumpRangeJump(st: JumpRangeState, distLy: number, boostUsed: unknown): void {
  if (!(distLy > 0) || !Number.isFinite(distLy)) return;
  if (typeof boostUsed === "number" && boostUsed > 0) return;
  st.recent.push(distLy);
  if (st.recent.length > RECENT) st.recent.shift();
  const full = fullJumpRange(st);
  // Until there is a full range, every jump counts; the short ones fall out once the long ones are in.
  if (full != null && distLy < LONG_SHARE * full) return;
  st.long.push(distLy);
  const top = Math.max(...st.long);
  st.long = st.long.filter((d) => d >= LONG_SHARE * top).slice(-JUMP_RANGE_SAMPLES);
}

/** The full jump range as flown, or null until `MIN_LONG_JUMPS` full-range jumps are in. */
export function fullJumpRange(st: JumpRangeState): number | null {
  if (st.long.length < MIN_LONG_JUMPS) return null;
  const top = [...st.long]
    .sort((a, b) => b - a)
    .slice(0, Math.max(1, Math.round(TOP_SHARE * st.long.length)));
  return top.reduce((a, b) => a + b, 0) / top.length;
}

/**
 * What each jump after a trip's first covers of the full range, on average: the game jumps from star to star, and no
 * star stands exactly where a full jump ends. Counted at the full range, EDEXO said a jump less than the game's plot
 * (GitHub issue 4). Fitted on half of the owner's 576 plotted routes of two jumps and more (flown to the end) and
 * tried on the other half: right on 87.8 % of those (83.3 % at the full range), too few on 31 of 288 (45).
 */
export const NEXT_JUMP_SHARE = 0.96;

/** How far `jumps` normal jumps go in the game (ly): the first the full range, each other {@link NEXT_JUMP_SHARE} of it. */
export function jumpsCoverLy(jumps: number, rangeLy: number): number {
  return jumps < 1 ? 0 : rangeLy * (1 + (jumps - 1) * NEXT_JUMP_SHARE);
}

/** The normal jumps the game takes for `ly`: the least whose {@link jumpsCoverLy} is that far. */
export function jumpsForLy(ly: number, rangeLy: number): number {
  if (ly <= 0) return 0;
  return 1 + Math.max(0, Math.ceil((ly / rangeLy - 1) / NEXT_JUMP_SHARE - 1e-9));
}

/**
 * The share of a supercharge's reach a plan leaves unused: a way within this of the reach is a supercharge and a normal
 * jump. For a range that is typed in or taken from the jumps flown: it is a few tenths off now and then.
 */
export const SUPERCHARGE_MARGIN = 0.02;
/**
 * The same where the drive's own law gives the range (fsdDrives.ts). It is exact: of 7,896 normal jumps and 195
 * supercharged ones in the journals none went past it, and the longest normal ones came to 1.0000 of it. What is left
 * is for a few tonnes the plan does not know of; the route being flown is checked against the real tank
 * (neutronFuelWatch.ts) and the real range (neutronJumpGuard.ts).
 */
export const LAW_MARGIN = 0.003;

/** How far one supercharge is planned to go: its reach, less the margin. */
export function superchargeReach(rangeLy: number, boost: number, margin = SUPERCHARGE_MARGIN): number {
  return boost * rangeLy * (1 - margin);
}

/**
 * The jumps a way of `ly` takes, the first one supercharged from a neutron star. Normal jumps as the game plots them,
 * star to star ({@link jumpsForLy}); the one after a supercharge may be a full one: the 2 % the supercharge is counted
 * short there, whatever the `margin` of one that goes all the way, leave room for the star between.
 */
export function jumpsFrom(
  fromNeutron: boolean,
  ly: number,
  rangeLy: number,
  boost: number,
  margin = SUPERCHARGE_MARGIN,
): { jumps: number; boosted: number } {
  if (ly <= 0) return { jumps: 0, boosted: 0 };
  if (!fromNeutron) return { jumps: jumpsForLy(ly, rangeLy), boosted: 0 };
  if (ly <= superchargeReach(rangeLy, boost, margin)) return { jumps: 1, boosted: 1 };
  return { jumps: 1 + jumpsForLy(ly - superchargeReach(rangeLy, boost), rangeLy), boosted: 1 };
}

/** The jumps to a place that is flown to: one at least, however near. The one count behind every "per jump". */
export const jumpsToReach = (ly: number, rangeLy: number): number => Math.max(1, jumpsForLy(ly, Math.max(1, rangeLy)));

/** A jump range as the game writes it: to the hundredth. A tenth said more than the ship has (43.06 as 43.1). */
export const rangeText = (ly: number): string => ly.toFixed(2);
