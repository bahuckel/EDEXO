/**
 * The Neutron route drawer's settings (NeutronDrawer.tsx): the ship's range, supercharge, tank, fuel and FSD health,
 * the plan's switches (order, half tank, reserve, Jumponium, predicted neutron stars) and the Plan button.
 */
import { STAR_PREDICTIONS_WHERE } from "@shared/starPredictions";
import { MenuCheck, MenuRow } from "../galaxy3d/G3dMenu";
import { pct, type RouteDTO, type Ship, type Status } from "./neutronTypes";

export function NeutronPlanSettings({
  ship,
  status,
  route,
  busy,
  error,
  waypointCount,
  range,
  setRange,
  boost,
  setBoost,
  tank,
  setTank,
  optimise,
  setOptimise,
  halfTank,
  setHalfTank,
  reservePct,
  setReservePct,
  reserveText,
  setReserveText,
  useJump,
  setUseJump,
  predictionsOff,
  usePredicted,
  setUsePredicted,
  minPct,
  setMinPct,
  downloadFacts,
  plan,
}: {
  ship: Ship | null;
  status: Status | null;
  route: RouteDTO | null;
  busy: boolean;
  error: string | null;
  /** The ship's place and the stops: a plan needs two. */
  waypointCount: number;
  range: string;
  setRange: (v: string) => void;
  boost: number | null;
  setBoost: (v: number) => void;
  tank: string;
  setTank: (v: string) => void;
  optimise: boolean;
  setOptimise: (v: boolean) => void;
  halfTank: boolean;
  setHalfTank: (v: boolean) => void;
  reservePct: number;
  setReservePct: (v: number) => void;
  reserveText: string;
  setReserveText: (v: string) => void;
  useJump: boolean;
  setUseJump: (v: boolean) => void;
  predictionsOff: boolean;
  usePredicted: boolean;
  setUsePredicted: (v: boolean) => void;
  minPct: number;
  setMinPct: (v: number) => void;
  downloadFacts: () => void;
  plan: () => Promise<RouteDTO | null>;
}) {
  return (
    <div className="g3d-menu__section">
      <MenuRow
        label="Jump range"
        hint={`Laden, unboosted, with a full tank, as your jumps show it (change it for another ship); a supercharge reaches ${(boost ?? ship?.boostFactor) === 6 ? "six times this (the Mk II SCO drive)" : "four times this"}, and further on a part tank`}
      >
        <input
          className="g3d-input g3d-row__val"
          inputMode="decimal"
          value={range}
          onChange={(e) => setRange(e.target.value)}
          aria-label="Jump range (ly)"
        />
      </MenuRow>
      <MenuRow
        label="Supercharge"
        hint={
          ship?.shipKnown === false
            ? "Neither your ship's drive nor its type is one the app knows yet (a game update?): ×4 unless you pick ×6, and your pick is remembered"
            : "From your ship's frame shift drive, as the game writes it at login: ×6 with the Mk II SCO drive (the Caspian Explorer's), ×4 with any other. Pick another for a range typed in for another ship"
        }
      >
        <select
          className="g3d-select g3d-row__val"
          value={String(boost ?? ship?.boostFactor ?? 4)}
          onChange={(e) => setBoost(Number(e.target.value))}
          aria-label="Supercharge"
        >
          <option value="4">×4</option>
          <option value="6">×6 (Mk II SCO drive)</option>
        </select>
      </MenuRow>
      <MenuRow
        label="Jumps a tank"
        hint="Full-range jumps a full tank does, from your drive's fuel per jump and the tank (Loadout)"
      >
        <input
          className="g3d-input g3d-row__val"
          inputMode="numeric"
          value={tank}
          onChange={(e) => setTank(e.target.value)}
          aria-label="Jumps per tank"
        />
      </MenuRow>
      <MenuRow
        label="Fuel now"
        hint="The main tank the plan starts from: live while the game runs, else the last your journals said (a jump, a scoop, a refuel); a full tank only when nothing is known"
      >
        <span className="g3d-row__val">{ship?.fuelNowT != null ? `${ship.fuelNowT.toFixed(1)} t` : "Full tank"}</span>
      </MenuRow>
      {/* Where the figure comes from on a line of its own: in the value box it ran over the label (1.3.4 tour). */}
      {ship?.fuelNowT == null || ship.fuelNowFrom === "last" ? (
        <p className="g3d-panel__note">
          {ship?.fuelNowT == null
            ? "Fuel unknown: planned from a full tank."
            : `Last known${ship.fuelNowAt ? ` ${new Date(ship.fuelNowAt).toLocaleString([], { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" })}` : ""} (the game is not running).`}
        </p>
      ) : null}
      <MenuRow
        label="FSD health"
        hint="The last Loadout's, less the supercharges since; under 80 % the plan says to repair"
      >
        <span className="g3d-row__val">{pct(ship?.fsdHealth ?? null)}</span>
      </MenuRow>
      {/* The wear on its own line: in the value box it pushed the label out of the row (owner, 2026-10-13). */}
      {ship ? (
        <p className="g3d-panel__note">
          {(ship.wearPerBoost * 100).toFixed(2)} % wear a supercharge
          {ship.wearFrom === "ship"
            ? " (this ship's, from its Loadouts)"
            : ship.wearFrom === "drive"
              ? " (from other ships with this drive, until this one has three supercharges between two Loadouts)"
              : ship.wearMk2Default
                ? " (the Mk II drive's, from one run: 98.07 % after 41 supercharges; this ship's own once a Loadout shows it)"
                : " (estimate, until this ship has three supercharges between two Loadouts)"}{" "}
          · this ship supercharges ×{ship.boostFactor}
          {ship.wearFrom !== "ship" ? (
            <>
              <br />
              To measure it: make three or more neutron supercharges without a repair, then open Outfitting (or log out
              and in) so the game writes the drive's health.
            </>
          ) : null}
        </p>
      ) : null}
      <MenuCheck
        label="Optimise the order"
        hint="The stops in the shortest order; the first and the last stay where they are"
        on={optimise}
        set={setOptimise}
      />
      <MenuCheck
        label="Scoop to half a tank where it saves jumps"
        hint="A lighter ship jumps further: refuel stops may scoop to half a tank where the next supercharges then reach further (Spansh's way). A jump or two fewer on a long trip at most, for more scoop stops, and often none with a small tank; the plan says “scoop to half” where it counts on it, and a full tank there falls short."
        on={halfTank}
        set={setHalfTank}
        disabled={busy}
        note={route && halfTank ? `(${route.hops.filter((h) => h.refuelHalf).length} of ${route.refuels} stops)` : undefined}
      />
      <MenuRow
        label="Keep in the tank"
        hint="No jump arrives with less than this share of the tank (up to 50 %), so the plan scoops sooner: 0 % is the fastest (a jump's fuel to spare), more is calmer. A re-plot in flight keeps it."
      >
        <span className="g3d-reserve">
          <input
            type="range"
            className="g3d-row__range"
            min={0}
            max={50}
            step={1}
            value={reservePct}
            onChange={(e) => setReservePct(Number(e.target.value))}
            aria-label="Fuel reserve slider"
          />
          <input
            className="g3d-input g3d-reserve__num"
            type="text"
            inputMode="numeric"
            value={reserveText}
            onChange={(e) => {
              setReserveText(e.target.value);
              const t = e.target.value.replace("%", "").trim();
              const v = Math.round(Number(t));
              if (t !== "" && Number.isFinite(v)) setReservePct(Math.min(50, Math.max(0, v)));
            }}
            onBlur={() => setReserveText(String(reservePct))}
            aria-label="Fuel reserve (per cent of the tank)"
          />
          <span aria-hidden="true">%</span>
        </span>
      </MenuRow>
      <MenuCheck
        label="Use Jumponium"
        hint="Plan with FSD injections: on every hop where one takes a jump off its normal jumps (it never adds to a supercharged jump), the cheapest by material, one per jump. The HUD says which to synthesise on the way."
        on={useJump}
        set={setUseJump}
        disabled={busy}
        note={
          route?.jumponium && !route.jumponium.on && route.jumponium.possible
            ? `(−${route.jumponium.possible} jump${route.jumponium.possible === 1 ? "" : "s"} on this route)`
            : undefined
        }
      />
      <MenuCheck
        label="Predicted neutron stars"
        hint={
          predictionsOff
            ? `Star predictions are off: turn them on in ${STAR_PREDICTIONS_WHERE} (Neutron stars only or All stars) to plan with predicted neutron stars.`
            : "Also plan with neutron stars nobody has logged yet, worked out from the systems' addresses between your stops: each shows how sure EDEXO is. Flying the route, EDEXO checks each one as you target it in the galaxy map, says so on the HUD when it is not one, and plots again without it. From EDDN-scanned boxels they are right about 99 % of the time; from a boxel's height alone about 57-72 %."
        }
        on={usePredicted && !predictionsOff}
        set={setUsePredicted}
        disabled={busy || predictionsOff}
      />
      {predictionsOff ? (
        <p className="g3d-panel__note">
          Star predictions are off: turn them on in {STAR_PREDICTIONS_WHERE} to plan with predicted neutron stars.
        </p>
      ) : null}
      {usePredicted && !predictionsOff && status?.facts && !status.facts.present ? (
        <p className="g3d-panel__note">
          Predicted neutron stars need the boxel facts table (a 40 MB download):{" "}
          {status.facts.downloading ? (
            `downloading… ${Math.round(status.facts.downloading.done / 1e6)} MB`
          ) : (
            <button type="button" className="g3d-linkbtn" onClick={downloadFacts}>
              download it
            </button>
          )}
          {status.facts.error ? ` (${status.facts.error})` : ""}
        </p>
      ) : null}
      {usePredicted && !predictionsOff ? (
        <MenuRow
          label="At least"
          hint="How sure EDEXO must be that a predicted star is a neutron star to plan with it (50-99 %). At 80 % and up only stars from EDDN-scanned boxels qualify; lower it to about 60 % for more of them, with more re-plots on the way."
        >
          <span className="g3d-reserve">
            <input
              type="range"
              className="g3d-row__range"
              min={50}
              max={99}
              step={1}
              value={minPct}
              onChange={(e) => setMinPct(Number(e.target.value))}
              aria-label="Least chance for a predicted neutron star"
            />
            <span className="g3d-reserve__num">{minPct}</span>
            <span aria-hidden="true">%</span>
          </span>
        </MenuRow>
      ) : null}
      <button
        type="button"
        className="btn-top-toggle"
        onClick={() => void plan()}
        disabled={busy || waypointCount < 2}
      >
        {busy ? "Planning…" : "Plan the route"}
      </button>
      {error ? <p className="g3d-panel__note">{error}</p> : null}
    </div>
  );
}
