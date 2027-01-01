/**
 * The galaxy map's Spansh drawer: a route planned on Spansh, asked for from here (SpanshPlanForm.tsx), read from a
 * pasted results link, or imported from a file saved there (JSON or CSV, server/spanshRouteImport.ts). It is drawn on the
 * map and compared with EDEXO's own figures:
 *
 * - exobiology and road-to-riches routes: each stop's value from Spansh beside EDEXO's (the route values the NavRoute
 *   finder and the neutron drawer show, `/api/route/system-values`), the stops EDEXO values under a floor can be
 *   dropped before flying;
 * - neutron and galaxy plotter routes: EDEXO's neutron planner on the same two ends, at Spansh's range or the ship's:
 *   jumps, supercharges and refuel stops side by side, and EDEXO's line on the map in place of Spansh's on request.
 *
 * Every route read is kept on disk (server/spanshRouteFile.ts): Spansh deletes results within hours, the "Kept routes"
 * list opens one again after that.
 *
 * "Fly this route" flies the stops kept the way the neutron route is flown (neutronLive.ts): the next stop on the
 * clipboard after each jump onto one, the HUD's Next jump line. A fleet carrier route follows the commander's carrier
 * instead (server/carrierRouteFollow.ts): the next stop is copied when the carrier arrives at one. Stop ends either.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import type { SavedSpanshRouteDTO, SpanshPlanAsk, SpanshRouteAnswer, SpanshRouteDTO, SpanshRouteStopDTO } from "@shared/dto/spanshRoute";
import type { RouteSystemValuesDTO } from "@shared/dto/routeSystem";
import { fmtCrShort } from "@shared/format";
import { rangeText } from "@shared/jumpRange";
import { spanshWays } from "@shared/spanshWays";
import { typedNumber } from "@shared/typedNumber";
import { useRouteValues } from "../routeValues";
import { G3D_HELP, MenuHead, MenuRow } from "./G3dMenu";
import { SpanshPlanForm } from "./SpanshPlanForm";
import { SpanshStopTable } from "./SpanshStopTable";
import { keepNeutronMarks, type NeutronMark } from "./neutronMarks";
import { handToNeutron } from "../NeutronDrawer";
import { flownLine } from "../neutronDrawer/neutronKept";
import type { LiveDTO } from "../neutronDrawer/neutronTypes";
import { LiveRouteBanner, useLiveRoute } from "./LiveRouteBanner";
import { sendJson, jsonOrNull } from "../http";

const KIND_NAME: Record<SpanshRouteDTO["kind"], string> = {
  exobiology: "Exobiology",
  riches: "Road to riches",
  neutron: "Neutron plotter",
  plotter: "Galaxy plotter",
  carrier: "Fleet carrier",
};

/** Kept across openings of the drawer (it unmounts when another opens). */
const kept: {
  text: string;
  route: SpanshRouteDTO | null;
  dropped: number[];
  floor: string;
  asked: Asked | null;
  /** Spansh was asked to plan and has not answered, or did while the drawer was closed: its answer is still to be shown. */
  planning: Promise<SpanshRouteAnswer> | null;
} = {
  text: "",
  route: null,
  dropped: [],
  floor: "",
  asked: null,
  planning: null,
};

/** A route Spansh is planning: its job, and when it was asked (ms). */
interface Asked {
  job: string;
  at: number;
}
/** Spansh searches for up to a minute and may have others waiting; looked at this often, for this long. */
const LOOK_EVERY_MS = 3_000;
/** After a look Spansh could not answer. */
const LOOK_AGAIN_MS = 10_000;
const LOOK_FOR_MS = 5 * 60_000;
/** Spansh not answering at all: given up after this long. */
const TROUBLE_FOR_MS = 60_000;

/** How long Spansh has been at it, counted on so the wait is seen to go on. */
function Waited({ since }: { since: number }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), 1_000);
    return () => clearInterval(t);
  }, []);
  const s = Math.max(0, Math.round((now - since) / 1_000));
  return <>{s < 60 ? `${s} s` : `${Math.floor(s / 60)} min ${s % 60} s`}</>;
}

/** EDEXO's value of a stop for this kind of route: the biology for exobiology, the scan and map for riches. */
function edexoValue(kind: SpanshRouteDTO["kind"], v: RouteSystemValuesDTO | undefined): number | null {
  if (!v) return null;
  if (v.state === "none") return 0;
  if (v.state !== "ok") return null;
  return kind === "exobiology" ? v.bioCr : v.totalCr;
}

/** The route on the map, without the stops left out. */
function marksOf(route: SpanshRouteDTO, dropped?: ReadonlySet<number>): NeutronMark[] {
  const ways = spanshWays(route, (i) => !dropped?.has(i));
  return route.stops.flatMap((s, i) => {
    const way = ways[i];
    if (i > 0 && !way) return [];
    return { name: s.name, x: s.x, y: s.y, z: s.z, kind: i === 0 ? "start" : s.neutron ? "neutron" : "waypoint", jumps: way?.jumps ?? 0, boosted: way?.boosted ? 1 : 0, refuel: s.refuel };
  });
}

interface Compare {
  jumps: number;
  boosted: number;
  refuels: number;
  /** The range EDEXO planned with. */
  rangeLy: number | null;
  marks: NeutronMark[];
  error?: string;
}

/**
 * Spansh's side of the comparison: its jumps, supercharges (stops on a neutron star) and refuel stops; null where its
 * planner does not say (the neutron plotter plans no fuel).
 */
function spanshCounts(route: SpanshRouteDTO): Record<"jumps" | "boosted" | "refuels", number | null> {
  const last = route.stops.length - 1;
  return {
    jumps: route.totalJumps,
    boosted: route.stops.filter((s, i) => s.neutron && i < last).length,
    refuels: route.kind === "neutron" ? null : route.stops.filter((s) => s.refuel).length,
  };
}

type RangeFrom = "spansh" | "ship";
const noCompare = (error: string): Compare => ({ jumps: 0, boosted: 0, refuels: 0, rangeLy: null, marks: [], error });
const NOT_DRAWN = "Not drawn on the map: the route you are flying keeps the line. Stop it, or Fly this one, to see it.";

export function SpanshRouteDrawer({
  onRoute,
  onFocus,
  onOpenNeutron,
}: {
  onRoute: (marks: NeutronMark[]) => void;
  onFocus: (p: { x: number; y: number; z: number }) => void;
  /** Switches to the Neutron drawer, its ends handed over (review P12). */
  onOpenNeutron?: () => void;
}) {
  const [text, setText] = useState(kept.text);
  const [route, setRoute] = useState<SpanshRouteDTO | null>(kept.route);
  const [dropped, setDropped] = useState<Set<number>>(() => new Set(kept.dropped));
  const [floor, setFloor] = useState(kept.floor);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [compare, setCompare] = useState<Compare | null>(null);
  const [rangeFrom, setRangeFrom] = useState<RangeFrom>("spansh");
  const [edexoOnMap, setEdexoOnMap] = useState(false);
  const [savedRoutes, setSavedRoutes] = useState<SavedSpanshRouteDTO[]>([]);
  const [fromCopy, setFromCopy] = useState(false);
  const [asked, setAsked] = useState<Asked | null>(kept.asked);
  // The route being flown, this one or the Neutron tab's: its banner and the one Stop (review P10).
  const { view: live, hops: liveHops, plotted, refresh: refreshLive } = useLiveRoute();

  const loadSaved = () =>
    void fetch("/api/spansh-route/saved")
      .then(async (r) => (r.ok ? ((await r.json()) as { routes: SavedSpanshRouteDTO[] }).routes : []))
      .then(setSavedRoutes)
      .catch(() => setSavedRoutes([]));
  useEffect(loadSaved, []);

  const forget = async (job: string) => {
    const r = await fetch(`/api/spansh-route/saved?job=${encodeURIComponent(job)}`, { method: "DELETE" }).catch(() => null);
    if (r?.ok) setSavedRoutes(((await r.json()) as { routes: SavedSpanshRouteDTO[] }).routes);
  };

  useEffect(() => {
    kept.text = text;
    kept.route = route;
    kept.dropped = [...dropped];
    kept.floor = floor;
    kept.asked = asked;
  }, [text, route, dropped, floor, asked]);

  /**
   * The map's line: a route being flown keeps it (owner, 2026-11-05, review Q2: no second line, and a route only being
   * read no longer replaces the flown one). False, with a note, when it was not drawn.
   */
  const drawUnlessFlying = async (marks: NeutronMark[]): Promise<boolean> => {
    const live = await fetch("/api/neutron/live")
      .then(jsonOrNull<{ active?: boolean }>)
      .catch(() => null);
    if (live?.active) {
      setNote(NOT_DRAWN);
      return false;
    }
    keepNeutronMarks(marks);
    onRoute(marks);
    return true;
  };

  const show = async (a: Extract<SpanshRouteAnswer, { state: "ok" }>) => {
    setCompare(null);
    if (a.note) setNote(a.note);
    setRoute(a.route);
    setEdexoOnMap(false);
    setFromCopy(a.saved === true);
    loadSaved();
    setDropped(new Set());
    if (await drawUnlessFlying(marksOf(a.route))) onFocus(a.route.stops[0]!);
    else if (a.note) setNote(`${a.note} ${NOT_DRAWN}`);
  };

  /** Asks for a route (planned on Spansh, a link read from it, or a file) and shows the answer. */
  const answer = async (ask: () => Promise<SpanshRouteAnswer>) => {
    setBusy(true);
    setError(null);
    setNote(null);
    setCompare(null);
    try {
      const a = await ask();
      if (a.state === "ok") {
        // Another route opened meanwhile leaves the one being planned going.
        setAsked((cur) => (cur?.job === a.route.job ? null : cur));
        await show(a);
      } else if (a.state === "pending") {
        // Its job in the link field: read again from there after a wait given up.
        setText(a.job);
        setAsked({ job: a.job, at: Date.now() });
      } else setError(a.error);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  const answerOf = async (r: Promise<Response>) => (await (await r).json()) as SpanshRouteAnswer;

  // Closed before Spansh took the job: the answer is kept, and shown when the drawer opens again.
  const here = useRef(true);
  const takePlan = async (p: Promise<SpanshRouteAnswer>) => {
    await answer(() => p);
    if (here.current && kept.planning === p) kept.planning = null;
  };
  const plan = (ask: SpanshPlanAsk) => {
    kept.planning = answerOf(sendJson("/api/spansh-route/plan", ask));
    void takePlan(kept.planning);
  };
  useEffect(() => {
    here.current = true;
    if (kept.planning) void takePlan(kept.planning);
    return () => {
      here.current = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once an opening
  }, []);

  // While Spansh plans: its result looked at every few seconds until it is there. Goes on when the drawer opens again.
  useEffect(() => {
    if (!asked) return;
    let gone = false;
    let looking = false;
    let timer = 0;
    let troubleSince: number | null = null;
    const stop = (why: string) => {
      setAsked(null);
      setError(why);
    };
    const look = async () => {
      if (looking) return;
      looking = true;
      clearTimeout(timer);
      const a = await fetch(`/api/spansh-route?q=${asked.job}`)
        .then(jsonOrNull<SpanshRouteAnswer>)
        .catch(() => null);
      looking = false;
      if (gone) return;
      const trouble = a?.state === "error";
      if (!trouble) troubleSince = null;
      else troubleSince ??= Date.now();
      if (a?.state === "ok") {
        setAsked(null);
        void show(a);
      } else if (a?.state === "error" && !a.passing) stop(a.error);
      else if (Date.now() - asked.at > LOOK_FOR_MS || (troubleSince != null && Date.now() - troubleSince >= TROUBLE_FOR_MS))
        stop(a?.state === "error" ? `${a.error} Read from Spansh looks again.` : "Spansh has not finished this route after five minutes: Read from Spansh looks again.");
      else timer = window.setTimeout(() => void look(), trouble ? LOOK_AGAIN_MS : LOOK_EVERY_MS);
    };
    timer = window.setTimeout(() => void look(), LOOK_EVERY_MS);
    // Behind the game this window's timers run late: back at it, look at once.
    const back = () => {
      if (!document.hidden) void look();
    };
    document.addEventListener("visibilitychange", back);
    window.addEventListener("focus", back);
    return () => {
      gone = true;
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", back);
      window.removeEventListener("focus", back);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- one run per job asked
  }, [asked]);

  const read = (q = text) => answer(() => answerOf(fetch(`/api/spansh-route?q=${encodeURIComponent(q.trim())}`)));
  // A route saved from Spansh: its JSON or its "Download as CSV" (server/spanshRouteImport.ts).
  const importFile = async (f: File) => {
    const content = await f.text();
    await answer(() => answerOf(sendJson("/api/spansh-route/import", { name: f.name, text: content })));
  };

  const valued = route?.kind === "exobiology" || route?.kind === "riches";
  const systems = useMemo(
    () =>
      valued && route
        ? route.stops.filter((s) => s.id64 && Number.isSafeInteger(Number(s.id64))).map((s) => ({ addr: Number(s.id64), name: s.name }))
        : [],
    [route, valued],
  );
  const { values, read: valuesRead } = useRouteValues(systems, valued);
  const edexoOf = (s: SpanshRouteStopDTO) => (route && s.id64 ? edexoValue(route.kind, values.get(Number(s.id64))) : null);

  /** The stops to fly, by their index in the route; the one flown to next, while these are the ones flown. */
  const flownStops = route ? route.stops.flatMap((_, i) => (i === 0 || !dropped.has(i) ? [i] : [])) : [];
  const flown = !!route && !!live && liveHops?.length === flownStops.length && flownStops.every((i, k) => route.stops[i]!.name === liveHops[k]!.name);
  const next = flown && live.at + 1 < flownStops.length ? { stop: flownStops[live.at + 1]!, stars: plotted?.hop === live.at + 1 ? plotted.stops : null } : null;
  const totals = useMemo(() => {
    let spansh = 0;
    let edexo = 0;
    if (!route) return { spansh, edexo };
    route.stops.forEach((s, i) => {
      if (i > 0 && dropped.has(i)) return;
      spansh += s.valueCr;
      edexo += edexoOf(s) ?? 0;
    });
    return { spansh, edexo };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [route, dropped, values]);

  const dropUnder = () => {
    const min = (typedNumber(floor.replace(/[^\d.,]/g, "")) ?? 0) * (/m/i.test(floor) ? 1e6 : /k/i.test(floor) ? 1e3 : 1);
    if (!route || !(min > 0)) return;
    const next = new Set<number>();
    route.stops.forEach((s, i) => {
      const v = edexoOf(s);
      if (i > 0 && v != null && v < min) next.add(i);
    });
    setDropped(next);
  };

  /** The map shows Spansh's route, or EDEXO's plan of the same ends. */
  const showOnMap = async (edexo: boolean, c: Compare | null = compare) => {
    if (!route) return;
    const marks = edexo && c?.marks.length ? c.marks : marksOf(route);
    if (await drawUnlessFlying(marks)) setEdexoOnMap(edexo && !!c?.marks.length);
  };

  const compareWithEdexo = async () => {
    if (!route) return;
    setBusy(true);
    setCompare(null);
    if (edexoOnMap) void showOnMap(false, null);
    try {
      const a = route.stops[0]!;
      const b = route.stops[route.stops.length - 1]!;
      const r = await sendJson("/api/neutron/plan", {
        waypoints: [
          { name: a.name, x: a.x, y: a.y, z: a.z },
          { name: b.name, x: b.x, y: b.y, z: b.z },
        ],
        // Without a range the planner takes the ship's. Spansh's goes with its supercharge: it may be another ship's.
        rangeLy: rangeFrom === "spansh" ? (route.rangeLy ?? undefined) : undefined,
        boost: rangeFrom === "spansh" && route.rangeLy ? route.boost : undefined,
      });
      const j = (await r.json()) as {
        jumps?: number;
        boosted?: number;
        refuels?: number;
        hops?: NeutronMark[];
        ship?: { rangeLy?: number };
        error?: string;
      };
      setCompare(
        r.ok
          ? {
              jumps: j.jumps ?? 0,
              boosted: j.boosted ?? 0,
              refuels: j.refuels ?? 0,
              rangeLy: j.ship?.rangeLy ?? null,
              marks: (j.hops ?? []).map((h) => ({
                name: h.name,
                x: h.x,
                y: h.y,
                z: h.z,
                kind: h.kind,
                jumps: h.jumps,
                boosted: h.boosted,
                refuel: h.refuel,
                refuelHalf: h.refuelHalf,
              })),
            }
          : noCompare(j.error ?? `Plan failed (${r.status})`),
      );
    } catch (e) {
      setCompare(noCompare(e instanceof Error ? e.message : String(e)));
    } finally {
      setBusy(false);
    }
  };

  const fly = async () => {
    if (!route) return;
    setBusy(true);
    setError(null);
    try {
      const r = await fetch("/api/spansh-route/fly", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        // The stops too (review P13): a route forgotten from the kept list, or pushed out of it, still flies.
        body: JSON.stringify({
          job: route.job,
          keep: flownStops.slice(1),
          kind: route.kind,
          rangeLy: route.rangeLy,
          boost: route.boost,
          stops: route.stops.map(({ name, x, y, z, jumps, neutron, refuel, inject }) => ({ name, x, y, z, jumps, neutron, refuel, inject })),
        }),
      });
      const j = (await r.json()) as { next?: string | null; stops?: number; error?: string };
      if (!r.ok) throw new Error(j.error ?? `Failed (${r.status})`);
      const marks = marksOf(route, dropped);
      keepNeutronMarks(marks);
      onRoute(marks);
      setEdexoOnMap(false);
      refreshLive();
      setNote(
        `${route.kind === "carrier" ? "Following" : "Flying"} ${j.stops} stop${j.stops === 1 ? "" : "s"}${j.next ? `: ${j.next} is on the clipboard` : ""}. F6 copies the next stop again.`,
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const stopFlying = async () => {
    const r = await sendJson("/api/neutron/live", { stop: true, why: "Spansh route drawer" }).catch(() => null);
    // Said only when it did (review 2026-11-05: "Stopped." showed after a failed request too).
    if (!r?.ok) return setError("Could not stop the route: is EDEXO's server running?");
    // Seen here, so the map does not take the line drawn below away again when it hears of this stop.
    const stopped = (await r.json().catch(() => null)) as LiveDTO | null;
    if (stopped) flownLine(stopped);
    refreshLive();
    // Nothing flown now: the route read here gets the map's line, else the line goes.
    if (route) {
      keepNeutronMarks(marksOf(route));
      onRoute(marksOf(route));
    } else {
      keepNeutronMarks([]);
      onRoute([]);
    }
    setNote("Stopped: no stop is copied after a jump any more.");
  };

  const toggle = (i: number) =>
    setDropped((cur) => {
      const n = new Set(cur);
      if (n.has(i)) n.delete(i);
      else n.add(i);
      return n;
    });

  return (
    <aside className="g3d-drawer g3d-menu g3d-plan g3d-spansh-drawer" aria-label="Spansh route" data-testid="g3d-spansh">
      <MenuHead title="Spansh route" help={G3D_HELP.spansh} />
      {live ? <LiveRouteBanner view={live} onStop={() => void stopFlying()} /> : null}
      <div className={`g3d-menu__section${live ? "" : " g3d-menu__section--first"}`}>
        <details className="g3d-spansh-plan" open={!route}>
          <summary>Plan a route on Spansh</summary>
          <SpanshPlanForm busy={busy || asked != null} onAsk={plan} />
        </details>
        {asked ? (
          <p className="g3d-panel__note" role="status" data-testid="spansh-waiting">
            Spansh is planning the route (<Waited since={asked.at} />). Most take a few seconds, a long one a minute or two.{" "}
            <button type="button" className="g3d-linkbtn" onClick={() => setAsked(null)}>
              Stop waiting
            </button>
          </p>
        ) : null}
        {error ? <p className="g3d-panel__note g3d-panel__note--warn">{error}</p> : null}
        {note ? <p className="g3d-panel__note">{note}</p> : null}
      </div>
      <div className="g3d-menu__section">
        <MenuRow label="Spansh link" hint="The address of a Spansh results page (exobiology, road to riches, neutron, galaxy plotter or fleet carrier), or its job id">
          <input
            className="g3d-input g3d-input--wide g3d-row__val"
            value={text}
            placeholder="https://spansh.co.uk/…/results/…"
            aria-label="Spansh link"
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && text.trim()) void read();
            }}
          />
        </MenuRow>
        <div className="g3d-spansh-read">
          <button type="button" className="btn-top-toggle" disabled={busy || !text.trim()} onClick={() => void read()}>
            Read from Spansh
          </button>
          <label
            className={`btn-top-toggle g3d-spansh-file${busy ? " is-disabled" : ""}`}
            title="A route saved from Spansh: its JSON, or the CSV of its Download as CSV button. Kept with the other routes."
          >
            Import a file…
            <input
              type="file"
              accept=".json,.csv,application/json,text/csv"
              disabled={busy}
              onChange={(e) => {
                const f = e.target.files?.[0];
                e.target.value = "";
                if (f) void importFile(f);
              }}
            />
          </label>
        </div>
        {savedRoutes.length ? (
          <details className="g3d-spansh-saved" open={!route}>
            <summary title="Every route read is kept here: Spansh deletes its results within hours">
              Kept routes ({savedRoutes.length})
            </summary>
            <ul>
              {savedRoutes.map((s) => (
                <li key={s.job} className={route?.job === s.job ? "is-on" : undefined}>
                  <button
                    type="button"
                    className="g3d-linkbtn"
                    disabled={busy}
                    title={`Read ${new Date(s.readAt).toLocaleString(undefined)}`}
                    onClick={() => {
                      setText(s.job);
                      void read(s.job);
                    }}
                  >
                    {KIND_NAME[s.kind]}
                    {s.from ? ` from ${s.from}` : ""}
                    {s.to ? ` to ${s.to}` : ""}
                  </button>{" "}
                  <small className="dim">
                    {s.stops} stop{s.stops === 1 ? "" : "s"}
                    {s.totalValueCr ? ` · ${fmtCrShort(s.totalValueCr)} CR` : ""} · {new Date(s.readAt).toLocaleDateString()}
                  </small>{" "}
                  <button type="button" className="g3d-linkbtn" aria-label={`Forget the route from ${s.from ?? "Spansh"}`} title="Forget it" onClick={() => void forget(s.job)}>
                    ×
                  </button>
                </li>
              ))}
            </ul>
          </details>
        ) : null}
      </div>

      {route ? (
        <div className="g3d-menu__section">
          <p className="g3d-panel__note">
            <b>{KIND_NAME[route.kind]}</b>
            {route.from ? ` from ${route.from}` : ""}
            {route.to ? ` to ${route.to}` : ""}: {route.stops.length - 1} stop{route.stops.length === 2 ? "" : "s"},{" "}
            {route.totalJumps.toLocaleString("en-US")} jump{route.totalJumps === 1 ? "" : "s"}
            {route.rangeLy ? ` at ${route.rangeLy} ly` : ""}.{" "}
            {route.url ? (
              <a className="carriers-source-link" href={route.url} target="_blank" rel="noopener noreferrer">
                Open on Spansh
              </a>
            ) : (
              <span className="dim">Imported from a file.</span>
            )}
            {fromCopy && route.url ? <span className="dim"> (EDEXO&apos;s kept copy: Spansh may have deleted it since)</span> : null}
          </p>

          {valued ? (
            <>
              <p className="g3d-panel__note" data-testid="spansh-compare">
                Kept stops: Spansh {fmtCrShort(totals.spansh)} CR · EDEXO {fmtCrShort(totals.edexo)} CR
                {valuesRead < systems.length ? ` (EDEXO has read ${valuesRead} of ${systems.length} systems)` : ""}.{" "}
                {route.kind === "exobiology"
                  ? "Spansh adds up the species recorded on each body at full price; EDEXO's is its expected value: each species' chance there times its price."
                  : "Spansh's mapping and scan estimates beside EDEXO's FSS of the whole system plus its worthwhile planets mapped."}
              </p>
              <MenuRow label="Drop stops EDEXO values under" hint="Unticks every stop EDEXO values under this (5m, 500k, or credits); tick them again by hand">
                <input
                  className="g3d-input g3d-row__val"
                  inputMode="decimal"
                  value={floor}
                  placeholder="e.g. 5m"
                  aria-label="Drop stops EDEXO values under"
                  onChange={(e) => setFloor(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") dropUnder();
                  }}
                />
              </MenuRow>
              <button type="button" className="btn-top-toggle" disabled={!floor.trim()} onClick={dropUnder}>
                Drop them
              </button>
            </>
          ) : route.kind !== "carrier" ? (
            <>
              <MenuRow label="Plan EDEXO's at" hint="The jump range EDEXO plans the same two ends with: the one Spansh was given, or your ship's now">
                <span className="g3d-row__val">
                  {(
                    [
                      ["spansh", route.rangeLy ? `Spansh's ${route.rangeLy} ly` : "Spansh's range"],
                      ["ship", "My ship's range"],
                    ] as const
                  ).map(([k, label]) => (
                    <button
                      key={k}
                      type="button"
                      className={`fdb-chip${rangeFrom === k ? " fdb-chip--on" : ""}`}
                      aria-pressed={rangeFrom === k}
                      onClick={() => {
                        setRangeFrom(k);
                        setCompare(null);
                        if (edexoOnMap) void showOnMap(false, null);
                      }}
                    >
                      {label}
                    </button>
                  ))}
                </span>
              </MenuRow>
              <button type="button" className="btn-top-toggle" disabled={busy} onClick={() => void compareWithEdexo()}>
                Plan it with EDEXO too
              </button>
              {onOpenNeutron ? (
                <button
                  type="button"
                  className="btn-top-toggle"
                  title="The Neutron tab with this route's start and end filled in, to plan it there with every option"
                  onClick={() => {
                    const ends = [route.stops[0]!, route.stops[route.stops.length - 1]!].map((s) => ({
                      name: s.name,
                      x: s.x,
                      y: s.y,
                      z: s.z,
                      ...(s.id64 && Number.isSafeInteger(Number(s.id64)) ? { address: Number(s.id64) } : {}),
                    }));
                    handToNeutron(ends);
                    onOpenNeutron();
                  }}
                >
                  Open in Neutron tab
                </button>
              ) : null}
              {compare?.error ? (
                <p className="g3d-panel__note g3d-panel__note--warn" data-testid="spansh-compare">
                  EDEXO could not plan it: {compare.error}
                </p>
              ) : compare ? (
                <>
                  <table className="fdb-table g3d-neutron-table g3d-spansh-vs" data-testid="spansh-compare">
                    <thead>
                      <tr>
                        <th />
                        <th>Spansh</th>
                        <th>EDEXO</th>
                      </tr>
                    </thead>
                    <tbody>
                      {(
                        [
                          ["Jumps", "jumps"],
                          ["Supercharged", "boosted"],
                          ["Refuel stops", "refuels"],
                        ] as const
                      ).map(([label, k]) => (
                        <tr key={k}>
                          <td>{label}</td>
                          <td title={spanshCounts(route)[k] == null ? "Spansh's neutron plotter plans no fuel stops" : undefined}>
                            {spanshCounts(route)[k]?.toLocaleString("en-US") ?? "—"}
                          </td>
                          <td>{compare[k].toLocaleString("en-US")}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  <p className="g3d-panel__note">
                    EDEXO at {compare.rangeLy ? `${rangeText(compare.rangeLy)} ly` : "your ship's range"} with your ship&apos;s tank
                    {route.rangeLy ? `; Spansh at ${route.rangeLy} ly` : ""}. The Neutron tab plans and flies EDEXO&apos;s in full.
                  </p>
                  {compare.marks.length ? (
                    <button type="button" className="btn-top-toggle" onClick={() => void showOnMap(!edexoOnMap)}>
                      {edexoOnMap ? "Show Spansh's route on the map" : "Show EDEXO's route on the map"}
                    </button>
                  ) : null}
                </>
              ) : null}
            </>
          ) : (
            <p className="g3d-panel__note">
              Follow with my carrier: when your carrier arrives at a stop, the next one goes to the clipboard to paste in the
              carrier&apos;s galaxy map. Restock tritium where the list says.
            </p>
          )}

          <button type="button" className="btn-top-toggle" disabled={busy || flownStops.length < 2} onClick={() => void fly()}>
            {route.kind === "carrier" ? "Follow with my carrier" : "Fly this route"}
            {dropped.size ? ` (${flownStops.length - 1} stops)` : ""}
          </button>

          <SpanshStopTable route={route} dropped={dropped} valued={valued} valueOf={edexoOf} next={next} onToggle={toggle} onFocus={onFocus} />
        </div>
      ) : null}
    </aside>
  );
}
