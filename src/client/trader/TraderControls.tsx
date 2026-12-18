/**
 * Trader's search panel: where to start, the limits (a few presets each, or a number of his own; "Any" = no limit,
 * owner 2026-12-18: "nothing set = infinite"), which stations count and what to leave out. Compare's fold panel, its
 * tab chips as toggles, Colonize's input. Beside the results on a wide window (TraderControls); a one-line bar above
 * them that opens the same form on a narrow one (SearchBar, owner 2026-12-18: narrow must stay workable).
 */
import { useEffect, useId, useRef, useState } from "react";
import { ChevronDown, MapPin, Search, SlidersHorizontal, X } from "lucide-react";
import { FoldPanel } from "../ui/Fold";
import { limitsSummary } from "./traderFormat";
import { NO_LIMITS, type TradeFrom, type TradeLimits } from "./traderTypes";
import type { TraderModel } from "./useTrader";

type NumKey = "r" | "hop" | "maxLs" | "maxAgeDays";

const PRESETS: Record<NumKey, { label: string; unit: string; values: number[]; help: string }> = {
  r: { label: "From you to A", unit: "ly", values: [25, 50, 100, 250], help: "How far the first station may be from where the search starts" },
  hop: { label: "A to B", unit: "ly", values: [15, 30, 60, 120], help: "How far apart the two stations may be" },
  maxLs: { label: "Station from its star", unit: "Ls", values: [1000, 5000, 20000], help: "Far stations cost minutes of supercruise each way" },
  maxAgeDays: { label: "Prices updated within", unit: "days", values: [1, 3, 7, 30], help: "Older prices may have moved since; none set: any age" },
};

/** A limit: Any, a few presets, or his own number. */
function LimitRow({ k, value, onChange }: { k: NumKey; value: string; onChange: (v: string) => void }) {
  const p = PRESETS[k];
  const isPreset = value === "" || p.values.includes(Number(value));
  const [own, setOwn] = useState(!isPreset);
  const id = useId();
  useEffect(() => {
    if (!isPreset) setOwn(true);
  }, [isPreset]);
  const fmt = (n: number) => (k === "maxLs" ? n.toLocaleString("en-US") : String(n));
  return (
    <div className="tr-limit" role="group" aria-labelledby={id}>
      <span className="tr-limit__label" id={id} title={p.help}>
        {p.label}
      </span>
      <div className="tr-seg">
        <button type="button" className={`tr-seg__opt${value === "" && !own ? " on" : ""}`} aria-pressed={value === "" && !own} onClick={() => (setOwn(false), onChange(""))}>
          Any
        </button>
        {p.values.map((n) => {
          const on = !own && Number(value) === n;
          return (
            <button key={n} type="button" className={`tr-seg__opt${on ? " on" : ""}`} aria-pressed={on} onClick={() => (setOwn(false), onChange(String(n)))}>
              {fmt(n)}
            </button>
          );
        })}
        {own ? (
          <input
            className="tr-input tr-seg__own"
            type="number"
            min={0}
            inputMode="decimal"
            value={value}
            autoFocus={isPreset}
            placeholder="any"
            aria-label={`${p.label} (${p.unit})`}
            onChange={(e) => onChange(e.target.value)}
          />
        ) : (
          <button type="button" className="tr-seg__opt tr-seg__opt--own" onClick={() => setOwn(true)} title="A number of your own">
            …
          </button>
        )}
        <span className="tr-seg__unit">{p.unit}</span>
      </div>
    </div>
  );
}

function Toggle({ on, label, title, onChange, tone }: { on: boolean; label: string; title?: string; onChange: (v: boolean) => void; tone?: "skip" }) {
  return (
    <button type="button" className={`tr-toggle${on ? " on" : ""}${tone ? ` tr-toggle--${tone}` : ""}`} aria-pressed={on} title={title} onClick={() => onChange(!on)}>
      {label}
    </button>
  );
}

/** Where the search starts: where he is, or a system he types (its position from the name search). */
function FromPicker({ m, here }: { m: TraderModel; here: string | null }) {
  const [q, setQ] = useState("");
  const [hits, setHits] = useState<TradeFrom[]>([]);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const timer = useRef<number | null>(null);
  useEffect(() => {
    if (timer.current) window.clearTimeout(timer.current);
    const t = q.trim();
    if (t.length < 3) {
      setHits([]);
      setNote(null);
      return;
    }
    const ac = new AbortController();
    timer.current = window.setTimeout(() => {
      setBusy(true);
      type Found = { systems?: Array<{ starSystem: string; x?: number; y?: number; z?: number }>; error?: string };
      fetch(`/api/system/spansh-search?q=${encodeURIComponent(t)}`, { signal: ac.signal })
        .then(async (r) => {
          const j = (await r.json().catch(() => null)) as Found | null;
          // A failed search says so (review 2026-12-18: it read "no system by that name").
          if (!r.ok) throw new Error(j?.error || `The system search failed (${r.status}).`);
          return j;
        })
        .then((j) => {
          const placed = (j?.systems ?? [])
            .filter((s) => [s.x, s.y, s.z].every((v) => typeof v === "number"))
            .slice(0, 8)
            .map((s) => ({ name: s.starSystem, x: s.x!, y: s.y!, z: s.z! }));
          setHits(placed);
          setNote(placed.length ? null : "No system with a known position by that name.");
        })
        .catch((e: unknown) => {
          if (ac.signal.aborted) return;
          setHits([]);
          setNote(e instanceof Error ? e.message : "The system search failed.");
        })
        .finally(() => setBusy(false));
    }, 300);
    return () => ac.abort();
  }, [q]);
  const pick = (f: TradeFrom | null) => {
    m.setFrom(f);
    setQ("");
    setHits([]);
    void m.search(m.limits, f);
  };
  return (
    <div className="tr-from">
      <div className="tr-seg" role="radiogroup" aria-label="Search from">
        <button type="button" role="radio" aria-checked={!m.from} className={`tr-seg__opt${!m.from ? " on" : ""}`} onClick={() => pick(null)}>
          <MapPin size={13} aria-hidden="true" /> Where you are{here ? `: ${here}` : ""}
        </button>
        {m.from ? (
          <span className="tr-seg__opt on tr-from__picked" role="radio" aria-checked="true">
            {m.from.name}
            <button type="button" className="tr-from__clear" aria-label="Search from where you are again" onClick={() => pick(null)}>
              <X size={12} />
            </button>
          </span>
        ) : null}
      </div>
      <div className="tr-from__search">
        <Search size={14} className="tr-from__icon" aria-hidden="true" />
        <input
          className="tr-input tr-from__input"
          type="search"
          value={q}
          placeholder="Plan from another system…"
          aria-label="Plan from another system"
          onChange={(e) => setQ(e.target.value)}
        />
        {q.trim().length >= 3 ? (
          <ul className="tr-from__hits" role="listbox">
            {busy && !hits.length ? <li className="tr-from__note">Looking…</li> : null}
            {hits.map((h) => (
              <li key={h.name}>
                <button type="button" role="option" aria-selected="false" onClick={() => pick(h)}>
                  {h.name}
                </button>
              </li>
            ))}
            {note && !busy ? <li className="tr-from__note">{note}</li> : null}
          </ul>
        ) : null}
      </div>
    </div>
  );
}

const SEARCH_HELP = (
  <>
    <p>
      Every limit is yours to set; <b>Any</b> means none. Without a distance from you, the 2,000 stations nearest the start
      are searched.
    </p>
    <p>
      Prices come from EDEXO-API: what commanders' games reported through EDDN, newest per station. A price far from the
      galactic average is marked <b>unusual</b>: it may be a real spike, or already gone.
    </p>
  </>
);

/** The search beside the results (a wide window). */
export function TraderControls({ m, here }: { m: TraderModel; here: string | null }) {
  const summary = limitsSummary(m.limits);
  return (
    <FoldPanel
      foldKey="tr-search"
      heading="h2"
      className="tr-panel"
      title="Search"
      summary={summary.length ? summary.join(" · ") : "no limits"}
      help={SEARCH_HELP}
    >
      <SearchForm m={m} here={here} />
    </FoldPanel>
  );
}

/**
 * The search above the results on a narrow window: one line saying where from and which limits, the form only when
 * he opens it, and shut again once the answer comes (the routes are what he opened the window for).
 */
export function SearchBar({ m, here }: { m: TraderModel; here: string | null }) {
  const [open, setOpen] = useState(false);
  const bodyId = useId();
  const summary = limitsSummary(m.limits);
  const seen = useRef(m.answer);
  useEffect(() => {
    if (m.answer === seen.current) return;
    seen.current = m.answer;
    setOpen(false);
  }, [m.answer]);
  return (
    <section className={`panel tr-searchbar${open ? " tr-searchbar--open" : ""}`}>
      <button type="button" className="tr-searchbar__head" aria-expanded={open} aria-controls={bodyId} onClick={() => setOpen(!open)}>
        <SlidersHorizontal size={16} aria-hidden="true" className="tr-searchbar__icon" />
        <span className="tr-searchbar__text">
          <span className="tr-group__title">Search</span>
          <span className="tr-searchbar__sum">
            From {m.from?.name ?? here ?? "where you are"} · {summary.length ? summary.join(" · ") : "no limits"}
          </span>
        </span>
        <span className="tr-searchbar__edit">
          {open ? "Close" : "Change"}
          <ChevronDown size={14} aria-hidden="true" className={open ? "tr-flip" : undefined} />
        </span>
      </button>
      {open ? (
        <div id={bodyId} className="tr-searchbar__body">
          <SearchForm m={m} here={here} />
        </div>
      ) : null}
    </section>
  );
}

function SearchForm({ m, here }: { m: TraderModel; here: string | null }) {
  const l = m.limits;
  const set = <K extends keyof TradeLimits>(k: K, v: TradeLimits[K]) => m.setLimits((x) => ({ ...x, [k]: v }));
  const set_ = (k: NumKey) => (v: string) => set(k, v);
  const summary = limitsSummary(l);
  return (
    <form
      className="tr-form"
      onSubmit={(e) => {
        e.preventDefault();
        void m.search();
      }}
    >
      <div className="tr-group">
        <span className="tr-group__title">Start</span>
        <FromPicker m={m} here={here} />
      </div>
      <div className="tr-group">
        <span className="tr-group__title">Limits</span>
        <LimitRow k="r" value={l.r} onChange={set_("r")} />
        <LimitRow k="hop" value={l.hop} onChange={set_("hop")} />
        <LimitRow k="maxLs" value={l.maxLs} onChange={set_("maxLs")} />
        <LimitRow k="maxAgeDays" value={l.maxAgeDays} onChange={set_("maxAgeDays")} />
      </div>
      <div className="tr-group">
        <span className="tr-group__title">Stations</span>
        <div className="tr-toggles">
          <Toggle on={l.surface} label="Surface ports" title="Planetary ports, outposts and settlements" onChange={(v) => set("surface", v)} />
          <Toggle on={l.carriers} label="Fleet carriers" title="Carriers move and change their market: check before you fly" onChange={(v) => set("carriers", v)} />
        </div>
      </div>
      <div className="tr-group">
        <span className="tr-group__title">Leave out</span>
        <div className="tr-toggles">
          <Toggle tone="skip" on={!l.prohibited} label="Illegal goods" title="Goods either station prohibits" onChange={(v) => set("prohibited", !v)} />
          <Toggle tone="skip" on={!l.permit} label="Permit systems" title="Systems that need a permit (Sol, Achenar, Alioth …)" onChange={(v) => set("permit", !v)} />
          <Toggle tone="skip" on={!l.anarchy} label="Anarchies" title="Systems without a government: no security" onChange={(v) => set("anarchy", !v)} />
          <Toggle tone="skip" on={!l.unusual} label="Unusual prices" title="Over three times the galactic average, or under a third of it" onChange={(v) => set("unusual", !v)} />
        </div>
      </div>
      <div className="tr-form__go">
        <button type="submit" className="btn-confirm-go ui-btn ui-btn--primary ui-btn--md" disabled={m.busy}>
          {m.busy ? "Searching…" : "Search"}
        </button>
        {summary.length || l.cargo || l.pad ? (
          <button type="button" className="tr-link" onClick={() => m.setLimits(NO_LIMITS)}>
            Clear all limits
          </button>
        ) : null}
      </div>
    </form>
  );
}
