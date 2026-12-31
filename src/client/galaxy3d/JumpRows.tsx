/**
 * What the two tables of a route's jumps share, EDEXO's (NeutronHopTable.tsx) and a Spansh route's (SpanshStopTable.tsx):
 * a jump's length, its supercharge or injection, and the row of a star between two stops.
 */
import type { ReactNode } from "react";
import { FlaskConical, Zap } from "lucide-react";
import type { BetweenStopDTO } from "@shared/dto/neutron";
import { fmtLy } from "@shared/format";
import { CopySystemButton } from "../CopySystemButton";

type Pt = { x: number; y: number; z: number };
type Tier = "basic" | "standard" | "premium";

/** The stop a stretch leads to, as far as its jumps' rows need it. */
export interface StretchEnd {
  name: string;
  boosted: number;
  inject?: { tier: Tier; count: number } | null;
  /** The unboosted range its jumps are planned with (ly); `jumpsLeft`: an EDEXO plan's, by the fuel aboard. */
  rangeLy?: number;
  jumpsLeft?: number;
}

const TIER: Record<Tier, string> = { basic: "Basic", standard: "Standard", premium: "Premium" };

export function Boosted({ title }: { title: string }) {
  return (
    <span title={title}>
      <Zap className="g3d-neutron-ico" aria-label="Supercharged" />{" "}
    </span>
  );
}

export function Injected({ tier }: { tier: Tier }) {
  return (
    <span className="g3d-neutron-inject" title={`With a ${TIER[tier]} FSD injection: the stretch takes one jump fewer with them`}>
      <FlaskConical className="g3d-neutron-ico" aria-hidden="true" /> {TIER[tier]}{" "}
    </span>
  );
}

/** The jumps one row stands for: `first` to `last` of the stretch, from 0. More than one: no system is known at the places before. */
export interface Listed {
  first: number;
  last: number;
  /** How far they go together; null: not worked out yet. */
  ly: number | null;
}

const apart = (a: Pt, b: Pt) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);

/**
 * A stretch as it is listed: every star on the way that has a name, then the stop itself (`end`). A place where no
 * system is known is no row: its jump counts with the next one's ("2 jumps", and how far they go together). A star of null is one not
 * worked out yet.
 */
export function listJumps(stars: readonly (BetweenStopDTO | null)[], from: Pt | null | undefined, to: Pt): { rows: (Listed & { star: BetweenStopDTO | null })[]; end: Listed } {
  const rows: (Listed & { star: BetweenStopDTO | null })[] = [];
  let at = from ?? null;
  let first = 0;
  stars.forEach((star, k) => {
    if (star && star.name == null) return;
    rows.push({ star, first, last: k, ly: !star ? null : first === k || !at ? star.ly : apart(at, star) });
    at = star;
    first = k + 1;
  });
  return { rows, end: { first, last: stars.length, ly: at ? apart(at, to) : null } };
}

/** The injection the plan counts on for one of these jumps; null: none. */
export function injectionOf(h: StretchEnd, { first, last }: Listed): Tier | null {
  const charged = h.boosted > 0 ? 1 : 0;
  return h.inject && last >= charged && Math.max(0, first - charged) < h.inject.count ? h.inject.tier : null;
}

/** How far a jump goes, or several to one named system; by what range it was planned: with a part tank the ship reaches past its full tank's. */
export function Length({ jump, h }: { jump: Listed; h?: StretchEnd }) {
  const planned = h?.rangeLy ? `Planned with ${h.rangeLy.toFixed(1)} ly for a normal jump${h.jumpsLeft != null ? ", the range with the fuel aboard at the stop before" : ""}` : undefined;
  const n = jump.last - jump.first + 1;
  const title = n > 1 && h ? `EDEXO-API has no system to name on this part of the way. Pick ${h.name} in the galaxy map, and the game plots these jumps.` : planned;
  return (
    <span className="dim" title={title}>
      {!jump.ly ? null : n > 1 ? (
        <>
          {n} jumps <small>{fmtLy(jump.ly)}</small>
        </>
      ) : (
        fmtLy(jump.ly)
      )}
    </span>
  );
}

/** A known star between two stops, with the jumps to it. `children`: the table's own cells. */
export function BetweenRow({
  s,
  jump,
  h,
  plotted = false,
  more = "",
  onFocus,
  children,
}: {
  /** Null: not worked out yet. */
  s: BetweenStopDTO | null;
  jump: Listed;
  h: StretchEnd;
  /** From the game's own plot: the plan's injections are not in it. */
  plotted?: boolean;
  /** More for the supercharged jump's title. */
  more?: string;
  onFocus: (p: Pt) => void;
  children?: ReactNode;
}) {
  const injected = plotted ? null : injectionOf(h, jump);
  return (
    <tr className="is-between">
      <td title={`Jump ${jump.last + 1} on the way to ${h.name}`}>·</td>
      <td>
        {s?.name ? (
          <>
            <button type="button" className="g3d-linkbtn" onClick={() => onFocus(s)}>
              {s.name}
            </button>{" "}
            <CopySystemButton system={s.name} />
            {s.star ? <small className="dim"> {s.star}{s.scoop ? " · scoopable" : ""}</small> : null}
          </>
        ) : (
          <span className="dim">…</span>
        )}
      </td>
      <td>
        {jump.first === 0 && h.boosted > 0 ? <Boosted title={`One supercharged jump.${more}`} /> : null}
        {injected ? <Injected tier={injected} /> : null}
        <Length jump={jump} h={h} />
      </td>
      {children}
    </tr>
  );
}
