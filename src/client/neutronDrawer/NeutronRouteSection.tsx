/**
 * The Neutron route drawer's planned route (NeutronDrawer.tsx): its totals and warnings, the predicted neutron stars
 * and FSD injections it counts on, the stops' worth from Spansh, Fly this route, and the table of hops.
 */
import { FlaskConical } from "lucide-react";
import { fmtCrShort, fmtLy } from "@shared/format";
import { typedNumber } from "@shared/typedNumber";
import { NeutronHopTable, type Plotted } from "../galaxy3d/NeutronHopTable";
import { routeValueLine, type routeTotals, type useRouteValues } from "../routeValues";
import { SYMBOL, TIER_NAME, type NeutronHopDTO, type NeutronVerdict, type Pt, type RouteDTO, type Ship } from "./neutronTypes";

export function NeutronRouteSection({
  route,
  ship,
  range,
  reservePct,
  busy,
  liveActive,
  fly,
  factor,
  fullReach,
  pastFull,
  valuedCount,
  hopsRead,
  hopTotals,
  hopValues,
  flownNext,
  plotted,
  onFocus,
  reachNote,
  verdict,
}: {
  route: RouteDTO;
  ship: Ship | null;
  range: string;
  reservePct: number;
  busy: boolean;
  /** A route is being flown now: Fly replaces it. */
  liveActive: boolean | undefined;
  fly: () => Promise<void>;
  factor: number;
  fullReach: number;
  pastFull: number;
  /** The hops valued from Spansh, and how many of them are read. */
  valuedCount: number;
  hopsRead: number;
  hopTotals: ReturnType<typeof routeTotals>;
  hopValues: ReturnType<typeof useRouteValues>["values"];
  flownNext: number | null;
  /** The game's own plot to the next stop of the route flown. */
  plotted: Plotted | null;
  onFocus: (p: Pt) => void;
  reachNote: (h: NeutronHopDTO) => string;
  verdict: NeutronVerdict;
}) {
  return (
    <div className="g3d-menu__section">
      <p className="g3d-panel__note">
        <strong>{route.jumps}</strong> jumps ({route.boosted} supercharged) instead of{" "}
        {route.plainJumps} · {fmtLy(route.distanceLy)} · {route.refuels} refuel stop
        {route.refuels === 1 ? "" : "s"}
        {reservePct ? ` · ${reservePct} % kept in the tank` : ""} · {route.ms} ms
      </p>
      {route.predicted ? (
        <p className="g3d-panel__note">
          {!route.predicted.facts
            ? "Predicted neutron stars need the boxel facts table, which is not downloaded yet: planned with the logged ones only."
            : (() => {
                const used = route.hops.filter((h) => h.chance != null).length;
                return used
                  ? `${used} predicted neutron star${used === 1 ? "" : "s"} on the route (marked ≈, from ${Math.round(route.predicted.minChance * 100)} % sure; ${route.predicted.candidates.toLocaleString("en-US")} on the way): each is checked when you target it, and the route is plotted again without one that is not.`
                  : `No predicted neutron star from ${Math.round(route.predicted.minChance * 100)} % sure helps on this route (${route.predicted.candidates.toLocaleString("en-US")} on the way).`;
              })()}
        </p>
      ) : null}
      {route.reserveDropped?.length ? (
        <p className="g3d-panel__note g3d-panel__note--warn">
          No way keeps {reservePct} % in the tank on leg {route.reserveDropped.join(", ")} (too little aboard, or no
          scoopable neutron star in reach): planned without it there.
        </p>
      ) : null}
      <button
        type="button"
        className="btn-top-toggle"
        title="From where you are now: after each jump onto a stop the next stop goes to the clipboard (target it in the game's galaxy map, don't plot a route to it: the game can refuse to plot a full-range jump on a part tank; a stop past one supercharged jump is plotted after supercharging, as the HUD says; F6 copies it again), and the HUD's Next jump says where to scoop and supercharge. Off the route, it is plotted again from where you are. Ends at the last stop, with Stop, or with a boxel run."
        disabled={busy}
        onClick={() => void fly()}
      >
        {liveActive ? "Fly this route instead" : "Fly this route"}
      </button>
      {/* Said, not only in the button's tooltip (owner, 2026-12-04: "right now its not clear at all"). */}
      <p className="g3d-panel__note">
        How to fly it: after each stop the next one goes to the clipboard. Paste it in the game's galaxy map, then{" "}
        <strong>Plot route</strong> when it is more than one jump away (the first stop from a system without a
        supercharge, or a stop past one supercharged jump), or <strong>Set target</strong> when it is one jump away. The
        HUD's Next jump says which, every stop.
      </p>
      {route.repairBefore != null ? (
        <p className="g3d-panel__note g3d-panel__note--warn">
          The FSD is expected under 80 % after stop {route.repairBefore} (
          {route.hops[route.repairBefore]?.name}): repair before going on (Carriers → Stations →
          Repair finds the nearest)
          {route.jumponium?.afmu
            ? `, or with your AFMU in flight (refills you can make: ${route.jumponium.afmu.map((t) => `${t.count} ${t.name}`).join(", ")})`
            : ""}
          .
        </p>
      ) : null}
      {route.jumponium?.on && route.jumponium.plan ? (
        <p className="g3d-panel__note">
          {route.jumponium.plan.saved ? (
            <>
              <FlaskConical className="g3d-neutron-ico" aria-hidden="true" /> FSD injections take{" "}
              {route.jumponium.plan.saved} jump
              {route.jumponium.plan.saved === 1 ? "" : "s"} off (hops marked with the flask):{" "}
              {Object.entries(route.jumponium.plan.used)
                .filter(([, n]) => n)
                .map(([t, n]) => `${n} ${TIER_NAME[t]}`)
                .join(", ")}
              , needing{" "}
              {Object.entries(route.jumponium.plan.needs)
                .map(([k, n]) => {
                  const held = route.jumponium?.held?.[k];
                  return `${SYMBOL[k] ?? k} ${n}${held != null ? ` (${held} aboard)` : ""}`;
                })
                .join(", ")}
              .{" "}
              {route.jumponium.short
                ? `${route.jumponium.short} more hop${route.jumponium.short === 1 ? "" : "s"} would get shorter with more materials. `
                : ""}
              Galaxy map → Jumponium for where to find more.
            </>
          ) : route.jumponium.short ? (
            `The materials aboard make no injection this route can use; ${route.jumponium.short} hop${route.jumponium.short === 1 ? "" : "s"} would get shorter with more. Galaxy map → Jumponium for where to find them.`
          ) : (
            "No hop on this route gets shorter with an FSD injection."
          )}
        </p>
      ) : null}
      {pastFull ? (
        <p className="g3d-panel__note">
          {pastFull} supercharged hop{pastFull === 1 ? " goes" : "s go"} past {Math.round(fullReach)} ly (
          {fmtLy(typedNumber(range) || ship?.rangeLy || 0)} × {factor}, a full tank): the tank is part empty there, and
          a lighter ship jumps further. Hover a hop's lightning for its range.
        </p>
      ) : null}
      {route.unsafeLegs.length ? (
        <p className="g3d-panel__note g3d-panel__note--warn">
          No fuel-safe neutron way on leg {route.unsafeLegs.join(", ")}: the game's own plot is used
          there.
        </p>
      ) : null}
      {valuedCount ? (
        <p className="g3d-panel__note" title="From Spansh (others' scans, at 1×): every body scanned, the worthwhile planets mapped, the expected exobiology">
          {hopsRead < valuedCount ? `Reading the stops… ${hopsRead} of ${valuedCount}. ` : ""}
          {hopTotals.known
            ? `${hopTotals.known} discovered: scan ${fmtCrShort(hopTotals.fss)} · map ${fmtCrShort(hopTotals.dss)} · bio ${fmtCrShort(hopTotals.bio)}${hopTotals.missing ? ` · ${hopTotals.missing} bodies missing` : ""}`
            : hopsRead
              ? "None of the stops is on Spansh yet."
              : ""}
        </p>
      ) : null}
      {route.hops.some((h) => h.jumps > 1) ? (
        <p className="g3d-panel__note">
          Between two stops these are systems EDEXO-API knows within your range; where it knows none, the next row says how
          many jumps it is. Plot the stop itself in the galaxy map, and the game may take other stars on the way.
        </p>
      ) : null}
      <NeutronHopTable
        hops={route.hops}
        next={flownNext}
        onFocus={onFocus}
        fsdWarn={ship?.fsdWarn}
        worth={(h) => (h.address != null ? routeValueLine(hopValues.get(h.address)) : null)}
        reach={reachNote}
        boost={factor}
        rangeLy={typedNumber(range) || ship?.rangeLy || null}
        plotted={flownNext != null ? plotted : null}
        verdict={{ from: flownNext ?? 1, ...verdict }}
      />
    </div>
  );
}
