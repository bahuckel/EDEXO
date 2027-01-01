/**
 * EDEXO Trader (`?screen=trader`, plan-1.4.8 item 21; owner 2026-12-18): the most profitable round trips A -> B -> A
 * and single trips A -> B for the ship flown, from EDEXO-API's markets, and the commander's own runs.
 *
 * On the app's shell as Colonize is (owner 2026-12-18: "should be more like the rest of the app"): Compare's app bar
 * with Trader's tray (ship, hold, pad, range, where, pace), tab chips, fold panels, fact tiles, chamfered cards.
 */
import { useEffect, useState, type ReactNode } from "react";
import { RefreshCw } from "lucide-react";
import { fmtLy } from "../../shared/format";
import { typedWhole } from "../../shared/typedNumber";
import { AppLegalFooter } from "../AppLegalFooter";
import { HeaderBar } from "../HeaderBar";
import { HexSignals } from "../HexSignals";
import { HOLD_PRESETS } from "../holdPresets";
import { TabHost } from "../tabs/TabHost";
import { UiFeedbackProvider } from "../ui/feedback";
import { EmptyState } from "../ui/EmptyState";
import { LoadingNote } from "../ui/Loading";
import { SkeletonRows } from "../ui/Skeleton";
import { Select } from "../ui/Select";
import { tabListKeyDown } from "../ui/Tabs";
import { useMediaQuery } from "../ui/Menu";
import { useLiveSnapshot } from "../useLiveSnapshot";
import { withTransition } from "../motion";
import { RouteCard } from "./RouteCard";
import { RunsView, PacePanel } from "./RunsView";
import { SearchBar, TraderControls } from "./TraderControls";
import { duration, limitsSummary } from "./traderFormat";
import type { Pad, TradeSort, TraderTab } from "./traderTypes";
import { useTrader, type TraderModel } from "./useTrader";
import "./trader.css";

const noop = () => undefined;

const SORT_OPTIONS: { value: TradeSort; label: string }[] = [
  { value: "profit", label: "Profit a trip" },
  { value: "perHour", label: "Profit per hour" },
  { value: "perTon", label: "Profit a ton" },
  { value: "nearest", label: "Nearest start" },
  { value: "hop", label: "Shortest hop" },
];

type Snapshot = NonNullable<ReturnType<typeof useLiveSnapshot>["snapshot"]>;

/** Below this the search no longer fits beside the routes: it becomes a bar above them (trader.css uses the same). */
const NARROW = "(max-width: 959px)";

export function TraderScreen() {
  const { snapshot, connected } = useLiveSnapshot("shell");
  useEffect(() => {
    document.title = "EDEXO Trader";
  }, []);
  return (
    <UiFeedbackProvider>
      <HexSignals />
      {snapshot ? (
        <TabHost>
          <div className="app-shell">
            <TraderApp snapshot={snapshot} connected={connected} />
            <AppLegalFooter />
          </div>
        </TabHost>
      ) : (
        <LoadingNote className="screen-loading" />
      )}
    </UiFeedbackProvider>
  );
}

function TraderApp({ snapshot, connected }: { snapshot: Snapshot; connected: boolean }) {
  const here = snapshot.currentSystem ?? null;
  const m = useTrader(here);
  const narrow = useMediaQuery(NARROW);
  const tabs: Array<[TraderTab, string, number | undefined]> = [
    ["round", "Round trips", m.answer?.round?.length],
    ["single", "Single trips", m.answer?.routes.length],
    ["runs", "Your runs", m.state?.runs.length],
  ];
  return (
    <>
      <HeaderBar
        app="trader"
        snap={snapshot}
        connected={connected}
        encyclopediaSpawnCompare={null}
        onOpenSystemMap={noop}
        trayContent={<TraderTray m={m} here={here} />}
        trayLabel="your ship, its hold and pad, where you are and your pace"
      />
      <div className="tr">
        <nav className="tr-tabs" role="tablist" aria-label="Trader" onKeyDown={(ev) => tabListKeyDown(ev, { follow: true })}>
          {tabs.map(([k, label, n]) => (
            <button
              key={k}
              type="button"
              role="tab"
              className={`tab${m.tab === k ? " on" : ""}`}
              aria-selected={m.tab === k}
              tabIndex={m.tab === k ? 0 : -1}
              onClick={() => withTransition(() => m.setTab(k))}
            >
              {label}
              {n ? <span className="tr-tab__count">{n}</span> : null}
            </button>
          ))}
        </nav>
        {m.tab === "runs" ? (
          <RunsView
            runs={m.state ? m.state.runs : null}
            pace={m.state?.pace ?? m.answer?.pace ?? null}
            error={m.stateError}
            onRetry={() => void m.reloadState()}
          />
        ) : narrow ? (
          // Narrow: the routes first, the search a bar above them; the pace is in the tray and under Your runs.
          <div className="tr-stack">
            <SearchBar m={m} here={here} />
            <Results m={m} here={here} />
          </div>
        ) : (
          <div className="tr-cols">
            <aside className="tr-side">
              <TraderControls m={m} here={here} />
              <PacePanel pace={m.state?.pace ?? m.answer?.pace ?? null} />
            </aside>
            <main className="tr-wide">
              <Results m={m} here={here} />
            </main>
          </div>
        )}
      </div>
    </>
  );
}

/** Trader's tray under the app bar: Colonize's chips, Trader's facts. */
function TraderTray({ m, here }: { m: TraderModel; here: string | null }) {
  // The state's ship and pace first: read again after every jump, so a swap shows before the next search.
  const ship = m.state?.ship ?? m.answer?.ship ?? null;
  const pace = m.state?.pace ?? m.answer?.pace ?? null;
  const range = m.answer?.rangeLy ?? ship?.ladenRangeLy ?? null;
  return (
    <div className="tr tr-tray">
      <div className="tr-chips">
        <Chip k="Ship" v={ship?.name || ship?.typeName || "Not known yet"} s={ship?.name ? ship.typeName : undefined} />
        <HoldChip m={m} shipCargo={ship?.cargoT ?? null} />
        <PadChip m={m} shipPad={ship?.pad ?? null} />
        <Chip k="Laden" v={range ? fmtLy(range) : "—"} s={range ? "a jump, hold full" : "after a jump"} />
        <Chip k={m.from ? "Planning from" : "You"} v={m.from?.name ?? here ?? "…"} info={!!m.from} />
        <Chip
          k="Pace"
          v={pace ? `${pace.secondsPerJump != null ? `${Math.round(pace.secondsPerJump)} s` : "—"} · ${duration(pace.stopSeconds)}` : "—"}
          s={pace ? "a jump · a stop" : "after a round trip"}
        />
      </div>
      <div className="tr-tray__right">
        <span className="tr-small tr-dim">Markets from EDEXO-API</span>
        <button type="button" className="btn-confirm-go ui-btn ui-btn--primary ui-btn--md" disabled={m.busy} onClick={() => void m.search()}>
          {m.busy ? "Searching…" : "Search"}
        </button>
      </div>
    </div>
  );
}

function Chip({ k, v, s, info }: { k: string; v: ReactNode; s?: string; info?: boolean }) {
  return (
    <span className={`tr-chip${info ? " tr-chip--info" : ""}`}>
      <span className="tr-chip__k">{k}</span>
      <b className="tr-chip__v">{v}</b>
      {s ? <span className="tr-chip__s">{s}</span> : null}
    </span>
  );
}

/** The hold: the ship's, or his own number to plan for another ship (empty: the ship's again). */
function HoldChip({ m, shipCargo }: { m: TraderModel; shipCargo: number | null }) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState("");
  const set = m.limits.cargo;
  const commit = () => {
    const tons = Math.round(typedWhole(draft) ?? 0);
    // What is no number of tons changes nothing: only an empty field (or 0) goes back to the ship's hold.
    if (Number.isFinite(tons) && tons >= 0) m.setLimits((l) => ({ ...l, cargo: tons > 0 ? String(tons) : "" }));
    setEditing(false);
  };
  if (editing)
    return (
      <form
        className="tr-chip"
        onSubmit={(e) => {
          e.preventDefault();
          commit();
        }}
      >
        <label className="tr-chip__k" htmlFor="tr-hold">
          Hold
        </label>
        <input
          id="tr-hold"
          className="tr-input tr-chip__input"
          inputMode="numeric"
          size={5}
          value={draft}
          autoFocus
          placeholder={shipCargo != null ? String(shipCargo) : "t"}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === "Escape") setEditing(false);
          }}
        />
        <span className="tr-chip__s">t · Enter · empty: your ship's</span>
      </form>
    );
  return (
    <button
      type="button"
      className={`tr-chip${set ? " tr-chip--info" : ""}`}
      title="The hold the search fills. Click to plan for another hold size."
      onClick={() => {
        setDraft(set);
        setEditing(true);
      }}
    >
      <span className="tr-chip__k">Hold</span>
      <b className="tr-chip__v">{set ? `${Number(set).toLocaleString("en-US")} t` : shipCargo != null ? `${shipCargo.toLocaleString("en-US")} t` : "? t"}</b>
      <span className="tr-chip__s">{set ? "set by you" : shipCargo === 0 ? "no cargo racks" : "your ship's"}</span>
    </button>
  );
}

/** The pad: the ship's, or S / M / L of his choosing. */
function PadChip({ m, shipPad }: { m: TraderModel; shipPad: Pad | null }) {
  const pad = m.limits.pad || shipPad;
  return (
    <span className={`tr-chip${m.limits.pad ? " tr-chip--info" : ""}`} role="group" aria-label="Landing pad">
      <span className="tr-chip__k">Pad</span>
      <span className="tr-padseg">
        {(["S", "M", "L"] as Pad[]).map((p) => (
          <button
            key={p}
            type="button"
            className={`tr-padseg__opt${pad === p ? " on" : ""}`}
            aria-pressed={pad === p}
            title={p === shipPad ? "Your ship's pad" : `Plan for a ship that needs ${p === "L" ? "a large" : p === "M" ? "a medium" : "a small"} pad`}
            onClick={() => m.setLimits((l) => ({ ...l, pad: p === shipPad ? "" : p }))}
          >
            {p}
          </button>
        ))}
      </span>
    </span>
  );
}

/** His ship carries no cargo (an explorer): plan for a hold of his choosing instead of an error. */
function HoldPrompt({ m }: { m: TraderModel }) {
  const ship = m.state?.ship ?? m.answer?.ship ?? null;
  const [own, setOwn] = useState("");
  const plan = (t: number) => {
    const l = { ...m.limits, cargo: String(t) };
    m.setLimits(l);
    void m.search(l);
  };
  return (
    <div className="tr-holdprompt">
      <span className="tr-group__title">No cargo racks</span>
      <p>
        Your {ship?.typeName || "ship"}
        {ship?.name ? ` (${ship.name})` : ""} carries no cargo. Plan for the hold of the ship you would trade with:
      </p>
      <div className="tr-seg">
        {HOLD_PRESETS.map((t) => (
          <button key={t} type="button" className="tr-seg__opt" onClick={() => plan(t)}>
            {t} t
          </button>
        ))}
        <form
          className="tr-holdprompt__own"
          onSubmit={(e) => {
            e.preventDefault();
            const t = Math.round(Number(own));
            if (t > 0) plan(t);
          }}
        >
          <input className="tr-input tr-seg__own" type="number" min={1} inputMode="numeric" placeholder="tons" aria-label="Hold size in tons" value={own} onChange={(e) => setOwn(e.target.value)} />
          <button type="submit" className="btn-top-neutral" disabled={!(Number(own) > 0)}>
            Plan
          </button>
        </form>
      </div>
      <p className="tr-dim tr-small">The pad comes from your ship too; change it in the bar above (S, M, L).</p>
    </div>
  );
}

function Results({ m, here }: { m: TraderModel; here: string | null }) {
  const a = m.answer;
  const round = m.tab === "round";
  const set = limitsSummary(m.answerLimits ?? m.limits);
  const start = m.answerFrom ?? here;
  return (
    <section className="tr-results" aria-busy={m.busy}>
      <div className="tr-resbar">
        <div className="tr-resbar__count">
          <span className="tr-resbar__n">{a ? m.rows.length : "—"}</span>
          <span className="tr-resbar__what">{round ? "round trips" : "single trips"}</span>
        </div>
        <div className="tr-resbar__line tr-small tr-dim">
          {a ? (
            <>
              {start ? `From ${start} · ` : ""}
              {a.searched.nearestOnly
                ? `the ${a.searched.nearestOnly.toLocaleString("en-US")} nearest stations`
                : `${a.searched.stations.toLocaleString("en-US")} stations`}
              {` · ${a.searched.commodities} goods · ${(a.searched.ms / 1000).toFixed(2)} s`}
              {set.length ? ` · ${set.join(" · ")}` : " · no limits"}
            </>
          ) : m.busy ? (
            "Searching…"
          ) : null}
        </div>
        <div className="tr-resbar__sort">
          <span className="tr-group__title">Order</span>
          <Select<TradeSort> value={m.sort} options={SORT_OPTIONS} onChange={m.setSort} ariaLabel="Order the routes by" />
        </div>
        <button type="button" className="btn-top-neutral tr-again" disabled={m.busy} onClick={() => void m.search()} title="Search again with these limits">
          <RefreshCw size={14} aria-hidden="true" className={m.busy ? "tr-spin" : undefined} /> Again
        </button>
      </div>

      {m.moved ? (
        <div className="tr-note tr-note--info" role="status">
          <span className="tr-note__text">
            You are in {here} now; these routes start from {m.answerFrom}.
          </span>
          <button type="button" className="btn-top-neutral" onClick={() => void m.search()}>
            Search from here
          </button>
        </div>
      ) : null}
      {m.sort === "perHour" && a && !a.pace ? (
        <div className="tr-note tr-note--warn" role="status">
          <span className="tr-note__text">Profit per hour needs your pace: fly one round trip first. Ordered by profit a trip until then.</span>
        </div>
      ) : null}

      {m.needHold ? <HoldPrompt m={m} /> : null}

      {m.error && !m.needHold ? (
        <EmptyState
          tone="error"
          action={
            <button type="button" className="btn-top-neutral" onClick={() => void m.search()}>
              Try again
            </button>
          }
        >
          {m.error}
        </EmptyState>
      ) : null}

      {!a && m.busy ? <SkeletonRows rows={4} /> : null}

      {a && !m.error ? (
        m.rows.length ? (
          <div className={`tr-cards${m.busy ? " tr-cards--busy" : ""}`}>
            {m.rows.map((r, i) => {
              const key = `${r.from.marketId}-${r.to.marketId}`;
              return (
                <RouteCard
                  key={key}
                  r={r}
                  rank={i + 1}
                  round={round}
                  pace={a.pace}
                  rangeLy={a.rangeLy}
                  open={m.openKey === key}
                  onToggle={() => m.setOpenKey(m.openKey === key ? null : key)}
                />
              );
            })}
          </div>
        ) : (
          <EmptyState>
            No route matches these limits. Widen a distance, allow older prices, or let fleet carriers and surface ports in.
          </EmptyState>
        )
      ) : null}
    </section>
  );
}
