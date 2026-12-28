/**
 * The scan route tab (plan 1.3.3 R-4, owner 2026-10-30): one system of the plotted route at a time, seen from above
 * with its bodies where their orbits put them, every body valued, and the shortest way from the arrival star through
 * the planets worth mapping (mapped value at least the commander's minimum) and the bodies with biology left. The
 * current system first, < and > through the route ahead (NavRoute). The current system follows the journals: a body
 * FSSed joins at once; the bodies the honk counted and nobody scanned stand on an outer ring as "?".
 */
import { lookupSourceName } from "@shared/lookupSource";
import { useEffect, useMemo, useRef, useState } from "react";
import type { ScanRouteBodyDTO, ScanRouteDTO, ScanRouteShipDTO, ScanRouteTimeDTO } from "@shared/dto/routeSystem.js";
import type { GalaxyRouteDTO } from "@shared/dto/galaxy.js";
import { useRouteValues } from "../routeValues";
import { fmtCrExact, fmtCrShort } from "@shared/format";
import { createScanRouteScene, type ScanNames, type ScanRouteScene, type ScanScale } from "./scanRouteScene";
import { ScanRouteBodyPanel } from "./ScanRouteBodyPanel";
import { bodyWord, ScanRouteFacts } from "./ScanRouteFacts";
import "../styles/scan-route.css";
import { RollingNumber } from "../ui/RollingNumber";
import { sendJson, jsonOrNull, jsonOrThrow } from "../http";
import { skipParam } from "@shared/scanRoute";
import { CopySystemButton } from "../CopySystemButton";
import {
  MIN_KEY,
  BIO_MIN_KEY,
  CODEX_KEY,
  readNum,
  keep,
  SCALE_KEY,
  NAMES_KEY,
  ZOOM_NEXT_KEY,
  readNames,
  readScale,
  fmtSquare,
  POLL_MS,
  readMin,
  SHIP_POLL_MS,
  SHIP_POLL_FAST_MS,
  FLIGHT,
  NETLOG_NOTE,
  fmtLs,
  fmtMin,
  fmtWork,
  SKIPS_KEY,
  readSkips,
  skippedIn,
  withSkips,
  type Skips,
  type Stop,
  type Hit,
  findSystems,
} from "./scanRouteSettings";

export function ScanRouteScreen({ onClose, bodyTabKeys, onGoToBioBody }: {
  onClose?: () => void;
  /** The bodies with an Exobiology tab (the system in view), and the way to one: the details' "Open body tab". */
  bodyTabKeys?: readonly string[];
  onGoToBioBody?: (bodyKey: string) => void;
}) {
  const [min, setMin] = useState(readMin);
  // True light-seconds under a grid, or every orbit on a log scale (scanRouteScene.ts); kept on this PC.
  const [scale, setScaleState] = useState<ScanScale>(readScale);
  const setScale = (v: ScanScale) => {
    setScaleState(v);
    try {
      localStorage.setItem(SCALE_KEY, v);
    } catch {
      /* this session only */
    }
  };
  const [names, setNamesState] = useState<ScanNames>(readNames);
  const setNames = (v: ScanNames) => {
    setNamesState(v);
    keep(NAMES_KEY, v);
  };
  const [zoomNext, setZoomNextState] = useState(() => readNum(ZOOM_NEXT_KEY, 0) === 1);
  const setZoomNext = (v: boolean) => {
    setZoomNextState(v);
    keep(ZOOM_NEXT_KEY, v ? "1" : "0");
  };
  const [gridLs, setGridLs] = useState<number | null>(null);
  // What the box says, and the minimum asked for 400 ms after the last key (each one re-plans the route).
  const [minText, setMinText] = useState(String(readMin()));
  const [bioMin, setBioMin] = useState(() => readNum(BIO_MIN_KEY, 0));
  const [bioMinText, setBioMinText] = useState(() => String(readNum(BIO_MIN_KEY, 0)));
  const [codexOn, setCodexOnState] = useState(() => readNum(CODEX_KEY, 0) === 1);
  const setCodexOn = (v: boolean) => {
    setCodexOnState(v);
    keep(CODEX_KEY, v ? "1" : "0");
  };
  const [route, setRoute] = useState<GalaxyRouteDTO | null>(null);
  // The system shown, by address (null: the current system): a jump moves the route on, not the view.
  const [sel, setSel] = useState<number | null>(null);
  // A system found by name, shown instead of the route's until < or > goes back to the route.
  const [searched, setSearched] = useState<Stop | null>(null);
  const [query, setQuery] = useState("");
  const [hits, setHits] = useState<Hit[] | null>(null);
  const [view, setView] = useState<ScanRouteDTO | "loading" | "error">("loading");
  // Where the ship is in the current system (plan 1.3.5 R-1): the body it is at, the target, the netlog's fix.
  const [ship, setShip] = useState<ScanRouteShipDTO | null>(null);
  /*
    A body's facts show over the view while it is hovered, in the list or the view. A click opens its details beside
    the list, the System map's own panel (owner 2026-12-23), until it is clicked again, closed, or another system is
    shown, a jump included.
  */
  const [picked, setPicked] = useState<number | null>(null);
  // Stops left out of the route, by system (scanRouteSettings.ts); kept on this PC.
  const [skips, setSkips] = useState<Skips>(readSkips);
  const [hovered, setHovered] = useState<number | null>(null);
  const hoverTimer = useRef<number | null>(null);
  const hoverList = (id: number | null) => {
    if (hoverTimer.current != null) window.clearTimeout(hoverTimer.current);
    hoverTimer.current = null;
    if (id == null) return setHovered(null);
    // A moment's rest first: moving down the list flashes no facts for the rows crossed.
    hoverTimer.current = window.setTimeout(() => {
      hoverTimer.current = null;
      setHovered(id);
    }, 150);
  };
  useEffect(() => () => {
    if (hoverTimer.current != null) window.clearTimeout(hoverTimer.current);
  }, []);
  const host = useRef<HTMLDivElement>(null);
  const shownKey = useRef("");
  const scene = useRef<ScanRouteScene | null>(null);

  // The route and the commander's scans: looked at every few seconds while the tab is open.
  useEffect(() => {
    let live = true;
    const load = () =>
      fetch("/api/galaxy/route")
        .then(jsonOrNull<GalaxyRouteDTO>)
        .then((d) => live && d && setRoute(d))
        .catch(() => undefined);
    void load();
    // Not while the tab sits behind another (its view has no size then) or the window is hidden.
    const t = setInterval(() => {
      if (document.visibilityState === "visible" && host.current?.offsetParent) void load();
    }, POLL_MS);
    return () => {
      live = false;
      clearInterval(t);
    };
  }, []);

  // The current system, then the route's systems after it.
  const stops = useMemo<Stop[]>(() => {
    const here: Stop = { addr: null, name: route?.system ?? "Current system" };
    const nav = route?.navRoute ?? [];
    const i = nav.findIndex((s) => s.name === route?.system);
    const ahead = (i >= 0 ? nav.slice(i + 1) : nav.filter((s) => !s.visited)).map((s) => ({ addr: s.address, name: s.name }));
    return [here, ...ahead];
  }, [route?.system, route?.navRoute]);
  const found = sel == null ? 0 : stops.findIndex((s) => s.addr === sel);
  // A system no longer ahead (flown to, or another route plotted): back to the current one.
  const at = found < 0 ? 0 : found;
  const stop = searched ?? stops[at]!;
  const go = (i: number) => {
    setSearched(null);
    setSel(stops[Math.max(0, Math.min(stops.length - 1, i))]!.addr);
  };

  // The route ahead read for what is known of it (routeValues.ts: the journals, else Spansh), for "Next known".
  const ahead = useMemo(
    () =>
      stops
        .slice(1)
        .filter((s): s is { addr: number; name: string } => s.addr != null)
        .map((s) => ({ addr: s.addr, name: s.name })),
    [stops],
  );
  const { values: aheadValues, read: aheadRead } = useRouteValues(ahead, ahead.length > 0);
  const knownAt = (i: number) => {
    const a = stops[i]?.addr;
    const v = a != null ? aheadValues.get(a) : undefined;
    return !!v && v.state === "ok" && v.bodyCount > 0;
  };
  let nextKnown = -1;
  for (let i = (searched ? 0 : at) + 1; i < stops.length; i++)
    if (knownAt(i)) {
      nextKnown = i;
      break;
    }

  // The search: a moment after the typing stops.
  useEffect(() => {
    const q = query.trim();
    if (q.length < 3) {
      setHits(null);
      return;
    }
    const ac = new AbortController();
    const t = setTimeout(() => {
      void findSystems(q, ac.signal).then((h) => {
        if (!ac.signal.aborted) setHits(h);
      });
    }, 400);
    return () => {
      clearTimeout(t);
      ac.abort();
    };
  }, [query]);
  /*
    The ship, every second and a half while the tab shows, every quarter second flying to a target in supercruise. The
    asking says the tab shows (`view=1`): the server's trigger for the HUD distance reader, which reads only then.
  */
  useEffect(() => {
    let live = true;
    let t: ReturnType<typeof setTimeout> | null = null;
    let fast = false;
    const shows = () => document.visibilityState === "visible" && !!host.current?.offsetParent;
    const tick = () => {
      if (!live) return;
      const next = () => {
        if (live) t = setTimeout(tick, fast ? SHIP_POLL_FAST_MS : SHIP_POLL_MS);
      };
      if (!shows()) return next();
      fetch("/api/scan-route/ship?view=1")
        .then(jsonOrNull<ScanRouteShipDTO>)
        .then((s) => {
          if (!live || !s) return;
          fast = s.flight === "supercruise" && s.targetId != null;
          setShip(s);
        })
        .catch(() => undefined)
        .finally(next);
    };
    tick();
    return () => {
      live = false;
      if (t) clearTimeout(t);
    };
  }, []);
  const setNetlog = (on: boolean) =>
    void sendJson("/api/scan-route/netlog", { on })
      .then(jsonOrNull<ScanRouteShipDTO["netlog"]>)
      .then((n) => n && setShip((s) => (s ? { ...s, netlog: n } : s)))
      .catch(() => undefined);

  // The current system's view is read again when the commander's systems move (a jump, a scan) or the ship reaches
  // another body (the route starts there).
  const rev = stop.addr == null ? `${route?.system ?? ""}|${route?.mineRev ?? ""}|${ship?.atId ?? ""}` : "";
  // The shown system's skipped stops; the current one's address comes with the ship.
  const addrNow = stop.addr != null ? String(stop.addr) : (ship?.addr ?? (typeof view === "object" ? view.addr : null));
  const skip = addrNow ? skipParam(addrNow, skippedIn(skips, addrNow)) : "";

  useEffect(() => {
    let live = true;
    // Another system: its own view, not the last one's, while it loads (a route system waits for Spansh).
    const key = `${stop.addr ?? "here"}|${stop.name}`;
    if (key !== shownKey.current) {
      shownKey.current = key;
      setView("loading");
    }
    const q = new URLSearchParams({ min: String(min), bioMin: String(bioMin), codex: codexOn ? "1" : "0" });
    if (stop.addr != null) {
      q.set("addr", String(stop.addr));
      q.set("name", stop.name);
    }
    if (skip) q.set("skip", skip);
    fetch(`/api/scan-route?${q}`)
      .then(jsonOrThrow<ScanRouteDTO>)
      .then((d) => live && setView(d))
      .catch(() => live && setView("error"));
    return () => {
      live = false;
    };
  }, [stop.addr, stop.name, min, bioMin, codexOn, rev, skip]);

  useEffect(() => {
    if (!host.current) return;
    const s = createScanRouteScene(host.current, (id) => setPicked((was) => (was === id ? null : id)), setGridLs, setHovered);
    scene.current = s;
    return () => {
      s.dispose();
      scene.current = null;
    };
  }, []);
  useEffect(() => {
    if (typeof view === "object") scene.current?.show(view, scale);
    else scene.current?.clear();
  }, [view, scale]);

  useEffect(() => {
    const t = setTimeout(() => {
      const v = Math.max(0, Number(minText) || 0);
      setMin(v);
      try {
        localStorage.setItem(MIN_KEY, String(v));
      } catch {
        /* kept for this session only */
      }
    }, 400);
    return () => clearTimeout(t);
  }, [minText]);
  useEffect(() => {
    const t = setTimeout(() => {
      const v = Math.max(0, Number(bioMinText) || 0);
      setBioMin(v);
      keep(BIO_MIN_KEY, String(v));
    }, 400);
    return () => clearTimeout(t);
  }, [bioMinText]);

  const d = typeof view === "object" ? view : null;
  // Another system shown (a jump moves the view on): what was kept or hovered belonged to the one before.
  const shownAddr = d?.addr ?? null;
  useEffect(() => {
    setPicked(null);
    setHovered(null);
  }, [shownAddr]);
  const byId = new Map(d?.bodies.map((b) => [b.id, b]) ?? []);
  const setSkipped = (ids: readonly number[]) => {
    if (!d) return;
    const next = withSkips(skips, d.addr, ids);
    setSkips(next);
    keep(SKIPS_KEY, JSON.stringify(next));
  };
  const skippedHere = d ? skippedIn(skips, d.addr) : [];
  const left = (d?.skipped ?? []).flatMap((id) => byId.get(id) ?? []);
  // The ship belongs on the view of the system it is in.
  const shipHere = d && ship && ship.addr === d.addr ? ship : null;
  useEffect(() => {
    scene.current?.setShip(
      shipHere ? { atId: shipHere.atId, atFrom: shipHere.atFrom, targetId: shipHere.targetId, fix: shipHere.fix, nextInLine: d?.route.order[0] ?? null } : null,
    );
  }, [shipHere?.atId, shipHere?.atFrom, shipHere?.targetId, shipHere?.fix?.refId, shipHere?.fix?.distLs, d?.route.order[0], view, scale]); // eslint-disable-line react-hooks/exhaustive-deps
  /*
    The next stop (owner, 2026-11-05: "zoom to next target planet", "names only for next planet in line"): the body the
    game has targeted when it is one of the route's stops, else the route's first stop (the route starts where the ship is).
  */
  const order = d?.route.order;
  const nextId = order?.length ? (shipHere?.targetId != null && order.includes(shipHere.targetId) ? shipHere.targetId : order[0]!) : null;
  useEffect(() => {
    scene.current?.setNames(names, nextId);
  }, [names, nextId, view, scale]);
  /*
    After the view is drawn (the effect above `show`s it), again whenever the stop, the target or the view changes:
    targeting the route's next stop, it is followed with the ship (owner, 2026-11-05: the zoom keeps the player on the
    screen, closing in as the ship does); any other target ("out of order"), the view frames the next stop as before and
    the ship's dotted line goes to the body targeted.
  */
  const inLine = order?.[0] ?? null;
  const followShip = shipHere?.targetId != null && shipHere.targetId === inLine;
  useEffect(() => {
    if (zoomNext && followShip) return void scene.current?.follow(inLine);
    scene.current?.follow(null);
    if (zoomNext && nextId != null) scene.current?.focus(nextId);
  }, [zoomNext, followShip, inLine, nextId, view, scale]);
  const facts = hovered != null && hovered !== picked ? byId.get(hovered) : undefined;
  const pickedBody = picked != null ? byId.get(picked) : undefined;
  const start = d?.startId != null ? byId.get(d.startId) : undefined;
  let prev = start?.pos ?? null;
  const legs = (d?.route.order ?? []).map((id, i) => {
    const b = byId.get(id)!;
    const leg = prev ? Math.hypot(b.pos.x - prev.x, b.pos.y - prev.y, b.pos.z - prev.z) : 0;
    prev = b.pos;
    // The minutes to it and at it (scanRouteTime.ts).
    const secs = (d?.time?.legS[i] ?? 0) + (d?.time?.workS[i] ?? 0);
    return { b, leg, secs };
  });
  /*
    A planet and its moons flown together get a header (owner 2026-12-19): the hop to another planetary system is what
    costs the time, and a flat list hid it. Only for two stops or more in a row; a lone planet needs none.
  */
  const runOf = (i: number) => {
    let n = 0;
    for (let k = i; k < legs.length && legs[k]!.b.group === legs[i]!.b.group; k++) n++;
    return n;
  };

  const shownName = stop.addr == null ? d?.name || stop.name : stop.name;
  return (
    <div className="scan-route">
      <header className="scan-route__bar">
        <button type="button" onClick={() => go(searched ? at : at - 1)} disabled={!searched && at <= 0} aria-label="Previous system">
          ◀
        </button>
        <div className="scan-route__name">
          <strong>
            {shownName}
            {route || stop.addr != null ? <CopySystemButton system={shownName} /> : null}
          </strong>
          <span>{searched ? "Searched · < or > back to the route" : at === 0 ? "Current system" : `Route ${at} of ${stops.length - 1}`}</span>
        </div>
        <button type="button" onClick={() => go(searched ? at : at + 1)} disabled={!searched && at >= stops.length - 1} aria-label="Next system">
          ▶
        </button>
        <button
          type="button"
          onClick={() => nextKnown >= 0 && go(nextKnown)}
          disabled={nextKnown < 0}
          title={
            nextKnown >= 0
              ? `${stops[nextKnown]!.name}: the next system ahead with its bodies known (your scans, EDEXO-API, EDSM or Spansh)`
              : aheadRead < ahead.length
                ? `Reading the route ahead… ${aheadRead} of ${ahead.length}`
                : "No system ahead has its bodies known"
          }
        >
          Next known ▶▶{nextKnown < 0 && aheadRead < ahead.length ? ` (${aheadRead}/${ahead.length})` : ""}
        </button>
        <div className="scan-route__search">
          <input
            type="search"
            placeholder="Find a system"
            aria-label="Find a system for the scan route"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") setQuery("");
            }}
          />
          {hits ? (
            <ul className="scan-route__hits" role="listbox">
              {hits.length ? (
                hits.map((h) => (
                  <li key={h.addr}>
                    <button
                      type="button"
                      onClick={() => {
                        setSearched({ addr: h.addr, name: h.name });
                        setQuery("");
                      }}
                    >
                      {h.name}
                      {h.note ? <em>{h.note}</em> : null}
                    </button>
                  </li>
                ))
              ) : (
                <li className="scan-route__note">Nothing found.</li>
              )}
            </ul>
          ) : null}
        </div>
        <label className="scan-route__min" title="A planet joins the route when its mapped (DSS) value is at least this">
          Map planets worth at least
          <input
            type="number"
            min={0}
            step={50_000}
            value={minText}
            onChange={(e) => setMinText(e.target.value)}
          />
          cr
        </label>
        <label className="scan-route__min" title="A body with biology joins when its expected exobiology is at least this (0: every one)">
          Bio worth at least
          <input
            type="number"
            min={0}
            step={1_000_000}
            value={bioMinText}
            onChange={(e) => setBioMinText(e.target.value)}
          />
          cr
        </label>
        <label className="scan-route__min" title="A body whose likely species include one not yet in your codex for this region joins the route, whatever its value">
          <input type="checkbox" checked={codexOn} onChange={(e) => setCodexOn(e.target.checked)} />
          Include codex bodies
        </label>
        <button
          type="button"
          onClick={() => setScale(scale === "true" ? "compact" : "true")}
          title={scale === "true" ? "Every orbit on a log scale: the whole system at once" : "Light-seconds as they are, under a grid"}
        >
          {scale === "true" ? "Compact" : "True scale"}
        </button>
        <button type="button" onClick={() => scene.current?.fit()}>
          Fit
        </button>
        <label className="scan-route__min" title="Which bodies have their names on the view">
          Names
          <select value={names} onChange={(e) => setNames(e.target.value as ScanNames)}>
            <option value="all">All bodies</option>
            <option value="route">Only the route's planets</option>
            <option value="next">Only the next planet</option>
          </select>
        </label>
        <label
          className="scan-route__min"
          title="The view follows the next planet of the route: the one you target in game when it is on the route, else the route's next stop"
        >
          <input type="checkbox" checked={zoomNext} onChange={(e) => setZoomNext(e.target.checked)} />
          Zoom to the next planet
        </label>
        {onClose ? (
          <button type="button" onClick={onClose} aria-label="Close the scan route">
            ×
          </button>
        ) : null}
      </header>
      <div className="scan-route__body">
        <div className="scan-route__view" ref={host}>
          {scale === "true" && gridLs ? (
            <span className="scan-route__grid" title="One square of the grid; the wheel zooms to the mouse">
              □ {fmtSquare(gridLs)}
            </span>
          ) : null}
          {/* Over the view, top left: in the side panel it could sit scrolled out of sight. */}
          {facts ? (
            <div className="scan-route__facts" role="status">
              <ScanRouteFacts body={facts} />
            </div>
          ) : null}
        </div>
        {d && pickedBody ? (
          <ScanRouteBodyPanel
            addr={d.addr}
            name={d.name}
            body={pickedBody}
            bodyTab={bodyTabKeys?.includes(`${d.addr}:${pickedBody.id}`) ? onGoToBioBody : undefined}
            onClose={() => setPicked(null)}
          />
        ) : null}
        <aside className="scan-route__side">
          {view === "loading" ? <p className="scan-route__note">Loading…</p> : null}
          {view === "error" ? <p className="scan-route__note">Could not load this system.</p> : null}
          {d && d.state !== "ok" ? <p className="scan-route__note">{d.state === "none" ? `${/EDEXO-API/.test(d.error ?? "") ? "EDEXO-API" : "Spansh"} has no bodies for it: nobody has reported them.` : d.error}</p> : null}
          {d && d.state === "ok" ? (
            <>
              <p className="scan-route__src">
                {d.source === "journal" ? "Your scans" : `From ${lookupSourceName(d.source)} (others' scans, base rate)`} · {d.bodyCount.known} bodies
                {d.bodyCount.total != null ? ` of ${d.bodyCount.total}` : ""}
              </p>
              {d.bodyCount.missing > 0 ? (
                <p className="scan-route__missing">
                  {d.bodyCount.missing} {d.bodyCount.missing === 1 ? "body is" : "bodies are"} missing: the honk counted them, nobody has scanned them.
                </p>
              ) : null}
              <table className="scan-route__sum">
                <tbody>
                  <tr title="Every star and planet scanned with the FSS, the honk included">
                    <td>System scan value</td>
                    <td>
                      <RollingNumber text={fmtCrExact(d.totals.scanCr)} />
                    </td>
                  </tr>
                  <tr title="Every planet mapped (in place of its scan), the stars scanned, the honk">
                    <td>System mapped value</td>
                    <td>
                      <RollingNumber text={fmtCrExact(d.totals.mappedCr)} />
                    </td>
                  </tr>
                  {d.totals.currentCr != null ? (
                    <tr title="What your own scans here sell for now">
                      <td>Current value</td>
                      <td>
                        <RollingNumber text={fmtCrExact(d.totals.currentCr)} />
                      </td>
                    </tr>
                  ) : null}
                  {d.totals.codexNew ? (
                    <tr title="The likeliest species of each genus on its bodies not yet in your codex for this region; first: nobody has logged it here">
                      <td>Codex</td>
                      <td className="scan-route__codex">
                        CODEX ×{d.totals.codexNew}
                        {d.totals.codexFirst ? ` · ${d.totals.codexFirst} first` : ""}
                      </td>
                    </tr>
                  ) : null}
                </tbody>
              </table>
              <table className="scan-route__sum">
                <tbody>
                  <tr>
                    <td>Route</td>
                    <td>{legs.length ? `${legs.length} stop${legs.length === 1 ? "" : "s"} · ${fmtLs(d.route.totalLs)}` : left.length ? "every stop skipped" : "nothing to fly to"}</td>
                  </tr>
                  {d.time && legs.length ? (
                    <tr title={timeTitle(d.time)}>
                      <td>Time</td>
                      <td>
                        ~{fmtMin(d.time.totalS)}{" "}
                        <span className="dim">
                          ({fmtMin(d.time.travelS)} travel + {fmtMin(d.time.workTotalS)} at the bodies)
                        </span>
                      </td>
                    </tr>
                  ) : null}
                  {d.time?.pace && legs.length ? (
                    <tr
                      title={`Your stops in this system so far took ${d.time.pace.ratio.toFixed(2)}× what the estimate gave them (the median of ${d.time.pace.legs} legs); the time left is the route's estimate at that pace. Starts again at a jump or a game start.`}
                    >
                      <td>Your pace</td>
                      <td>
                        {d.time.pace.ratio.toFixed(1)}× · ~{fmtMin(d.time.totalS * d.time.pace.ratio)} left
                      </td>
                    </tr>
                  ) : d.time?.doneHere != null && legs.length ? (
                    // Where his pace will show, and when (owner 2026-12-19: "where do I see this").
                    <tr title="Your pace against the estimate shows here once three bodies in this system are done (mapped, or a species analysed), from the time between them. Starts again at a jump or a game start.">
                      <td>Your pace</td>
                      <td className="dim">
                        {d.time.doneHere < 3 ? `after 3 bodies done here · ${d.time.doneHere} so far` : `${d.time.doneHere} done here · waiting for two legs under 2 h`}
                      </td>
                    </tr>
                  ) : null}
                  <tr>
                    <td>Mapping</td>
                    <td>{fmtCrExact(d.routeDssCr)}</td>
                  </tr>
                  <tr>
                    <td>Exobiology, expected</td>
                    <td>{fmtCrExact(d.routeBioCr)}</td>
                  </tr>
                </tbody>
              </table>
              {start ? (
                <p className="scan-route__start">
                  {d.startShip ? `◎ Your ship · ${start.short}` : `◎ Arrival star${start.short !== d.name ? ` · ${start.short}` : ""}`}
                </p>
              ) : null}
              {shipHere ? <ShipLine ship={shipHere} byId={byId} /> : null}
              {d.addr === ship?.addr ? (
                <div className="scan-route__live">
                  <label title="Sets VerboseLogging in the game's AppConfigLocal.xml (switching off puts the file back) and reads the position lines of its network log, nothing else from it">
                    <input type="checkbox" checked={ship.netlog.on} onChange={(e) => setNetlog(e.target.checked)} />
                    Live position (the game's network log)
                  </label>
                  <p className="dim">{NETLOG_NOTE[ship.netlog.state]}</p>
                  {ship.fix?.from !== "hud" ? (
                    <p className="dim">
                      In supercruise, the launcher's option "Read the target's distance off the HUD" (Overlay → Experimental) moves the ship along to the target.
                    </p>
                  ) : null}
                </div>
              ) : null}
              <ol className="scan-route__list">
                {legs.flatMap(({ b, leg, secs }, i) => [
                  ...(i === 0 || legs[i - 1]!.b.group !== b.group) && runOf(i) >= 2
                    ? [
                        <li key={`g-${b.group}-${i}`} className="scan-route__group" aria-hidden="true">
                          → {b.group} · {runOf(i)} stops{leg >= 1 ? ` · ${fmtLs(leg)} away` : ""}
                        </li>,
                      ]
                    : [],
                  <li
                    key={b.id}
                    value={i + 1}
                    className={`scan-route__stop scan-route__stop--${b.target}${b.moon ? " is-moon" : ""}${picked === b.id ? " is-picked" : ""}${hovered === b.id ? " is-hovered" : ""}`}
                    onClick={() => {
                      hoverList(null);
                      setPicked(picked === b.id ? null : b.id);
                      if (picked !== b.id) scene.current?.focus(b.id);
                    }}
                    onMouseEnter={() => hoverList(b.id)}
                    onMouseLeave={() => hoverList(null)}
                  >
                    <div className="scan-route__head">
                      <strong>{b.short}</strong>
                      <span>
                        {fmtLs(leg)}
                        {d.time ? ` · ${fmtMin(secs)}` : ""}
                        <button
                          type="button"
                          className="scan-route__skip"
                          aria-label={`Skip ${b.short}`}
                          title={`Leave ${b.short} out: the route is planned again without it`}
                          onClick={(e) => {
                            e.stopPropagation();
                            // The row goes: nothing leaves it to end the hover.
                            hoverList(null);
                            setSkipped([...skippedHere.filter((x) => x !== b.id), b.id]);
                          }}
                        >
                          skip
                        </button>
                      </span>
                    </div>
                    <div className="scan-route__why">
                      <span>
                        {bodyWord(b)} · Scan {fmtCrShort(b.fssCr)}
                        {b.dssCr != null ? ` · Mapped ${fmtCrShort(b.dssCr)}` : ""}
                      </span>
                      {b.bioSignals ? (
                        <span>
                          {b.bioSignals} bio{b.bioCr != null ? ` · ${fmtCrShort(b.bioCr)}` : ""}
                        </span>
                      ) : null}
                      {b.codexNew ? (
                        <span className="scan-route__codex">
                          CODEX ×{b.codexNew}
                          {b.codexFirst ? " (first)" : ""}
                        </span>
                      ) : null}
                      {b.others ? <span className="dim">not scanned by you</span> : null}
                    </div>
                  </li>,
                ])}
              </ol>
              {left.length ? (
                <div className="scan-route__skipped">
                  <div className="scan-route__head">
                    <strong>Skipped</strong>
                    {left.length > 1 ? (
                      <button type="button" className="scan-route__skip" onClick={() => setSkipped([])}>
                        put all back
                      </button>
                    ) : null}
                  </div>
                  <ul>
                    {left.map((b) => (
                      <li key={b.id} className="scan-route__head">
                        <span>
                          {b.short} · {bodyWord(b)}
                        </span>
                        <button
                          type="button"
                          className="scan-route__skip"
                          aria-label={`Put ${b.short} back`}
                          title={`Put ${b.short} back on the route`}
                          onClick={() => setSkipped(skippedHere.filter((x) => x !== b.id))}
                        >
                          put back
                        </button>
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}
              <p className="scan-route__legend">
                <i className="k-dss" /> worth mapping <i className="k-bio" /> biology <i className="k-both" /> both{" "}
                <i className="k-codex" /> codex · ? not scanned yet
              </p>
            </>
          ) : null}
        </aside>
      </div>
    </div>
  );
}

/** What the route's minutes rest on: the supercruise curve and his own work times, each with its count. */
function timeTitle(t: ScanRouteTimeDTO): string {
  const m = t.model;
  return [
    "Supercruise between the stops: EDEXO's curve (about 1 min to 1,000 ls, 3 min to 10,000 ls).",
    `Mapping a body: ${fmtWork(m.dssS, m.n.dss)}`,
    `Landing: ${fmtWork(m.landS, m.n.land)}`,
    `A species (three samples): ${fmtWork(m.speciesS, m.n.species)}`,
    `Take-off to supercruise: ${fmtWork(m.liftS, m.n.lift)}`,
    "Measured on your own journals of the last 180 days (the median of the quickest 80 %); a default until 5 cases are seen.",
  ].join("\n");
}

/** The ship's line under the start: its flight, the body targeted, and the netlog's or the HUD's fix with its age. */
function ShipLine({ ship, byId }: { ship: ScanRouteShipDTO; byId: Map<number, ScanRouteBodyDTO> }) {
  const target = ship.targetId != null ? byId.get(ship.targetId) : undefined;
  const ref = ship.fix ? byId.get(ship.fix.refId) : undefined;
  const age = ship.fix ? Math.round((Date.now() - ship.fix.atMs) / 1000) : 0;
  const parts = [FLIGHT[ship.flight], target ? `→ ${target.short}` : ""].filter(Boolean);
  if (!parts.length && !ref) return null;
  return (
    <p className="scan-route__ship">
      ▲ {parts.join(" ")}
      {ref ? (
        <span>
          {" "}
          · {fmtLs(ship.fix!.distLs)} {ship.fix!.from === "hud" ? `to ${ref.short} (read off the HUD)` : `from ${ref.short}`}
          {age > 5 ? ` (${age} s ago)` : ""}
        </span>
      ) : null}
    </p>
  );
}
