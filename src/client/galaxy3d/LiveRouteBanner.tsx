/**
 * The route being flown, at the top of the Neutron and the Spansh drawers alike (review P10, owner 2026-11-05): where
 * it goes, how far along, the next stop, and one Stop. The Spansh drawer's bare "Stop" was always there and could end
 * a Neutron route without saying which.
 */
import { useCallback, useEffect, useState } from "react";
import type { BetweenStopDTO, RouteProgressDTO } from "@shared/dto/neutron";
import { liveProgressText } from "@shared/routeProgress";
import { onServerChange } from "../serverChanges";
import { jsonOrNull } from "../http";
import { starTypeShort } from "@shared/starTypeNames";

export interface LiveRouteView {
  at: number;
  total: number;
  next: string | null;
  destination: string;
  replanning: boolean;
  /** Why the re-plot, when it is the fuel aboard and not the ship leaving the route. */
  replanWhy?: string;
  /** The last re-plot found no fuel-safe neutron way from here and kept the route. */
  noFuelWay?: boolean;
  /** A Spansh fleet carrier route: the carrier's jumps move it on, and the stop is pasted in the carrier's route. */
  carrier?: boolean;
  progress?: RouteProgressDTO;
  /** The next stop is a predicted neutron star, not yet checked: how likely it is one (0-1). */
  nextChance?: number;
  /** Jumps to the next stop, and whether the first is supercharged: past one supercharged jump it is plotted. */
  nextJumps?: number;
  nextBoosted?: boolean;
  /** A predicted stop the game showed not to be a neutron star (null class: flagged), until the next jump. */
  notNeutron?: { name: string; starClass: string | null };
  /** The game plotted more jumps to the next stop than the plan has (neutronJumpGuard.ts), until the next jump. */
  plotTooLong?: { name: string; game: number; planned: number };
}

export function LiveRouteBanner({ view, onStop }: { view: LiveRouteView; onStop: () => void }) {
  return (
    <div className="g3d-menu__section g3d-menu__section--first" data-testid="g3d-live-route">
      <p className="g3d-panel__note">
        {view.carrier ? "Following your carrier" : "Flying a route"} to <strong>{view.destination}</strong>: {liveProgressText(view)}
        {view.next ? (
          <>
            , next <strong>{view.next}</strong>{" "}
            {view.nextChance != null
              ? `(a predicted neutron star, ${Math.round(view.nextChance * 100)} % sure: checked when you target it) `
              : ""}
            {view.carrier
              ? "(on the clipboard when your carrier arrives: paste it in the carrier's galaxy map; F6 copies it again)"
              : (view.nextJumps ?? 1) > 1
                ? (
                    // Bold (owner, 2026-12-04: "we need to SHOW the person that he needs to plot route instead of targeting").
                    <>
                      (on the clipboard: {view.nextBoosted ? "supercharge, then " : ""}
                      <strong>plot to it in the galaxy map</strong>, {view.nextJumps} jumps; F6 copies it again)
                    </>
                  )
                : "(on the clipboard: target it in the galaxy map, don't plot to it; F6 copies it again)"}
          </>
        ) : null}
        .
      </p>
      {view.notNeutron ? (
        <p className="g3d-panel__note g3d-panel__note--warn">
          {view.notNeutron.name}{" "}
          {view.notNeutron.starClass ? `is not a neutron star (class ${starTypeShort(view.notNeutron.starClass)})` : "was flagged as not a neutron star"}:
          the route is plotted again without it.
        </p>
      ) : null}
      {view.plotTooLong ? (
        <p className="g3d-panel__note g3d-panel__note--warn">
          The game plots {view.plotTooLong.game} jumps to {view.plotTooLong.name}; the plan has {view.plotTooLong.planned}.
          Set the galaxy map to fastest routes, or check the ship&apos;s jump range (cargo, modules).
        </p>
      ) : null}
      {view.replanning ? (
        <p className="g3d-panel__note">
          {view.replanWhy ? `${view.replanWhy[0]!.toUpperCase()}${view.replanWhy.slice(1)}` : "Off the route"}: re-plotting from where
          you are…
        </p>
      ) : null}
      {view.noFuelWay && !view.replanning ? (
        <p className="g3d-panel__note">
          Too little fuel for a neutron way from here: scoop a star nearby, and the route re-plots once the tank is fuller.
        </p>
      ) : null}
      <button
        type="button"
        className="btn-top-toggle g3d-neutron-stop"
        title="Ends the route: the HUD, the clipboard line and the line on the map clear"
        onClick={onStop}
      >
        ■ Stop flying this route
      </button>
    </div>
  );
}

/** What of `/api/neutron/live` the drawers read: the route, its stops, and the game's own plot to the next one. */
interface LiveRoute {
  view: LiveRouteView | null;
  hops: readonly { name: string }[] | null;
  plotted: { hop: number; stops: readonly BetweenStopDTO[] } | null;
}
const NOT_FLYING: LiveRoute = { view: null, hops: null, plotted: null };

/** The route being flown, read on open and whenever the server says it changed; `refresh` after flying or stopping. */
export function useLiveRoute(): LiveRoute & { refresh: () => void } {
  const [live, setLive] = useState<LiveRoute>(NOT_FLYING);
  const refresh = useCallback(() => {
    void fetch("/api/neutron/live")
      .then(jsonOrNull<Partial<LiveRoute> & { active?: boolean }>)
      .then((j) => j && setLive(j.active && j.view ? { view: j.view, hops: j.hops ?? null, plotted: j.plotted ?? null } : NOT_FLYING))
      .catch(() => undefined);
  }, []);
  useEffect(refresh, [refresh]);
  useEffect(() => onServerChange("neutron-live", refresh), [refresh]);
  return { ...live, refresh };
}
