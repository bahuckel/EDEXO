/**
 * The Neutron drawer's one table of hops (review P8, owner 2026-11-05: one table for a plan and for the route being
 * flown, where there were two that had drifted apart). A plan made in the drawer lists every hop, the next one marked
 * once it is flown; a route started elsewhere (the Spansh drawer, a restart, a re-plot in flight) lists the stops ahead
 * (owner, 2026-11-05: a guild mate's route was on the map and the clipboard, and the drawer listed none of its jumps),
 * with the fuel and the FSD's health the plan expects where it has them (EDEXO's plans; Spansh's routes have neither).
 * Every jump is a row of its own: the stars between two stops too, by name where a known system fits (useBetween.ts).
 */
import { Fragment, type ReactNode } from "react";
import { Check, FlaskConical, Fuel, X, Zap } from "lucide-react";
import type { BetweenAskDTO, BetweenStopDTO } from "@shared/dto/neutron";
import { fmtLy } from "@shared/format";
import { fsdPercent } from "@shared/fsdWear";
import { CopySystemButton } from "../CopySystemButton";
import { betweenKey, useBetween } from "../neutronDrawer/useBetween";
import type { NeutronMark } from "./neutronMarks";

/** A hop of a plan or of the live route (server/neutronLive.ts LiveHop). */
export type LiveStop = NeutronMark & {
  scoopLs?: number | null;
  scoopOnWay?: boolean;
  inject?: { tier: "basic" | "standard" | "premium"; count: number } | null;
  jumpsLeft?: number;
  /** The plan's fuel in tonnes: left on arrival, spent since the stop before, and the most a normal jump spends. */
  fuelT?: { left: number; used: number; jump: number };
  /** The neutron star is not where the ship arrives: star `body`, this far on. */
  second?: { ls: number; body: string };
  fsdHealth?: number | null;
  /** The unboosted range its jumps are planned with (ly). */
  rangeLy?: number;
  /** A plan's: the light years from the hop before (else worked out from the positions). */
  distanceLy?: number;
  address?: number;
  /** A predicted neutron star nobody has logged (server/predictedNeutrons.ts): how likely it is one, 0-1. */
  chance?: number;
};

type Pt = { x: number; y: number; z: number };

const TIER: Record<string, string> = { basic: "Basic", standard: "Standard", premium: "Premium" };
const apart = (a: Pt, b: Pt) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);

/** The game's own plot to the next stop (server/neutronBetween.ts betweenFromPlot): what is flown. */
export interface Plotted {
  hop: number;
  stops: readonly BetweenStopDTO[];
}

/** The way from the stop before as jumps to work out; null for a single jump. */
function stretchOf(prev: LiveStop | undefined, h: LiveStop, boost: number, rangeLy: number | null): BetweenAskDTO | null {
  if (!prev || h.jumps < 2 || apart(prev, h) <= 0) return null;
  return {
    from: { x: prev.x, y: prev.y, z: prev.z },
    to: { name: h.name, x: h.x, y: h.y, z: h.z },
    jumps: h.jumps,
    boosted: h.boosted > 0,
    rangeLy: h.rangeLy ?? rangeLy,
    boost,
    scoop: h.scoopOnWay === true,
    inject: h.inject ? { tier: h.inject.tier, count: h.inject.count } : null,
  };
}

function Boosted({ title }: { title: string }) {
  return (
    <span title={title}>
      <Zap className="g3d-neutron-ico" aria-label="Supercharged" />{" "}
    </span>
  );
}
function Injected({ tier }: { tier: string }) {
  return (
    <span className="g3d-neutron-inject" title={`With a ${TIER[tier]} FSD injection: the stretch takes one jump fewer with them`}>
      <FlaskConical className="g3d-neutron-ico" aria-hidden="true" /> {TIER[tier]}{" "}
    </span>
  );
}

/** How far a jump goes; by what range it was planned: with a part tank the ship reaches past its full tank's. */
function Length({ ly, h }: { ly: number | null; h: LiveStop }) {
  const planned = h.rangeLy ? `Planned with ${h.rangeLy.toFixed(1)} ly for a normal jump, the range with the fuel aboard at the stop before` : undefined;
  return (
    <span className="dim" title={planned}>
      {ly ? fmtLy(ly) : ""}
    </span>
  );
}

/** `most`: a normal jump, counted at the most one takes (the game picks its star). */
type JumpFuel = { left: number; used: number; most: boolean };

/** A stretch's fuel, jump by jump as the plan counts it: every normal jump the most one spends, the supercharged one the rest. */
function jumpFuel(h: LiveStop, rows: number): JumpFuel[] | null {
  const t = h.fuelT;
  // Scooped somewhere on the way, or the game plots another number of jumps: only what is left at the stop is known.
  if (!t || h.scoopOnWay || (rows > 1 && rows !== h.jumps)) return null;
  const normal = rows - (h.boosted > 0 ? 1 : 0);
  const each = normal > 0 ? Math.min(t.jump, t.used / normal) : 0;
  let left = t.left + t.used;
  return Array.from({ length: rows }, (_, k) => {
    const most = !(h.boosted > 0 && k === 0);
    const used = most ? each : t.used - normal * each;
    left -= used;
    return { left: Math.max(0, left), used, most };
  });
}

function FuelCell({ f }: { f: JumpFuel | null }) {
  if (!f) return <td />;
  return (
    <td className="g3d-neutron-tonnes">
      {f.left.toFixed(1)} t{f.used >= 0.05 ? <small className="dim">{f.most ? "max " : "−"}{f.used.toFixed(1)} t</small> : null}
    </td>
  );
}

/** One star between two stops: a jump to somewhere on the way, by name where a known system fits. */
function BetweenRow({ s, k, h, plotted, more, fuel, fsd, onFocus }: { s: BetweenStopDTO | null; k: number; h: LiveStop; plotted: boolean; more: string; /** Undefined: no such column. */ fuel: JumpFuel | null | undefined; fsd: boolean; onFocus: (p: Pt) => void }) {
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
      {fuel !== undefined ? <FuelCell f={fuel} /> : null}
      {fsd ? <td /> : null}
    </tr>
  );
}

export function NeutronHopTable<H extends LiveStop>({
  hops,
  from = 0,
  next = null,
  onFocus,
  fsdWarn = 0.8,
  worth,
  reach,
  verdict,
  boost = 4,
  rangeLy = null,
  plotted = null,
}: {
  hops: H[];
  /** The first hop listed: 0 for a whole plan, the one after the stop reached for the stops ahead. */
  from?: number;
  /** The hop flown to next, marked; null when nothing is flown. */
  next?: number | null;
  onFocus: (p: Pt) => void;
  fsdWarn?: number;
  /** A line under the system: what the stop is worth (a plan's, from Spansh). */
  worth?: (h: H) => ReactNode;
  /** More for a supercharged jump's title: how far the ship reaches there. */
  reach?: (h: H) => string;
  /**
   * "Real neutron: ✓ ✗" on the predicted stops from hop `from` on, in place of the Spansh line (owner, 2026-11-30:
   * "an option to exclude it from the list if its not neutron and replot without it. Instead of 'not on Spansh:
   * Nobody reported it' - Show a 'Real Neutron:' 'Checkmark' 'X'"). `state`: found one (true), not one (false), or not
   * yet (null). Absent: no buttons.
   */
  verdict?: { from?: number; state: (h: H) => boolean | null; onVerdict: (h: H, neutron: boolean) => void };
  /** What a supercharge multiplies the range by, and the range of a hop that does not say its own (ly). */
  boost?: number;
  rangeLy?: number | null;
  /** The game's own plot to one of the stops, in place of the plan's jumps to it. */
  plotted?: Plotted | null;
}) {
  const rows = hops.slice(from);
  const stretches = rows.map((h, k) => stretchOf(hops[from + k - 1], h, boost, rangeLy));
  const between = useBetween(stretches.filter((s, k): s is BetweenAskDTO => s != null && plotted?.hop !== from + k));
  const fuel = rows.some((h) => h.fuelT != null || h.jumpsLeft != null);
  const fsd = rows.some((h) => h.fsdHealth != null);
  return (
    <table className="fdb-table g3d-neutron-table">
      <thead>
        <tr>
          <th>#</th>
          <th>System</th>
          <th title="How far each jump goes">Jump</th>
          {fuel ? <th title="Tonnes left in the tank after the jump, and what the jump takes. A normal jump is counted at the most one can take; a shorter one takes less">Fuel</th> : null}
          {fsd ? <th>FSD</th> : null}
        </tr>
      </thead>
      <tbody>
        {rows.map((h, k) => {
          const i = from + k;
          const prev = hops[i - 1];
          const own = plotted?.hop === i;
          const ask = stretches[k];
          const known = own ? plotted.stops : ask ? between(betweenKey(ask)) : [];
          // Every jump before the one to the stop itself; not worked out yet: a row without a star.
          const stars = Array.from({ length: own ? known.length : Math.max(0, h.jumps - 1) }, (_, n) => known[n] ?? null);
          const before = stars.length ? stars[stars.length - 1] : prev;
          const ly = !stars.length ? (h.distanceLy ?? (prev ? apart(prev, h) : 0)) : before ? apart(before, h) : 0;
          // The last of the stretch is supercharged or injected when the ones before it do not take that.
          const boosted = h.boosted > 0 && !stars.length;
          const injected = !own && h.inject && h.inject.count >= h.jumps - (h.boosted > 0 ? 1 : 0) ? h.inject.tier : null;
          const burnt = jumpFuel(h, stars.length + 1);
          const isNext = i === next;
          const cls = [h.kind === "waypoint" ? "is-waypoint" : "", isNext ? "is-next" : ""].filter(Boolean).join(" ");
          const more = reach ? ` ${reach(h)}` : "";
          // A predicted stop nobody has logged: the Spansh line would only say so; the verdict stands in its place.
          const predicted = h.chance != null && h.address != null;
          const w = predicted ? null : worth?.(h);
          const asked = predicted && verdict && i >= (verdict.from ?? 0);
          const found = asked ? verdict.state(h) : null;
          return (
            <Fragment key={`${h.name}-${i}`}>
            {stars.map((s, n) => (
              <BetweenRow key={n} s={s} k={n} h={h} plotted={own} more={more} fuel={fuel ? (burnt?.[n] ?? null) : undefined} fsd={fsd} onFocus={onFocus} />
            ))}
            <tr className={cls || undefined}>
              <td>{i}</td>
              <td>
                <button type="button" className="g3d-linkbtn" onClick={() => onFocus(h)}>
                  {h.name}
                </button>{" "}
                <CopySystemButton system={h.name} />
                {isNext ? <span className="dim"> · next</span> : null}
                {h.second ? (
                  <small className="g3d-neutron-second" title="The ship arrives at another star of the system: fly on to this one to supercharge">
                    {" "}
                    <Zap className="g3d-neutron-ico" aria-hidden="true" /> neutron star {h.second.body}, {Math.round(h.second.ls)} ls from arrival
                  </small>
                ) : null}
                {h.chance != null ? (
                  <span
                    className="g3d-neutron-predicted"
                    title={`A predicted neutron star nobody has logged: ${Math.round(h.chance * 100)} % sure. When you fly the route, EDEXO checks it as you target it in the galaxy map and plots again without it if it is not one.`}
                  >
                    {" "}≈ neutron {Math.round(h.chance * 100)} %
                  </span>
                ) : null}
                {asked ? (
                  <small className="g3d-neutron-worth g3d-neutron-verdict">
                    Real neutron:{" "}
                    <button
                      type="button"
                      className={`g3d-linkbtn g3d-neutron-yes${found === true ? " is-on" : ""}`}
                      title="It is a neutron star (the game's galaxy map shows it): noted for EDEXO's predictions"
                      aria-label="Real neutron star"
                      aria-pressed={found === true}
                      onClick={() => verdict!.onVerdict(h, true)}
                    >
                      <Check className="g3d-neutron-ico" aria-hidden="true" />
                    </button>{" "}
                    <button
                      type="button"
                      className={`g3d-linkbtn g3d-neutron-no${found === false ? " is-on" : ""}`}
                      title="It is not a neutron star: noted for EDEXO's predictions, left out, and the route plotted again without it"
                      aria-label="Not a neutron star"
                      aria-pressed={found === false}
                      onClick={() => verdict!.onVerdict(h, false)}
                    >
                      <X className="g3d-neutron-ico" aria-hidden="true" />
                    </button>
                  </small>
                ) : null}
                {w ? <small className="g3d-neutron-worth">{w}</small> : null}
                {h.refuel ? (
                  <span
                    className="g3d-neutron-fuel"
                    title={
                      h.refuelHalf
                        ? "Scoop the system's own star to half a tank before supercharging: the lighter ship reaches the next stops, a full tank would not"
                        : "Scoop the system's own star before supercharging"
                    }
                  >
                    {" "}
                    <Fuel className="g3d-neutron-ico" aria-hidden="true" /> {h.refuelHalf ? "scoop to half" : "scoop"}
                    {h.scoopLs != null ? ` (${h.scoopLs.toLocaleString("en-US")} ls)` : ""}
                  </span>
                ) : null}
                {h.scoopOnWay ? (
                  <span className="g3d-neutron-fuel" title="More normal jumps than the tank holds: scoop a K G B F O A M star on the way">
                    {" "}
                    <Fuel className="g3d-neutron-ico" aria-hidden="true" /> on the way
                  </span>
                ) : null}
              </td>
              <td>
                {boosted ? <Boosted title={`One supercharged jump.${more}`} /> : null}
                {injected ? <Injected tier={injected} /> : null}
                <Length ly={ly} h={h} />
              </td>
              {!fuel ? null : h.fuelT ? (
                <FuelCell f={burnt?.[stars.length] ?? { left: h.fuelT.left, used: 0, most: false }} />
              ) : (
                <td className="g3d-neutron-tonnes">{h.jumpsLeft != null ? `${h.jumpsLeft} ${h.jumpsLeft === 1 ? "jump" : "jumps"}` : ""}</td>
              )}
              {fsd ? (
                <td className={h.fsdHealth != null && h.fsdHealth < fsdWarn ? "is-warn" : undefined}>
                  {h.fsdHealth != null ? `${fsdPercent(h.fsdHealth)} %` : ""}
                </td>
              ) : null}
            </tr>
            </Fragment>
          );
        })}
      </tbody>
    </table>
  );
}

/** The stops ahead on the route being flown, when it is not the plan in the drawer's table. */
export function NeutronLiveStops({
  hops,
  at,
  onFocus,
  fsdWarn,
  verdict,
  boost,
  rangeLy,
  plotted,
}: {
  hops: LiveStop[];
  at: number;
  onFocus: (p: Pt) => void;
  fsdWarn?: number;
  boost?: number;
  rangeLy?: number | null;
  plotted?: Plotted | null;
  /** "Real neutron: ✓ ✗" on the predicted stops ahead. */
  verdict?: { state: (h: LiveStop) => boolean | null; onVerdict: (h: LiveStop, neutron: boolean) => void };
}) {
  const ahead = hops.length - 1 - at;
  if (ahead <= 0) return null;
  return (
    <div className="g3d-menu__section" data-testid="g3d-neutron-live">
      <p className="g3d-panel__note">
        <strong>{ahead}</strong> stop{ahead === 1 ? "" : "s"} ahead of {hops.length - 1} on the route being flown
      </p>
      <NeutronHopTable
        hops={hops}
        from={at + 1}
        next={at + 1}
        onFocus={onFocus}
        fsdWarn={fsdWarn}
        boost={boost}
        rangeLy={rangeLy}
        plotted={plotted}
        {...(verdict ? { verdict: { from: at + 1, ...verdict } } : {})}
      />
    </div>
  );
}
