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

/** How far a jump goes; by what range it was planned: with a part tank the ship reaches past its full tank's. */
export function Length({ ly, h }: { ly: number | null; h?: StretchEnd }) {
  const planned = h?.rangeLy ? `Planned with ${h.rangeLy.toFixed(1)} ly for a normal jump${h.jumpsLeft != null ? ", the range with the fuel aboard at the stop before" : ""}` : undefined;
  return (
    <span className="dim" title={planned}>
      {ly ? fmtLy(ly) : ""}
    </span>
  );
}

/** One star between two stops: a jump to somewhere on the way, by name where one is known. `children`: the table's own cells. */
export function BetweenRow({
  s,
  k,
  h,
  plotted = false,
  more = "",
  onFocus,
  children,
}: {
  s: BetweenStopDTO | null;
  /** Its place in the stretch, from 0. */
  k: number;
  h: StretchEnd;
  /** From the game's own plot: the plan's injections are not in it. */
  plotted?: boolean;
  /** More for the supercharged jump's title. */
  more?: string;
  onFocus: (p: Pt) => void;
  children?: ReactNode;
}) {
  const normal = k - (h.boosted > 0 ? 1 : 0);
  return (
    <tr className="is-between">
      <td title={`Jump ${k + 1} on the way to ${h.name}`}>·</td>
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
          <span className="dim" title="EDEXO-API knows no system here that fits the jump, or could not be asked: the game's plot picks a star">
            {s ? "the game picks the star" : "…"}
          </span>
        )}
      </td>
      <td>
        {k === 0 && h.boosted > 0 ? <Boosted title={`One supercharged jump.${more}`} /> : null}
        {!plotted && h.inject && normal >= 0 && normal < h.inject.count ? <Injected tier={h.inject.tier} /> : null}
        <Length ly={s?.ly ?? null} h={h} />
      </td>
      {children}
    </tr>
  );
}
