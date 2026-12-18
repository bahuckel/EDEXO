/**
 * EDEXO Trader (`?screen=trader`, plan-1.4.8 item 21; owner 2026-12-18): the most profitable round trips A -> B -> A
 * and single trips A -> B for the ship flown, from EDEXO-API's markets.
 *
 * His scope: the ship found by itself (hold, pad); limits he sets, nothing set = no limit (distance from him, A -> B,
 * the station's distance from its star, prices from the last n days); fleet carriers and surface stations in or out;
 * illegal goods, permit systems and anarchies as options; ranked by profit per trip, with the profit per hour at his
 * own pace once he has flown a round trip (src/server/traderPace.ts).
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import { fmtCrExact, fmtCrShort, fmtLs, fmtLy } from "../../shared/format";
import { copyText } from "../copyText";
import { usePersistedState } from "../usePersistedState";
import { COMMODITY_SPANSH_SLUGS_BY_NORM_KEY } from "../../shared/colonize/commoditySpanshSlugs.gen";
import "./trader.css";

type Pad = "S" | "M" | "L";

interface Ship {
  type: string | null;
  typeName: string;
  name: string | null;
  cargoT: number | null;
  pad: Pad;
  ladenRangeLy: number | null;
}
interface Pace {
  roundTrips: number;
  secondsPerJump: number | null;
  stopSeconds: number;
  longestJumpLy: number | null;
  lastAt: string;
  last: { from: string; to: string; minutes: number };
}
interface Station {
  marketId: string;
  name: string;
  system: string;
  type: string | null;
  carrier: boolean;
  pads: [number, number, number] | null;
  distLs: number | null;
  updated: string;
  youLy: number;
}
interface Leg {
  commodity: string;
  buy: number;
  sell: number;
  qty: number;
  unitProfit: number;
  profit: number;
  unusual?: true;
}
interface Route {
  from: Station;
  to: Station;
  ly: number;
  out: Leg | null;
  back?: Leg | null;
  profit: number;
  seconds: number | null;
  perHour: number | null;
}
interface Answer {
  routes: Route[];
  round?: Route[];
  searched: { stations: number; commodities: number; nearestOnly?: number; ms: number };
  pace: Pace | null;
  ship: Ship;
  search: { cargo: number; pad: Pad; x: number; y: number; z: number };
}
interface State {
  ship: Ship;
  position: { system: string | null; x: number; y: number; z: number } | null;
  pace: Pace | null;
}

/** What the commander set; "" = no limit (owner: "nothing set = infinite"), ship values "" = the ship's own. */
interface Limits {
  cargo: string;
  pad: "" | Pad;
  r: string;
  hop: string;
  maxLs: string;
  maxAgeDays: string;
  carriers: boolean;
  surface: boolean;
  prohibited: boolean;
  permit: boolean;
  anarchy: boolean;
  unusual: boolean;
}
const NO_LIMITS: Limits = {
  cargo: "",
  pad: "",
  r: "",
  hop: "",
  maxLs: "",
  maxAgeDays: "",
  carriers: false,
  surface: true,
  prohibited: true,
  permit: true,
  anarchy: true,
  unusual: true,
};
const isLimits = (v: unknown): v is Limits =>
  !!v && typeof v === "object" && Object.keys(NO_LIMITS).every((k) => typeof (v as Record<string, unknown>)[k] === typeof NO_LIMITS[k as keyof Limits]);

const isTab = (v: unknown): v is "round" | "single" => v === "round" || v === "single";

function queryOf(l: Limits): string {
  const p = new URLSearchParams();
  for (const k of ["cargo", "r", "hop", "maxLs", "maxAgeDays"] as const) {
    const v = l[k].trim();
    if (v !== "" && Number.isFinite(Number(v)) && Number(v) > 0) p.set(k, v);
  }
  if (l.pad) p.set("pad", l.pad);
  if (l.carriers) p.set("carriers", "1");
  if (!l.surface) p.set("surface", "0");
  if (!l.prohibited) p.set("prohibited", "0");
  if (!l.permit) p.set("permit", "0");
  if (!l.anarchy) p.set("anarchy", "0");
  if (!l.unusual) p.set("unusual", "0");
  return p.toString();
}

function ago(iso: string): string {
  const s = (Date.now() - Date.parse(iso)) / 1000;
  if (!Number.isFinite(s)) return "";
  if (s < 3600) return `${Math.max(1, Math.round(s / 60))} min ago`;
  if (s < 86_400) return `${Math.round(s / 3600)} h ago`;
  const d = Math.round(s / 86_400);
  return d < 60 ? `${d} d ago` : d < 730 ? `${Math.round(d / 30)} months ago` : `${Math.round(d / 365)} years ago`;
}

function duration(s: number): string {
  if (s < 90) return `${Math.round(s)} s`;
  const m = Math.round(s / 60);
  return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60} min`;
}

/** A commodity's name in the game ("thermalcoolingunits" -> "Thermal Cooling Units"); the symbol when not listed. */
export function commodityName(symbol: string): string {
  const known = COMMODITY_SPANSH_SLUGS_BY_NORM_KEY[symbol.toLowerCase()]?.[0];
  return known ?? symbol.charAt(0).toUpperCase() + symbol.slice(1);
}

const padText = (p: [number, number, number] | null) => (p ? (p[2] > 0 ? "L" : p[1] > 0 ? "M" : "S") : "?");

const UNUSUAL =
  "This price is over three times the galactic average (or under a third of it): it may already be gone, or be a bad report.";

function StationCell({ s }: { s: Station }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="trader-station">
      <button
        type="button"
        className="trader-station__system"
        title="Copy the system name (for the galaxy map)"
        onClick={() => {
          void copyText(s.system).then(() => {
            setCopied(true);
            setTimeout(() => setCopied(false), 1200);
          });
        }}
      >
        {s.system}
        {copied ? <span className="trader-copied"> copied</span> : null}
      </button>
      <span className="trader-station__name">{s.name}</span>
      <span className="trader-station__facts">
        {s.carrier ? "Fleet carrier · " : ""}
        {padText(s.pads)} pad · {s.distLs != null ? fmtLs(s.distLs) : "? Ls"} · {fmtLy(s.youLy)} from you · prices {ago(s.updated)}
      </span>
    </div>
  );
}

function LegCell({ leg, empty }: { leg: Leg | null | undefined; empty: string }) {
  if (!leg) return <span className="trader-muted">{empty}</span>;
  return (
    <div className="trader-leg" title={`Buy at ${fmtCrExact(leg.buy)}, sell at ${fmtCrExact(leg.sell)}: ${fmtCrExact(leg.unitProfit)} a ton`}>
      <span className="trader-leg__what">
        {leg.qty.toLocaleString(undefined)} t {commodityName(leg.commodity)}
        {leg.unusual ? (
          <span className="trader-warn" title={UNUSUAL}>
            {" "}
            ⚠
          </span>
        ) : null}
      </span>
      <span className="trader-leg__money">
        {fmtCrShort(leg.unitProfit)} a ton · {fmtCrShort(leg.profit)}
      </span>
    </div>
  );
}

function RoutesTable({ rows, round, pace }: { rows: Route[]; round: boolean; pace: Pace | null }) {
  if (!rows.length) return <p className="trader-note">No route matches these limits.</p>;
  return (
    <table className="trader-table">
      <thead>
        <tr>
          <th>#</th>
          <th>{round ? "A (start)" : "Buy at"}</th>
          <th>{round ? "B" : "Sell at"}</th>
          <th className="num">Ly</th>
          <th>{round ? "A → B" : "Cargo"}</th>
          {round ? <th>B → A</th> : null}
          <th className="num">Profit a trip</th>
          <th className="num" title={pace ? "At your own pace (your last round trips)" : "Fly one round trip first"}>
            Per hour
          </th>
        </tr>
      </thead>
      <tbody>
        {rows.map((r, i) => (
          <tr key={`${r.from.marketId}-${r.to.marketId}`}>
            <td className="trader-rank">{i + 1}</td>
            <td>
              <StationCell s={r.from} />
            </td>
            <td>
              <StationCell s={r.to} />
            </td>
            <td className="num">{fmtLy(r.ly)}</td>
            <td>
              <LegCell leg={r.out} empty="fly empty" />
            </td>
            {round ? (
              <td>
                <LegCell leg={r.back} empty="fly back empty" />
              </td>
            ) : null}
            <td className="num trader-profit" title={fmtCrExact(r.profit)}>
              {fmtCrShort(r.profit)}
            </td>
            <td className="num" title={r.seconds != null ? `About ${duration(r.seconds)} at your pace` : undefined}>
              {r.perHour != null ? fmtCrShort(r.perHour) : <span className="trader-muted">—</span>}
              {r.seconds != null ? <span className="trader-time">{duration(r.seconds)}</span> : null}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function NumberLimit(props: { label: string; unit: string; value: string; onChange: (v: string) => void; placeholder?: string; title?: string }) {
  return (
    <label className="trader-field" title={props.title}>
      <span>{props.label}</span>
      <input
        type="number"
        min={0}
        inputMode="decimal"
        value={props.value}
        placeholder={props.placeholder ?? "no limit"}
        onChange={(e) => props.onChange(e.target.value)}
      />
      <em>{props.unit}</em>
    </label>
  );
}

function Check(props: { label: string; checked: boolean; onChange: (v: boolean) => void; title?: string }) {
  return (
    <label className="trader-check" title={props.title}>
      <input type="checkbox" checked={props.checked} onChange={(e) => props.onChange(e.target.checked)} />
      <span>{props.label}</span>
    </label>
  );
}

export function TraderScreen() {
  const [limits, setLimits] = usePersistedState<Limits>("edexo.trader.limits", NO_LIMITS, isLimits);
  const [tab, setTab] = usePersistedState<"round" | "single">("edexo.trader.tab", "round", isTab);
  const [state, setState] = useState<State | null>(null);
  const [answer, setAnswer] = useState<Answer | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const set = <K extends keyof Limits>(k: K, v: Limits[K]) => setLimits((l) => ({ ...l, [k]: v }));

  useEffect(() => {
    document.title = "EDEXO Trader";
    // The desktop app's window draws its own title bar (electron/appWindows.cjs): the bar drags it, room for Windows' buttons.
    const bridge = (window as unknown as { edexoElectron?: { customTitleBar?: boolean } }).edexoElectron;
    document.documentElement.classList.toggle("custom-title-bar", bridge?.customTitleBar === true);
  }, []);

  const loadState = useCallback(async () => {
    try {
      const r = await fetch("/api/trader/state");
      if (r.ok) setState((await r.json()) as State);
    } catch {
      /* the search says why */
    }
  }, []);

  const search = useCallback(async () => {
    setBusy(true);
    setError(null);
    try {
      const r = await fetch(`/api/trader/routes?${queryOf(limits)}`);
      const j = (await r.json()) as Answer & { error?: string };
      if (!r.ok) throw new Error(j.error || `The search failed (${r.status}).`);
      setAnswer(j);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }, [limits]);

  useEffect(() => {
    void loadState();
    void search();
    // the first search only: later ones on the button (a search is a question of the moment)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const ship = answer?.ship ?? state?.ship ?? null;
  const pace = answer?.pace ?? state?.pace ?? null;
  const rows = useMemo(() => (tab === "round" ? (answer?.round ?? []) : (answer?.routes ?? [])), [answer, tab]);

  return (
    <div className="trader">
      <header className="trader-bar">
        <span className="trader-bar__title">EDEXO Trader</span>
        <span className="trader-bar__ship" title={ship?.ladenRangeLy ? "Jump range with the hold full" : undefined}>
          {ship?.type ? (
            <>
              {ship.name ? `${ship.name} · ` : ""}
              {ship.typeName} · {ship.cargoT ?? "?"} t · {ship.pad} pad
              {ship.ladenRangeLy ? ` · ${fmtLy(ship.ladenRangeLy)} laden` : ""}
            </>
          ) : (
            "Ship not known yet: start the game, or set the hold and pad below"
          )}
        </span>
        {state?.position?.system ? <span className="trader-bar__where">at {state.position.system}</span> : null}
      </header>

      <section className="trader-panel">
        <div className="trader-row">
          <span className="trader-row__label">Ship</span>
          <NumberLimit
            label="Hold"
            unit="t"
            value={limits.cargo}
            placeholder={ship?.cargoT != null ? `${ship.cargoT} (yours)` : "tons"}
            onChange={(v) => set("cargo", v)}
            title="Empty: your ship's hold"
          />
          <label className="trader-field" title="Empty: your ship's pad">
            <span>Pad</span>
            <select value={limits.pad} onChange={(e) => set("pad", e.target.value as Limits["pad"])}>
              <option value="">{ship ? `${ship.pad} (yours)` : "yours"}</option>
              <option value="S">S</option>
              <option value="M">M</option>
              <option value="L">L</option>
            </select>
          </label>
        </div>
        <div className="trader-row">
          <span className="trader-row__label">Limits</span>
          <NumberLimit label="From you" unit="ly" value={limits.r} onChange={(v) => set("r", v)} title="How far the first station may be from you" />
          <NumberLimit label="A to B" unit="ly" value={limits.hop} onChange={(v) => set("hop", v)} title="How far apart the two stations may be" />
          <NumberLimit label="Station from star" unit="Ls" value={limits.maxLs} onChange={(v) => set("maxLs", v)} />
          <NumberLimit
            label="Prices from the last"
            unit="days"
            value={limits.maxAgeDays}
            onChange={(v) => set("maxAgeDays", v)}
            placeholder="any age"
          />
        </div>
        <div className="trader-row">
          <span className="trader-row__label">Include</span>
          <Check label="Surface stations" checked={limits.surface} onChange={(v) => set("surface", v)} title="Planetary ports and settlements" />
          <Check label="Fleet carriers" checked={limits.carriers} onChange={(v) => set("carriers", v)} title="Carriers move: their market may be gone" />
          <span className="trader-row__label trader-row__label--gap">Skip</span>
          <Check label="Illegal goods" checked={!limits.prohibited} onChange={(v) => set("prohibited", !v)} title="Goods the selling or buying station prohibits" />
          <Check label="Permit systems" checked={!limits.permit} onChange={(v) => set("permit", !v)} />
          <Check label="Anarchy systems" checked={!limits.anarchy} onChange={(v) => set("anarchy", !v)} />
          <Check label="Unusual prices" checked={!limits.unusual} onChange={(v) => set("unusual", !v)} title={UNUSUAL} />
        </div>
        <div className="trader-row trader-row--end">
          <button type="button" className="trader-go" onClick={() => void search()} disabled={busy}>
            {busy ? "Searching…" : "Search"}
          </button>
          <button type="button" className="trader-link" onClick={() => setLimits(NO_LIMITS)}>
            Clear limits
          </button>
          <span className="trader-pace">
            {pace ? (
              <>
                Your pace: {pace.secondsPerJump != null ? `${Math.round(pace.secondsPerJump)} s a jump · ` : ""}
                {duration(pace.stopSeconds)} a stop plus supercruise · from {pace.roundTrips} round trip{pace.roundTrips === 1 ? "" : "s"} (last:{" "}
                {pace.last.from} ⇄ {pace.last.to}, {pace.last.minutes} min)
              </>
            ) : (
              "Per hour shows after your first round trip: buy at A, sell at B, dock at A again."
            )}
          </span>
        </div>
      </section>

      <nav className="trader-tabs" role="tablist">
        <button type="button" role="tab" aria-selected={tab === "round"} className={tab === "round" ? "on" : ""} onClick={() => setTab("round")}>
          Round trips A → B → A
        </button>
        <button type="button" role="tab" aria-selected={tab === "single"} className={tab === "single" ? "on" : ""} onClick={() => setTab("single")}>
          Single trips A → B
        </button>
        {answer ? (
          <span className="trader-searched">
            {answer.searched.stations.toLocaleString(undefined)} stations
            {answer.searched.nearestOnly ? ` (the ${answer.searched.nearestOnly.toLocaleString(undefined)} nearest you)` : ""} ·{" "}
            {answer.searched.commodities} goods · {answer.searched.ms} ms
          </span>
        ) : null}
      </nav>

      <main className="trader-body">
        {error ? <p className="trader-error">{error}</p> : null}
        {!answer && !error ? <p className="trader-note">{busy ? "Searching…" : ""}</p> : null}
        {answer ? <RoutesTable rows={rows} round={tab === "round"} pace={pace} /> : null}
      </main>
    </div>
  );
}
