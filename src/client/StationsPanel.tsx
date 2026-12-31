/**
 * Stations: the nearest station with the services you need, the Carriers & Stations screen's second tab. The answers
 * come live from EDEXO-API (what the last docking at each station said), together with the station file (Spansh's
 * station dump, boiled down to one file beside the galaxy index) when it was downloaded. The file alone answers without
 * EDEXO-API, along a route, and for the galaxy map; its download is a button that says what it fetches.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { isBool, isNum, isStr, isStrArr, usePersistedState } from "./usePersistedState";
import { CopySystemButton } from "./CopySystemButton";
import { ShowOnMapButton } from "./ShowOnMapButton";
import { useAfterJump } from "./commanderPosition";
import { useTabInFront } from "./tabs/TabHost";
import { LoadingNote } from "./ui/Loading";
import { AutoRefreshPick } from "./AutoRefreshPick";
import { fmtLyAway } from "@shared/format";
import { jsonOrNull } from "./http";
import { pickRow } from "./ui/pickRow";
import { DeployingBadge } from "./ui/DeployingBadge";
import { EmptyState } from "./ui/EmptyState";
import { inaraStationUrl } from "../shared/colonize/inaraLinks";
import { openInEdexoBrowser } from "./tabs/browserOpen";
import { onServerChange } from "./serverChanges";

interface StationRow {
  name: string;
  system: string;
  type: string;
  pad: "L" | "M" | "S" | "";
  distanceLs: number | null;
  services: string[];
  updated: string | null;
  distanceLy: number;
  x?: number;
  y?: number;
  z?: number;
  /** Its point on the galaxy map's Stations layer. */
  sys?: number;
  /** In a system the commander claimed: his own. */
  own?: boolean;
  /** A new station: when its deployment ends. */
  deployingUntil?: string | null;
  /** Along a route (`/api/stations/along`): ly along it from the ship, ly off its line, ly it adds, the route's system nearest. */
  alongLy?: number;
  offRouteLy?: number;
  detourLy?: number;
  near?: string;
}

/** The route searched along, as the server read it. */
interface AlongRoute {
  source: "game" | "neutron";
  from: string;
  to: string;
  systems: number;
  lengthLy: number;
}

/** Fired when new station data is in place (StationsPanel), for the galaxy map's layer and lists. */
export const STATIONS_CHANGED_EVENT = "edexo-stations-changed";

interface StationsStatus {
  present: boolean;
  stations: number | null;
  dump: string | null;
  bytes: number | null;
  downloading: { done: number; total: number | null } | null;
  error: string | null;
  release: { stations: number; dump: string | null; bytes: number; services?: string[] } | null;
  /** The services the file on disk can filter by (its bits); older files lack the newer ones. */
  services?: string[] | null;
  /** EDEXO-API is asked for the nearest stations. */
  live?: boolean;
}

/** When a station was last heard of: how long ago for a docking (a time), the day from the file. */
export function seenText(at: string | null, now = Date.now()): string {
  if (!at) return "—";
  const min = Math.round((now - Date.parse(at)) / 60_000);
  if (!at.includes("T") || !(min < 48 * 60)) return at.slice(0, 10);
  return min < 1 ? "just now" : min < 60 ? `${min} min ago` : `${Math.round(min / 60)} h ago`;
}

/** The services worth a chip, shortest label first; the file holds a few more (missions, shop …). */
const SERVICE_CHIPS: { key: string; label: string }[] = [
  { key: "Refuel", label: "Refuel" },
  { key: "Repair", label: "Repair" },
  { key: "Restock", label: "Rearm" },
  { key: "Universal Cartographics", label: "Cartographics" },
  { key: "Vista Genomics", label: "Vista Genomics" },
  /*
    Bounty vouchers and combat bonds (owner 2026-12-04, plan-1.4.5.md §4d): Spansh's "Redemption Office" is a fleet
    carrier service only (Carriers has it); a station cashes them at its Contacts (nearly every station) and, from other
    jurisdictions, at Interstellar Factors.
  */
  { key: "Interstellar Factors Contact", label: "Interstellar Factors" },
  { key: "Material Trader", label: "Material Trader" },
  { key: "Technology Broker", label: "Tech Broker" },
  { key: "Shipyard", label: "Shipyard" },
  { key: "Outfitting", label: "Outfitting" },
  { key: "Market", label: "Market" },
  { key: "Black Market", label: "Black Market" },
  { key: "Search and Rescue", label: "Search and Rescue" },
  { key: "Pioneer Supplies", label: "Pioneer Supplies" },
];
const PADS: { key: string; label: string }[] = [
  { key: "", label: "Any pad" },
  { key: "M", label: "M pad+" },
  { key: "L", label: "L pad" },
];
const MAX_LS = [0, 1000, 5000, 20000];
/** The corridor round a route, ly (GitHub issue #2: "within a user-defined corridor of light years"). */
const CORRIDORS = [10, 25, 50, 100, 250, 500];
const ROUTES: { key: "game" | "neutron"; label: string; title: string }[] = [
  { key: "game", label: "Game route", title: "The route plotted in the game's galaxy map, from where you are on it" },
  { key: "neutron", label: "Neutron route", title: "The neutron route being flown (Neutron drawer), from the stop you reached" },
];
const mb = (b: number | null) => (b == null ? "" : `${Math.round(b / 1e6)} MB`);
const short = (n: number) => (n >= 1000 ? `${(n / 1000).toFixed(n >= 10_000 ? 0 : 1)}k` : String(n));

/**
 * `compact`: the galaxy map's side drawer (owner, 2026-10-13: nearest with a service on the map too) — fewer
 * columns; `from`: the point to measure from (the map's picked system, or the one looked around), else the ship; `onPick`: a row clicked
 * (the map flies there and picks the station's system).
 */
export function StationsPanel({
  compact = false,
  from = null,
  onPick,
  closePopup,
}: {
  compact?: boolean;
  closePopup?: () => void;
  from?: { x: number; y: number; z: number; name?: string } | null;
  onPick?: (r: StationRow) => void;
} = {}) {
  // The point as a string: the map hands a new object on every render (CarriersPanel the same).
  const fromKey = from ? [from.x, from.y, from.z].map((n) => n.toFixed(1)).join(",") : "";
  const fromParams = fromKey ? `&${fromKey.split(",").map((v, i) => `${"xyz"[i]}=${v}`).join("&")}` : "";
  const [status, setStatus] = useState<StationsStatus | null>(null);
  const [rows, setRows] = useState<StationRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [querying, setQuerying] = useState(false);
  const [services, setServices] = usePersistedState<string[]>("stations.services", [], isStrArr);
  const [mode, setMode] = usePersistedState<string>("stations.mode", "all", isStr);
  const [pad, setPad] = usePersistedState<string>("stations.pad", "", isStr);
  const [maxLs, setMaxLs] = usePersistedState<number>("stations.maxLs", 0, isNum);
  const [settlements, setSettlements] = usePersistedState("stations.settlements", false, isBool);
  const [construction, setConstruction] = usePersistedState("stations.construction", false, isBool);
  // Near a point, or along a route (GitHub issue #2, 2026-12-02).
  const [where, setWhere] = usePersistedState<string>("stations.where", "near", isStr);
  const [routeSrc, setRouteSrc] = usePersistedState<string>("stations.route", "game", isStr);
  const [corridor, setCorridor] = usePersistedState<number>("stations.corridor", 50, isNum);
  const along = where === "route";
  const [alongRoute, setAlongRoute] = useState<{
    route: AlongRoute;
    total: number;
    corridorLy: number;
    spread: boolean;
  } | null>(null);
  /** Why there is nothing along a route: none plotted, or the ship at its end. */
  const [routeNote, setRouteNote] = useState<string | null>(null);
  const seq = useRef(0);
  /*
    By name (owner, 2026-10-13: "search a station by name"): the station's name, or its name and system together;
    while there is text here the table shows those, nearest first, instead of the nearest with the services.
  */
  const [name, setName] = useState("");
  const [named, setNamed] = useState<StationRow[] | null>(null);
  useEffect(() => {
    const q = name.trim();
    if (q.length < 3) return setNamed(null);
    const ac = new AbortController();
    const t = window.setTimeout(() => {
      void fetch(`/api/stations/search?q=${encodeURIComponent(q)}${fromParams}`, { signal: ac.signal })
        .then(jsonOrNull<{ stations?: StationRow[] }>)
        .then((j: { stations?: StationRow[] } | null) => {
          if (!ac.signal.aborted) setNamed(j?.stations ?? []);
        })
        .catch(() => undefined);
    }, 250);
    return () => {
      ac.abort();
      clearTimeout(t);
    };
  }, [name, fromParams]);

  const loadStatus = useCallback(async () => {
    try {
      const r = await fetch("/api/stations/status");
      setStatus((await r.json()) as StationsStatus);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }, []);
  useEffect(() => {
    void loadStatus();
  }, [loadStatus]);
  /*
    A download that just finished: the galaxy map reads its Stations layer and station lists again (review 1.2.16: a
    layer fetched before the download stayed empty all session).
  */
  const wasDownloading = useRef(false);
  useEffect(() => {
    if (status?.downloading) wasDownloading.current = true;
    else if (wasDownloading.current && status?.present) {
      wasDownloading.current = false;
      window.dispatchEvent(new Event(STATIONS_CHANGED_EVENT));
    }
  }, [status]);
  // While a download runs, its progress every second.
  useEffect(() => {
    if (!status?.downloading) return;
    const t = setTimeout(() => void loadStatus(), 1000);
    return () => clearTimeout(t);
  }, [status, loadStatus]);

  const live = !!status?.live;
  /** The last search asked EDEXO-API and got no answer: the file's stations. */
  const [unanswered, setUnanswered] = useState(false);
  /** Something can answer: EDEXO-API or the file. */
  const ready = !!status?.present || live;
  // The file's services as a string: a status poll hands a new array each time and must not start a search.
  const fileServicesKey = status?.services && (!live || along) ? status.services.join("|") : null;
  const search = useCallback(async () => {
    if (!ready) return;
    if (along && !status?.present) {
      seq.current += 1;
      setRows([]);
      setAlongRoute(null);
      setRouteNote("Along a route, the stations come from the station file: download it above.");
      setError(null);
      return;
    }
    const p = new URLSearchParams();
    // Only services the file can filter by: an unknown one would be ignored and filter nothing (§4d).
    const fileServices = fileServicesKey == null ? null : fileServicesKey.split("|");
    const usable = fileServices ? services.filter((s) => fileServices.includes(s)) : services;
    if (usable.length) p.set("services", usable.join("|"));
    p.set("mode", mode === "any" ? "any" : "all");
    if (pad) p.set("pad", pad);
    if (maxLs) p.set("maxLs", String(maxLs));
    if (settlements) p.set("settlements", "1");
    if (construction) p.set("construction", "1");
    if (along) {
      p.set("route", routeSrc === "neutron" ? "neutron" : "game");
      p.set("corridor", String(corridor));
      p.set("limit", "100");
    } else {
      p.set("limit", "50");
      if (fromKey) fromKey.split(",").forEach((v, i) => p.set("xyz"[i]!, v));
    }
    const n = (seq.current += 1);
    setQuerying(true);
    try {
      const r = await fetch(`/api/stations/${along ? "along" : "nearest"}?${p.toString()}`);
      const j = (await r.json()) as {
        stations?: StationRow[];
        error?: string;
        code?: string;
        route?: AlongRoute;
        total?: number;
        corridorLy?: number;
        spread?: boolean;
        live?: boolean;
      };
      if (n !== seq.current) return;
      if (!along) setUnanswered(live && j.live === false);
      if (along && (j.code === "no-route" || j.code === "route-end")) {
        setRows([]);
        setAlongRoute(null);
        setRouteNote(j.error ?? "No route.");
        setError(null);
        return;
      }
      if (!r.ok) throw new Error(j.error ?? `Search failed (${r.status})`);
      setRows(j.stations ?? []);
      setAlongRoute(
        along && j.route
          ? { route: j.route, total: j.total ?? 0, corridorLy: j.corridorLy ?? corridor, spread: !!j.spread }
          : null,
      );
      setRouteNote(null);
      setError(null);
    } catch (e) {
      if (n !== seq.current) return;
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      if (n === seq.current) setQuerying(false);
    }
  }, [ready, live, status?.present, fileServicesKey, services, mode, pad, maxLs, settlements, construction, fromKey, along, routeSrc, corridor]);
  useEffect(() => {
    void search();
  }, [search]);
  // Near the ship: the nearest ones are others after a jump (near a picked point nothing moves).
  const inFront = useTabInFront();
  useAfterJump(() => void search(), inFront && !along && !fromKey);
  // Nothing to answer yet, and EDEXO-API may only be starting: looked at again while the tab is in front.
  const nothing = !!status && !ready && !status.downloading;
  useEffect(() => {
    if (!nothing || !inFront) return;
    const t = setInterval(() => void loadStatus(), 30_000);
    return () => clearInterval(t);
  }, [nothing, inFront, loadStatus]);
  // Along a route: searched again when the route or the ship's place on it changes.
  useEffect(() => {
    if (!along || !status?.present) return;
    return onServerChange(routeSrc === "neutron" ? "neutron-live" : "galaxy-route", () => void search());
  }, [along, routeSrc, status?.present, search]);

  const download = async () => {
    setError(null);
    try {
      await fetch("/api/stations/download", { method: "POST" });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
    void loadStatus();
  };

  const toggle = (k: string) =>
    setServices((prev) => (prev.includes(k) ? prev.filter((x) => x !== k) : [...prev, k]));
  const dl = status?.downloading;
  const rel = status?.release;
  const newer =
    status?.present &&
    rel &&
    ((status.stations != null && rel.stations !== status.stations) ||
      !!rel.services?.some((x) => !(status.services ?? []).includes(x)));
  // The table shows the route's columns while it lists stations along a route (not a name search).
  const alongRows = along && !named;
  const there = from?.name ?? "there";
  const fmtLy = (n: number) => `${n.toLocaleString("en-US", { maximumFractionDigits: n < 100 ? 1 : 0 })} ly`;

  return (
    <>
      <div className="carriers-fetch">
        {!status?.present || newer ? (
          <button
            type="button"
            className="fdb-chip fdb-chip--on fdb-chip--primary ui-btn ui-btn--primary ui-btn--sm"
            onClick={() => void download()}
            disabled={!!dl}
          >
            {dl
              ? `Downloading… ${dl.total ? Math.round((dl.done / dl.total) * 100) : 0} %`
              : status?.present
                ? `Update${rel ? ` · ${rel.stations - (status.stations ?? 0) >= 0 ? "+" : ""}${short(rel.stations - (status.stations ?? 0))} stations` : ""}`
                : `Download stations${rel ? ` (${mb(rel.bytes)})` : ""}`}
          </button>
        ) : null}
        <span className="dim">
          {status?.present
            ? `${unanswered ? "EDEXO-API did not answer just now, so from the file: " : live ? "Live from EDEXO-API (commanders' dockings), with " : ""}${(status.stations ?? 0).toLocaleString("en-US")} stations, settlements and colony sites · data of ${status.dump ?? "an unknown date"} · from Spansh`
            : live
              ? `Live from EDEXO-API: what the last commander to dock there saw. The station file${
                  rel ? ` (${rel.stations.toLocaleString("en-US")} stations, Spansh's data of ${rel.dump ?? "?"})` : ""
                } adds the search by name and along a route, the galaxy map's stations, and searching without EDEXO-API.`
            : `Every station, settlement and colony site with its services and pads, from Spansh's station dump${
                rel ? ` (${rel.stations.toLocaleString("en-US")} of them, data of ${rel.dump ?? "?"})` : ""
              }. Downloads one file to this machine; searches never leave it.`}
        </span>
        {status?.present ? <AutoRefreshPick which="stationsHours" /> : null}
      </div>
      {status?.error ? <EmptyState>Download failed: {status.error}</EmptyState> : null}
      {error ? <EmptyState tone="error">{error}</EmptyState> : null}
      {ready ? (
        <>
          {status?.present ? (
            <input
              className="stations-find"
              type="search"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Find a station by name (or name and system)"
              aria-label="Find a station by name"
              spellCheck={false}
            />
          ) : null}
          {/* Grouped (owner, 2026-10-13: "services, pad size, other"), and set aside while a name is searched. */}
          <div className={`stations-filters${named ? " is-idle" : ""}`}>
            <div className="stations-filters__group" data-testid="stations-where">
              <span className="stations-filters__label">Where</span>
              <button
                type="button"
                className={`fdb-chip${!along ? " fdb-chip--on" : ""}`}
                onClick={() => setWhere("near")}
                aria-pressed={!along}
              >
                Near {from ? there : "you"}
              </button>
              {ROUTES.map((r) => (
                <button
                  key={r.key}
                  type="button"
                  className={`fdb-chip${along && routeSrc === r.key ? " fdb-chip--on" : ""}`}
                  onClick={() => {
                    setWhere("route");
                    setRouteSrc(r.key);
                  }}
                  aria-pressed={along && routeSrc === r.key}
                  title={r.title}
                >
                  Along the {r.label.toLowerCase()}
                </button>
              ))}
            </div>
            {along ? (
              <div className="stations-filters__group">
                <span className="stations-filters__label">Off the route</span>
                {CORRIDORS.map((n) => (
                  <button
                    key={n}
                    type="button"
                    className={`fdb-chip${corridor === n ? " fdb-chip--on" : ""}`}
                    onClick={() => setCorridor(n)}
                    aria-pressed={corridor === n}
                    title={`Stations whose system is at most ${n} ly from the route's line`}
                  >
                    ≤ {n} ly
                  </button>
                ))}
              </div>
            ) : null}
            <div className="stations-filters__group">
              <span className="stations-filters__label">Services</span>
              {SERVICE_CHIPS.map((s) => {
                // A service the file on disk has no bit for would filter nothing: off, until the newer file is in.
                const missing = (!live || along) && !!status?.services && !status.services.includes(s.key);
                return (
                  <button
                    key={s.key}
                    type="button"
                    className={`fdb-chip${services.includes(s.key) && !missing ? " fdb-chip--on" : ""}`}
                    onClick={() => toggle(s.key)}
                    aria-pressed={services.includes(s.key) && !missing}
                    disabled={missing}
                    title={missing ? "Your stations file is older than this filter: download the newer one above" : undefined}
                  >
                    {s.label}
                  </button>
                );
              })}
              <button
                type="button"
                className="fdb-chip stations-filters__mode"
                onClick={() => setMode(mode === "any" ? "all" : "any")}
                title="All of the chosen services at one station, or any one of them"
              >
                {mode === "any" ? "Any of them" : "All of them"}
              </button>
            </div>
            <div className="stations-filters__group">
              <span className="stations-filters__label">Pad size</span>
              {PADS.map((p) => (
                <button
                  key={p.key || "any"}
                  type="button"
                  className={`fdb-chip${pad === p.key ? " fdb-chip--on" : ""}`}
                  onClick={() => setPad(p.key)}
                  aria-pressed={pad === p.key}
                >
                  {p.label}
                </button>
              ))}
            </div>
            <div className="stations-filters__group">
              <span className="stations-filters__label">From the arrival star</span>
              {MAX_LS.map((n) => (
                <button
                  key={n}
                  type="button"
                  className={`fdb-chip${maxLs === n ? " fdb-chip--on" : ""}`}
                  onClick={() => setMaxLs(n)}
                  aria-pressed={maxLs === n}
                >
                  {n === 0 ? "Any distance" : `≤ ${short(n)} ls`}
                </button>
              ))}
            </div>
            <div className="stations-filters__group">
              <span className="stations-filters__label">Other</span>
              <button
                type="button"
                className={`fdb-chip${settlements ? " fdb-chip--on" : ""}`}
                onClick={() => setSettlements((v) => !v)}
                aria-pressed={settlements}
              >
                Settlements
              </button>
              <button
                type="button"
                className={`fdb-chip${construction ? " fdb-chip--on" : ""}`}
                onClick={() => setConstruction((v) => !v)}
                aria-pressed={construction}
              >
                Colony construction
              </button>
            </div>
          </div>
          {named ? (
            <EmptyState>
              {named.length
                ? `Stations named like "${name.trim()}", nearest first`
                : `No station is named like "${name.trim()}".`}
            </EmptyState>
          ) : null}
          {!named && rows == null && querying ? (
            <LoadingNote className="fdb-empty" label="Searching the stations…" />
          ) : null}
          {!named && along && routeNote ? <EmptyState>{routeNote}</EmptyState> : null}
          {!named && along && alongRoute ? (
            <EmptyState>
              {`Along the ${alongRoute.route.source === "neutron" ? "neutron route" : "game route"} from ${alongRoute.route.from} to ${alongRoute.route.to} (${alongRoute.route.lengthLy.toLocaleString("en-US")} ly): ${alongRoute.total.toLocaleString("en-US")} station${alongRoute.total === 1 ? "" : "s"} within ${alongRoute.corridorLy} ly of it${
                alongRoute.spread
                  ? `. Too many to list: the ${rows?.length ?? 0} shown are the shortest detour in each stretch of the route — narrow the corridor or add a filter to see them all`
                  : ""
              }.`}
            </EmptyState>
          ) : null}
          {!named && !along && rows && rows.length === 0 ? (
            <EmptyState>No station near {from ? there : "you"} has all of that.</EmptyState>
          ) : null}
          {(named ?? rows)?.length ? (
            <div className="fdb-scroll">
              <table
                className="fdb-table carriers-table"
                style={querying && !named ? { opacity: 0.6 } : undefined}
              >
                <thead>
                  <tr>
                    <th>Station</th>
                    <th>System</th>
                    {alongRows ? (
                      <>
                        <th title="Light years along the route from you">Along</th>
                        <th title="Light years from the route's line">Off route</th>
                        {compact ? null : <th title="Light years the route grows by going through it">Detour</th>}
                      </>
                    ) : (
                      <th>Distance</th>
                    )}
                    <th>Pad</th>
                    {compact ? null : (
                      <>
                        <th>From arrival</th>
                        <th>Type</th>
                        <th>Updated</th>
                      </>
                    )}
                  </tr>
                </thead>
                <tbody>
                  {(named ?? rows ?? []).map((r) => (
                    <tr
                      key={`${r.system}|${r.name}`}
                      title={`${r.services.join(" · ")}${onPick ? "\n\nClick to show it on the map" : ""}`}
                      {...(onPick ? pickRow(() => onPick(r)) : {})}
                    >
                      <td
                        className={r.own ? "stations-own" : undefined}
                        title={r.own ? "Your station" : undefined}
                      >
                        {r.name}
                        <DeployingBadge until={r.deployingUntil} />
                        {compact ? null : (
                          <a
                            className="stations-inara"
                            href={inaraStationUrl(r.name, r.system)}
                            target="_blank"
                            rel="noreferrer noopener"
                            title={`Opens the page of ${r.name} on Inara's website. Nothing in this list comes from Inara.`}
                            onClick={(e) => {
                              e.stopPropagation();
                              if (openInEdexoBrowser(e.currentTarget.href)) e.preventDefault();
                            }}
                          >
                            View on Inara
                          </a>
                        )}
                      </td>
                      <td>
                        {r.system} <CopySystemButton system={r.system} />
                        {onPick ? null : (
                          <ShowOnMapButton system={r.system} x={r.x} y={r.y} z={r.z} body={r.name} source={r.type || "Station"} closePopup={closePopup} />
                        )}
                      </td>
                      {alongRows ? (
                        <>
                          <td>{fmtLy(r.alongLy ?? 0)}</td>
                          <td title={r.near ? `Nearest route system: ${r.near}` : undefined}>{fmtLy(r.offRouteLy ?? 0)}</td>
                          {compact ? null : <td>+{fmtLy(r.detourLy ?? 0)}</td>}
                        </>
                      ) : (
                        <td>{fmtLyAway(r.distanceLy)}</td>
                      )}
                      <td>{r.pad || "—"}</td>
                      {compact ? null : (
                        <>
                          <td>{r.distanceLs == null ? "—" : `${r.distanceLs.toLocaleString("en-US")} ls`}</td>
                          <td>{r.type || "—"}</td>
                          <td className="dim" title={r.updated?.includes("T") ? new Date(r.updated).toLocaleString(undefined) : undefined}>{seenText(r.updated)}</td>
                        </>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : null}
        </>
      ) : null}
    </>
  );
}
