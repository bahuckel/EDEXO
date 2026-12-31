/**
 * Galaxy map → Neutron route (plan 8, owner 2026-10-13): a route from where the ship is through one or more stops
 * ("always taking into consideration your current location"), by supercharged jumps
 * from neutron star to neutron star, with refuel stops at neutron stars that have a scoopable star of their own and
 * a warning where the FSD's health is expected under 80 %. The ship's range, tank and fuel come from the journals and
 * can be changed; the neutron stars are an optional download beside the galaxy index.
 *
 * The shapes live in neutronDrawer/neutronTypes.ts, what is kept while the drawer is closed in neutronKept.ts, the
 * system search in useSystemSearch.ts, and the drawer's sections in components of their own beside them.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { LiveRouteBanner } from "./galaxy3d/LiveRouteBanner";
import { G3D_HELP, MenuHead } from "./galaxy3d/G3dMenu";
import { keepNeutronMarks, keptNeutronMarks, type NeutronMark } from "./galaxy3d/neutronMarks";
import type { PickOption } from "./galaxy3d/PickList";
import { NeutronLiveStops } from "./galaxy3d/NeutronHopTable";
import { isBool, usePersistedState } from "./usePersistedState";
import { onServerChange } from "./serverChanges";
import { routeTotals, useRouteValues } from "./routeValues";
import { sendJson, jsonOrNull } from "./http";
import { rangeText } from "@shared/jumpRange";
import {
  isBoost,
  isMinPct,
  isReservePct,
  type LiveDTO,
  type NeutronHopDTO,
  type Pt,
  type RouteDTO,
  type Status,
  type Stop,
} from "./neutronDrawer/neutronTypes";
import { kept } from "./neutronDrawer/neutronKept";
import { useSystemSearch, type FoundStop } from "./neutronDrawer/useSystemSearch";
import { NeutronCompared } from "./neutronDrawer/NeutronCompared";
import { NeutronDownloadSection } from "./neutronDrawer/NeutronDownloadSection";
import { NeutronStopsSection } from "./neutronDrawer/NeutronStopsSection";
import { NeutronPlanSettings } from "./neutronDrawer/NeutronPlanSettings";
import { NeutronRouteSection } from "./neutronDrawer/NeutronRouteSection";

export type { NeutronHopDTO } from "./neutronDrawer/neutronTypes";
export { handToNeutron } from "./neutronDrawer/neutronKept";

export function NeutronDrawer({
  onRoute,
  onFocus,
}: {
  onRoute: (marks: NeutronMark[]) => void;
  onFocus: (p: Pt) => void;
}) {
  const [status, setStatus] = useState<Status | null>(null);
  const predictionsOff = status?.starPredictions === "off";
  const [stops, setStops] = useState<Stop[]>(kept.stops);
  const [query, setQuery] = useState("");
  // What the search found: the galaxy map's systems, the stations' (by station name), then Spansh's and EDSM's.
  const [found, setFound] = useState<FoundStop[]>([]);
  const [range, setRange] = useState(kept.range);
  const [tank, setTank] = useState(kept.tank);
  /*
    The supercharge (owner, 2026-10-15; by the drive since 2026-10-20): the FSD in the ship's Loadout picks it (×6 the
    Mk II SCO drive, ×4 every other drive), else the ship type; when neither says, it stays at ×4 and the commander's
    own pick is remembered.
  */
  const [boostPicked, setBoostPicked] = usePersistedState<number | null>("galaxy.neutron.boost", null, isBoost);
  const [boostNow, setBoostNow] = useState<number | null>(kept.boostNow);
  const [optimise, setOptimise] = useState(kept.optimise);
  const [useJump, setUseJump] = usePersistedState("galaxy.neutron.jumponium", false, isBool);
  const [halfTank, setHalfTank] = usePersistedState("galaxy.neutron.halfTank", false, isBool);
  const [reservePct, setReservePct] = usePersistedState("galaxy.neutron.reservePct", 0, isReservePct);
  // Predicted neutron stars nobody has logged (owner, 2026-11-29: "a separate option for it and the %").
  const [usePredicted, setUsePredicted] = usePersistedState("galaxy.neutron.predicted", false, isBool);
  const [minPct, setMinPct] = usePersistedState("galaxy.neutron.predictedMinPct", 80, isMinPct);
  // The reserve as typed: a slider and a box (owner, 2026-11-01: "a slider with the percent field fillable as text").
  const [reserveText, setReserveText] = useState(String(reservePct));
  useEffect(() => setReserveText(String(reservePct)), [reservePct]);
  const [route, setRoute] = useState<RouteDTO | null>(kept.route);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [live, setLive] = useState<LiveDTO | null>(null);
  useEffect(() => {
    Object.assign(kept, { stops, range, tank, boostNow, optimise, route });
  }, [stops, range, tank, boostNow, optimise, route]);
  const draw = useCallback(
    (marks: NeutronMark[]) => {
      keepNeutronMarks(marks);
      onRoute(marks);
    },
    [onRoute],
  );
  // Back from another drawer, or the galaxy tab drawn again: the kept route's line with it.
  useEffect(() => {
    if (keptNeutronMarks().length) onRoute(keptNeutronMarks());
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, as the drawer opens
  }, []);
  // A plan still running when the drawer was closed for another menu: its answer here once it comes.
  useEffect(() => {
    const p = kept.inFlight;
    if (!p) return;
    let open = true;
    setBusy(true);
    void p.then((j) => {
      if (!open) return;
      if (j) {
        setRoute(j);
        setStops(kept.stops);
      }
      setBusy(false);
    });
    return () => {
      open = false;
    };
  }, []);

  const load = () =>
    void fetch("/api/neutron/status")
      .then((r) => r.json())
      .then((j: Status) => setStatus(j))
      .catch((e) => setError(String(e)));
  useEffect(load, []);
  /*
    A route being flown: shown and drawn on the map. Asked again every few seconds while one is flown, so a re-plot
    from where the ship went (server/neutronLive.ts) is drawn, and the end of the route clears the map.
  */
  const readLive = useCallback(() => {
    void fetch("/api/neutron/live")
      .then(jsonOrNull<LiveDTO>)
      .then((j: LiveDTO | null) => {
        if (!j) return;
        setLive(j);
        if (j.version === kept.liveVersion) return;
        const first = kept.liveVersion < 0;
        kept.liveVersion = j.version;
        /*
          A re-plot or the end replaces the plan in the table only when it is the one that was flown: a plan made to
          compare, or before flying a Spansh route, stays (review 2026-11-05: any new version wiped it).
        */
        const flownGone = !first && kept.routeFlown;
        if (flownGone) {
          kept.routeFlown = false;
          setRoute(null);
        }
        if (j.active && j.hops) draw(j.hops);
        // Ended (arrived, stopped, a boxel run) — also while the drawer was closed: no line of it stays (review 1.2.16).
        // The first look with nothing flown leaves the map alone: a Spansh route read meanwhile keeps its line.
        else if (!first) draw(!flownGone && kept.route ? kept.route.hops : []);
      })
      .catch(() => undefined);
  }, [draw]);
  useEffect(readLive, [readLive]);
  // A re-plot, an arrival or a stop from another window (R2, 2026-10-24: was asked every 4 s while flying).
  useEffect(() => onServerChange("neutron-live", readLive), [readLive]);
  /** `ownPlan`: the hops are the plan in the table, now the route being flown. */
  const setFlying = async (body: object, ownPlan = false) => {
    setError(null);
    try {
      const r = await sendJson("/api/neutron/live", body);
      const j = (await r.json()) as LiveDTO & { error?: string };
      if (!r.ok) throw new Error(j.error ?? `Failed (${r.status})`);
      kept.liveVersion = j.version;
      if (ownPlan && j.active) kept.routeFlown = true;
      setLive(j);
      return j;
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      return null;
    }
  };
  /** Stop: nothing of the route stays, on the map, the HUD or the clipboard line (owner, 2026-10-13). */
  const stopFlying = async () => {
    const j = await setFlying({ stop: true, why: "Neutron drawer" });
    if (j && !j.active) {
      // A plan made here and not flown stays, with its line.
      const keep = !kept.routeFlown && kept.route;
      kept.routeFlown = false;
      if (!keep) setRoute(null);
      draw(keep ? keep.hops : []);
    }
  };
  useEffect(() => {
    if (!status?.downloading) return;
    const t = setTimeout(load, 1000);
    return () => clearTimeout(t);
  }, [status]);

  /*
    The route always starts where the ship is (owner, 2026-10-13: "always taking into consideration your current
    location and trying to plot from it to your designated stops"): the stops are the destinations, and where the
    ship is comes from the journals, read again every few seconds while the drawer is open.
  */
  const ship = status?.ship ?? null;
  // A known ship: its own (picking another is for this plan only); an unknown one: the remembered pick, else ×4.
  const boost = boostNow ?? (ship?.shipKnown === false ? (boostPicked ?? 4) : null);
  const setBoost = (v: number) => {
    setBoostNow(v);
    if (ship?.shipKnown === false) setBoostPicked(v);
  };
  /*
    The ship's range and jumps a tank fill the fields, and follow the ship (a refit, another ship) until typed over
    (owner, 2026-10-28: after a refit they only showed after some jumps).
  */
  useEffect(() => {
    if (!ship) return;
    const r = ship.rangeLy ? rangeText(ship.rangeLy) : null;
    const t = ship.jumpsPerTank ? String(ship.jumpsPerTank) : null;
    if (r != null && (!range || range === kept.rangeFromShip)) setRange(r);
    if (t != null && (!tank || tank === kept.tankFromShip)) setTank(t);
    if (r != null) kept.rangeFromShip = r;
    if (t != null) kept.tankFromShip = t;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ship]);
  /** The range to plan with: the ship's own to the last digit while the field holds it, else what is typed there. */
  const planRange = (range === kept.rangeFromShip ? ship?.rangeLy : null) || Number(range) || undefined;
  // A jump or an outfitting changed the ship (R2, 2026-10-24: was asked every 5 s).
  useEffect(() => onServerChange("neutron-status", load), []);
  const from: Stop | null = ship?.position ? { name: ship.system ?? "Your ship", ...ship.position } : null;
  // Handed over from the Spansh drawer: its start is where the ship is, so the plan starts there already.
  useEffect(() => {
    const start = kept.handedStart;
    if (!start || !ship) return;
    kept.handedStart = null;
    if (ship.system && ship.system.toLowerCase() === start.toLowerCase())
      setStops((p) => (p[0]?.name.toLowerCase() === start.toLowerCase() ? p.slice(1) : p));
  }, [ship]);
  // Without a position from the journals (no jump yet), the first stop is where the route starts.
  const waypoints = from ? [from, ...stops] : stops;

  // Any system by name, from the galaxy map, the stations, Spansh and EDSM (neutronDrawer/useSystemSearch.ts).
  useSystemSearch(query, setFound);
  const options: PickOption[] = useMemo(() => found.map((s) => ({ value: s.name, label: s.label ?? s.name })), [found]);
  // Each hop's system valued from Spansh while a route is shown (routeValues.ts), at most the first 150 hops.
  const valued = useMemo(
    () =>
      (route?.hops ?? [])
        .filter((h): h is NeutronHopDTO & { address: number } => typeof h.address === "number")
        .slice(0, 150)
        .map((h) => ({ addr: h.address, name: h.name })),
    [route],
  );
  const { values: hopValues, read: hopsRead } = useRouteValues(valued, valued.length > 0);
  const hopTotals = routeTotals(hopValues.values());

  const move = (i: number, d: number) =>
    setStops((prev) => {
      const j = i + d;
      if (j < 0 || j >= prev.length) return prev;
      const next = [...prev];
      [next[i], next[j]] = [next[j]!, next[i]!];
      return next;
    });

  /*
    A plan takes seconds, and the drawer may close for another menu meanwhile (2026-10-29: the new route's line on the
    map, the old route in the list when it opened again): the answer goes into `kept` itself, not only into this
    drawer's state, which a closed drawer no longer has.
  */
  /** Predicted stops marked ✗ here: left out of every plan from this drawer. */
  const notNeutrons = () => [...kept.verdicts].filter(([, n]) => !n).map(([a]) => a);
  const plan = (): Promise<RouteDTO | null> => {
    const p = planNow();
    kept.inFlight = p;
    void p.finally(() => {
      if (kept.inFlight === p) kept.inFlight = null;
    });
    return p;
  };
  const planNow = async (): Promise<RouteDTO | null> => {
    const seq = ++kept.planSeq;
    kept.planAbort?.abort();
    const ac = (kept.planAbort = new AbortController());
    setBusy(true);
    setError(null);
    try {
      const r = await sendJson("/api/neutron/plan", {
        waypoints,
        rangeLy: planRange,
        jumpsPerTank: Number(tank) || undefined,
        boost: boost ?? undefined,
        optimise,
        useJumponium: useJump,
        halfTank,
        reservePct,
        predicted: usePredicted && !predictionsOff,
        minChancePct: minPct,
        exclude: notNeutrons(),
      }, { signal: ac.signal });
      const j = (await r.json()) as RouteDTO & { error?: string };
      // A newer plan was asked for meanwhile (Use Jumponium flipped twice): this answer is stale (review 1.2.16).
      if (seq !== kept.planSeq) return null;
      if (!r.ok) throw new Error(j.error ?? `Plan failed (${r.status})`);
      kept.route = j;
      kept.routeFlown = false;
      // In the plan's order (optimised), with the addresses the server found for stops picked by name (S-4).
      kept.stops = from ? j.waypoints.slice(1) : j.waypoints;
      setRoute(j);
      setStops(kept.stops);
      draw(j.hops);
      return j;
    } catch (e) {
      if (seq === kept.planSeq) setError(e instanceof Error ? e.message : String(e));
      return null;
    } finally {
      if (seq === kept.planSeq) setBusy(false);
    }
  };
  // Use Jumponium or half a tank flipped with a route on screen: plan it again with (or without) it.
  const jumpSeen = useRef({ useJump, halfTank, usePredicted });
  useEffect(() => {
    const was = jumpSeen.current;
    if (was.useJump === useJump && was.halfTank === halfTank && was.usePredicted === usePredicted) return;
    jumpSeen.current = { useJump, halfTank, usePredicted };
    if (route && waypoints.length >= 2) void plan();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only the toggles replan
  }, [useJump, halfTank, usePredicted]);
  // The reserve changed with a route on screen: planned again once the typing stops.
  const reserveSeen = useRef({ reservePct, minPct });
  /*
    The latest render's plan, stops and route: the timer below fires 600 ms on, and the ones of the render that moved the
    reserve brought back a stop removed in between (review 2026-11-10 F6).
  */
  const latest = useRef({ plan, route, waypoints });
  latest.current = { plan, route, waypoints };
  useEffect(() => {
    const was = reserveSeen.current;
    if (was.reservePct === reservePct && was.minPct === minPct) return;
    const t = setTimeout(() => {
      reserveSeen.current = { reservePct, minPct };
      const now = latest.current;
      // The least chance only matters with predicted neutron stars on.
      if (was.reservePct === reservePct && !usePredicted) return;
      if (now.route && now.waypoints.length >= 2) void now.plan();
    }, 600);
    return () => clearTimeout(t);
    // Only the reserve and the least chance replan; the rest is read from `latest`.
    // eslint-disable-next-line react-hooks/exhaustive-deps -- usePredicted read as it is when the timer fires
  }, [reservePct, minPct]);
  /*
    Fly: from where the ship is now. A plan made somewhere else is made again from here first; the destinations go
    with it, so the server can plot again from wherever the ship goes off the route.
  */
  const fly = async () => {
    let r = route;
    const start = r?.hops[0];
    const moved = !!from && !!start && Math.hypot(start.x - from.x, start.y - from.y, start.z - from.z) > 0.1;
    if (!r || moved) r = await plan();
    if (!r) return;
    await setFlying({
      hops: r.hops,
      plan: {
        targets: r.waypoints.slice(1),
        rangeLy: planRange ?? ship?.rangeLy ?? undefined,
        boost: boost ?? undefined,
        useJumponium: r.jumponium?.on === true,
        halfTank,
        ...(reservePct ? { reserve: reservePct / 100 } : {}),
        // A re-plot in flight keeps the predicted neutron stars, from the same chance, and leaves out the ✗ ones.
        ...(r.predicted ? { predicted: { minChance: r.predicted.minChance } } : {}),
        ...(notNeutrons().length ? { exclude: notNeutrons().map(String) } : {}),
      },
    }, true);
  };
  /*
    "Real neutron: ✓ ✗" on a predicted stop (owner, 2026-11-30: "an option to exclude it from the list if its not
    neutron and replot without it"): logged either way (server/neutronPredictedCheck.ts). On the route being flown the
    server leaves a ✗ out and plots again from the ship; on a plan here, it is planned again without it.
  */
  const [, setVerdictSeen] = useState(0);
  const onVerdict = async (h: { address?: number; name: string; chance?: number }, neutron: boolean) => {
    if (h.address == null) return;
    kept.verdicts.set(h.address, neutron);
    setVerdictSeen((n) => n + 1);
    try {
      const r = await sendJson("/api/neutron/check", { address: h.address, system: h.name, chance: h.chance, neutron });
      const j = (await r.json()) as { flown?: boolean; error?: string };
      if (!r.ok) throw new Error(j.error ?? `Failed (${r.status})`);
      if (j.flown) readLive();
      else if (!neutron && route && waypoints.length >= 2) void plan();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };
  const verdictState = (h: { address?: number }): boolean | null => {
    if (h.address == null) return null;
    const mine = kept.verdicts.get(h.address);
    if (mine != null) return mine;
    if (live?.checked?.includes(String(h.address))) return true;
    if (live?.notNeutron?.includes(String(h.address))) return false;
    return null;
  };
  const verdict = { state: verdictState, onVerdict: (h: { address?: number; name: string; chance?: number }, n: boolean) => void onVerdict(h, n) };

  /*
    A supercharge reaches the range times four (six), and the range grows as the tank empties: a hop leaving with
    part of a tank goes past the full tank's reach (owner, 2026-10-28: "74 ly … x4 is 296 ly, I still see 305 ly
    jumps"). Said on each supercharged hop, and once above the table.
  */
  const factor = boost ?? ship?.boostFactor ?? 4;
  const fullReach = (planRange ?? ship?.rangeLy ?? 0) * factor;
  const reachNote = (h: NeutronHopDTO) =>
    h.rangeLy
      ? `Planned with the fuel aboard as it leaves: ${h.rangeLy.toFixed(1)} ly × ${factor} = ${Math.round(h.rangeLy * factor)} ly reach${fullReach ? ` (a full tank: ${Math.round(fullReach)} ly)` : ""}.`
      : "";
  const pastFull = route
    ? route.hops.filter((h) => h.boosted && h.jumps === 1 && fullReach && h.distanceLy > fullReach + 0.5).length
    : 0;

  const download = () => void fetch("/api/neutron/download", { method: "POST" }).then(load);
  const downloadFacts = () => void fetch("/api/neutron/download-facts", { method: "POST" }).then(load);

  /*
    The route being flown, above everything else: also without the neutron stars downloaded (review 2026-11-05: a
    Spansh route flown on a fresh install showed only "Download neutron stars", no stop and no Stop).
  */
  const flying = live?.active && live.view ? <LiveRouteBanner view={live.view} onStop={() => void stopFlying()} /> : null;
  // The plan in the table is the one flown (made here, not re-plotted since): its next hop is marked there.
  const flownNext = live?.active && live.view && route && kept.routeFlown ? live.view.at + 1 : null;
  // Its stops ahead, unless the table below is that same plan (made here and flown, not re-plotted since).
  const liveStops =
    live?.active && live.view && live.hops && !(route && kept.routeFlown) ? (
      <NeutronLiveStops hops={live.hops} at={live.view.at} onFocus={onFocus} fsdWarn={ship?.fsdWarn} verdict={verdict} boost={factor} rangeLy={ship?.rangeLy} plotted={live.plotted} />
    ) : null;

  return (
    <aside className="g3d-drawer g3d-menu g3d-plan" aria-label="Neutron route" data-testid="g3d-neutron">
      <MenuHead title="Neutron route" help={G3D_HELP.neutron}>
        <NeutronCompared />
      </MenuHead>
      {flying}
      {!status?.present ? (
        <>
          {liveStops}
          <NeutronDownloadSection status={status} flying={!!flying} download={download} />
        </>
      ) : (
        <>
          <NeutronStopsSection
            flying={!!flying}
            from={from}
            stops={stops}
            setStops={setStops}
            move={move}
            onFocus={onFocus}
            options={options}
            setQuery={setQuery}
            found={found}
          />
          <NeutronPlanSettings
            ship={ship}
            status={status}
            route={route}
            busy={busy}
            error={error}
            waypointCount={waypoints.length}
            range={range}
            setRange={setRange}
            boost={boost}
            setBoost={setBoost}
            tank={tank}
            setTank={setTank}
            optimise={optimise}
            setOptimise={setOptimise}
            halfTank={halfTank}
            setHalfTank={setHalfTank}
            reservePct={reservePct}
            setReservePct={setReservePct}
            reserveText={reserveText}
            setReserveText={setReserveText}
            useJump={useJump}
            setUseJump={setUseJump}
            predictionsOff={predictionsOff}
            usePredicted={usePredicted}
            setUsePredicted={setUsePredicted}
            minPct={minPct}
            setMinPct={setMinPct}
            downloadFacts={downloadFacts}
            plan={plan}
          />
          {liveStops}
          {route ? (
            <NeutronRouteSection
              route={route}
              ship={ship}
              range={range}
              reservePct={reservePct}
              busy={busy}
              liveActive={live?.active}
              fly={fly}
              factor={factor}
              fullReach={fullReach}
              pastFull={pastFull}
              valuedCount={valued.length}
              hopsRead={hopsRead}
              hopTotals={hopTotals}
              hopValues={hopValues}
              flownNext={flownNext}
              plotted={live?.plotted ?? null}
              onFocus={onFocus}
              reachNote={reachNote}
              verdict={verdict}
            />
          ) : null}
        </>
      )}
    </aside>
  );
}
