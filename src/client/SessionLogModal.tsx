/**
 * The session log (owner 2026-12-12: "It should be a full log similar to EDDiscovery's main screen, not just visited
 * systems landings footfalls and so on"): every journal line of a period but Music, newest first, one row each with
 * the time, an icon for its kind, the event in words and what it says (server/journalLog.ts, GET /api/journal-log).
 * Periods: this game session, the last day, 7 / 30 days, 3 / 6 months, a year, or two dates; a search box.
 *
 * Live (owner: "session log does not get live events"): while the period reaches today, the rows written since the
 * newest one are asked for every 2 s and come in at the top. A row opens to every field of its line. The icon is a
 * slot per row (a category glyph now); 1.4.7 puts an image per event in it.
 */
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { withTransition } from "./motion";
import { fmtCrShort } from "@shared/format";
import { useToast } from "./ui/feedback";
import { ModalHead } from "./ui/ModalHead";
import { useModal, useScreenRole } from "./ui/useModal";
import type { SessionLogDTO } from "@shared/types";
import type {
  JournalLogCategory,
  JournalLogLineDTO,
  JournalLogNewerDTO,
  JournalLogPageDTO,
  JournalLogRowDTO,
} from "@shared/journalLog";
import { copyText } from "./copyText";

type Period = "session" | "day" | "7d" | "30d" | "90d" | "182d" | "365d" | "custom";

const PERIODS: readonly [Period, string][] = [
  ["session", "This session"],
  ["day", "Last day"],
  ["7d", "7 days"],
  ["30d", "30 days"],
  ["90d", "3 months"],
  ["182d", "6 months"],
  ["365d", "1 year"],
  ["custom", "Dates…"],
];

const DAY_MS = 86_400_000;
const PERIOD_DAYS: Partial<Record<Period, number>> = { day: 1, "7d": 7, "30d": 30, "90d": 90, "182d": 182, "365d": 365 };
const PAGE = 300;
const LIVE_MS = 2000;

/** A local date as YYYY-MM-DD, for the date inputs. */
const ymd = (d: Date): string =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

/** The request's range for a period (custom: local midnight of the first day to the end of the last). */
export function periodRange(
  period: Period,
  custom: { from: string; to: string },
  now = Date.now(),
): { session?: true; from?: string; to?: string } {
  if (period === "session") return { session: true };
  const days = PERIOD_DAYS[period];
  if (days) return { from: new Date(now - days * DAY_MS).toISOString() };
  const from = custom.from ? new Date(`${custom.from}T00:00:00`) : null;
  const to = custom.to ? new Date(`${custom.to}T23:59:59`) : null;
  return {
    ...(from && !Number.isNaN(from.getTime()) ? { from: from.toISOString() } : {}),
    ...(to && !Number.isNaN(to.getTime()) ? { to: to.toISOString() } : {}),
  };
}

const timeOf = (iso: string): string =>
  new Date(iso).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
const dayOf = (iso: string): string =>
  new Date(iso).toLocaleDateString([], { weekday: "long", day: "numeric", month: "long", year: "numeric" });

/* ------------------------------------------------------------------------------------------------ icons */

/** One glyph per kind of event, drawn in the kind's colour: the slot 1.4.7 fills with an image per event. */
const ICON_PATHS: Record<JournalLogCategory, ReactNode> = {
  travel: <path d="M5 6l6 6-6 6M12 6l6 6-6 6" />,
  scan: (
    <>
      <circle cx="12" cy="12" r="8" />
      <circle cx="12" cy="12" r="3" />
      <path d="M12 12l5.5-5.5" />
    </>
  ),
  bio: <path d="M5 19c0-8 6-14 14-14 0 8-6 14-14 14zM5 19l8-8" />,
  dock: <path d="M12 4v10M8 10l4 4 4-4M5 19h14" />,
  combat: (
    <>
      <circle cx="12" cy="12" r="6.5" />
      <path d="M12 2.5v5M12 16.5v5M2.5 12h5M16.5 12h5" />
    </>
  ),
  comms: <path d="M4 5h16v11H10l-6 4z" />,
  mission: <path d="M6 21V4h11l-2 4 2 4H6" />,
  trade: <path d="M4 8l8-4 8 4v8l-8 4-8-4zM4 8l8 4 8-4M12 12v8" />,
  money: (
    <>
      <circle cx="12" cy="12" r="8" />
      <path d="M14.5 9h-3.5a1.5 1.5 0 000 3h2a1.5 1.5 0 010 3H9.5M12 7.5v1.5M12 15v1.5" />
    </>
  ),
  ship: <path d="M12 3l7 17-7-4-7 4z" />,
  materials: <path d="M12 3l8 4.5v9L12 21l-8-4.5v-9zM12 12l8-4.5M12 12v9M12 12L4 7.5" />,
  onfoot: (
    <>
      <circle cx="12" cy="5.5" r="2.3" />
      <path d="M12 8.5v6.5M8 21l4-6 4 6M7 11.5h10" />
    </>
  ),
  carrier: <path d="M3 14h18l-2 4H5zM7 14V9h10v5M10.5 9V6h3v3" />,
  game: <path d="M12 3v8M7.5 6.2a7.5 7.5 0 109 0" />,
  media: (
    <>
      <rect x="3" y="7" width="18" height="13" rx="2" />
      <circle cx="12" cy="13.5" r="3.3" />
      <path d="M8.5 7l1.5-2.5h4L15.5 7" />
    </>
  ),
  other: <circle cx="12" cy="12" r="2.5" />,
};

const CATEGORY_NAME: Record<JournalLogCategory, string> = {
  travel: "Travel",
  scan: "Scans and signals",
  bio: "Exobiology",
  dock: "Docking and landing",
  combat: "Combat and crime",
  comms: "Messages and wing",
  mission: "Missions",
  trade: "Trade, mining and colonisation",
  money: "Credits",
  ship: "Ship and outfitting",
  materials: "Materials and engineering",
  onfoot: "On foot",
  carrier: "Fleet carrier",
  game: "Game and commander",
  media: "Screenshots",
  other: "Other",
};

function EventIcon({ cat, event }: { cat: JournalLogCategory; event: string }) {
  return (
    <span className={`jlog-ico jlog-ico--${cat}`} data-event={event} title={CATEGORY_NAME[cat]} aria-hidden>
      <svg
        viewBox="0 0 24 24"
        width="16"
        height="16"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        {ICON_PATHS[cat]}
      </svg>
    </span>
  );
}

/* ------------------------------------------------------------------------------------------------ rows */

/** One row on screen: a journal line, or a same-second burst of one event (like EDDiscovery's "2 Texts From npc"). */
interface ShownRow {
  id: string;
  at: string;
  event: string;
  label: string;
  cat: JournalLogCategory;
  count: number;
  texts: string[];
}

function asText(rows: JournalLogRowDTO[]): string {
  return rows.map((r) => `${ymd(new Date(r.at))} ${timeOf(r.at)}  ${r.label}${r.text ? `  ${r.text}` : ""}`).join("\n") + "\n";
}

/** An id is a name, not an amount: no thousands separators ("SystemAddress", "MarketID", "BodyID"). */
const IS_ID = /(ID|Id|Address)$/;

/** A game symbol with no words of its own ("$PlanetaryMiningLocation_Name;") in words. */
const tidy = (v: string): string => {
  const m = /^\$(.+?);?$/.exec(v);
  return m ? m[1]!.replace(/_name$/i, "").replace(/_/g, " ").replace(/([a-z])([A-Z])/g, "$1 $2") : v;
};

/** A field's value as text: the game's own words where it gave them, amounts with separators, lists one by one. */
function fieldText(v: unknown, key = ""): string {
  if (v == null) return "";
  if (typeof v === "number") return IS_ID.test(key) ? String(v) : v.toLocaleString("en-US", { maximumFractionDigits: 6 });
  if (typeof v === "boolean") return v ? "yes" : "no";
  if (typeof v === "string") return tidy(v);
  if (Array.isArray(v)) return v.length ? v.map((x) => fieldText(x)).join(" · ") : "none";
  const o = v as Record<string, unknown>;
  return Object.entries(o)
    .filter(([k]) => !k.endsWith("_Localised"))
    .map(([k, x]) => {
      const words = o[`${k}_Localised`];
      return `${k}: ${typeof words === "string" && words ? words : fieldText(x, k)}`;
    })
    .join(", ");
}

/** Every field of one line, fetched when the row opens. */
function LineDetail({ id, burst }: { id: string; burst: string[] | null }) {
  const [line, setLine] = useState<JournalLogLineDTO | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const ac = new AbortController();
    fetch(`/api/journal-log/line?id=${encodeURIComponent(id)}`, { signal: ac.signal })
      .then((r) => (r.ok ? (r.json() as Promise<JournalLogLineDTO>) : Promise.reject(new Error(String(r.status)))))
      .then(setLine)
      .catch(() => {
        if (!ac.signal.aborted) setFailed(true);
      });
    return () => ac.abort();
  }, [id]);
  const fields = line
    ? Object.entries(line.fields).filter(([k]) => k !== "timestamp" && k !== "event" && !k.endsWith("_Localised"))
    : [];
  return (
    <div className="jlog-detail">
      {burst && burst.length > 1 ? (
        <ol className="jlog-detail__burst">
          {burst.map((t, i) => (
            <li key={i}>{t}</li>
          ))}
        </ol>
      ) : null}
      {failed ? (
        <p className="dim tiny">This line could not be read (the journal file moved or changed).</p>
      ) : !line ? (
        <p className="dim tiny">Reading the line…</p>
      ) : (
        <>
          {burst && burst.length > 1 ? <p className="jlog-detail__note dim tiny">The first of the {burst.length} lines:</p> : null}
          <dl className="jlog-detail__fields">
            {fields.map(([k, v]) => {
              const words = line.fields[`${k}_Localised`];
              return (
                <div key={k} className="jlog-detail__f">
                  <dt>{k}</dt>
                  <dd>
                    {typeof words === "string" && words ? (
                      <>
                        {words} <span className="dim">({fieldText(v, k)})</span>
                      </>
                    ) : (
                      fieldText(v, k)
                    )}
                  </dd>
                </div>
              );
            })}
          </dl>
        </>
      )}
    </div>
  );
}

export function SessionLogModal({ log, onClose }: { log: SessionLogDTO | null; onClose: () => void }) {
  const dialogRef = useModal<HTMLDivElement>(true, onClose);
  const screenRole = useScreenRole();
  const toast = useToast();
  const [period, setPeriod] = useState<Period>("session");
  const [custom, setCustom] = useState(() => ({ from: ymd(new Date(Date.now() - 7 * DAY_MS)), to: ymd(new Date()) }));
  const [typed, setTyped] = useState("");
  const [q, setQ] = useState("");
  const [rows, setRows] = useState<JournalLogRowDTO[]>([]);
  const [page, setPage] = useState<JournalLogPageDTO | null>(null);
  const [head, setHead] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  const [copied, setCopied] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const [fresh, setFresh] = useState<ReadonlySet<string>>(() => new Set());
  const [tick, setTick] = useState(0);
  const ask = useRef<AbortController | null>(null);

  // The search waits for a pause in typing.
  useEffect(() => {
    const t = setTimeout(() => setQ(typed.trim()), 300);
    return () => clearTimeout(t);
  }, [typed]);

  const range = useMemo(() => periodRange(period, custom), [period, custom]);
  // Live while the period reaches today: every period but a custom one that ends before today.
  const live = period !== "custom" || !custom.to || custom.to >= ymd(new Date());

  const load = (cursor: string | null) => {
    ask.current?.abort();
    const ac = new AbortController();
    ask.current = ac;
    const p = new URLSearchParams();
    if (range.session) p.set("session", "1");
    if (range.from) p.set("from", range.from);
    if (range.to) p.set("to", range.to);
    if (q) p.set("q", q);
    p.set("limit", String(PAGE));
    if (cursor) p.set("cursor", cursor);
    setLoading(true);
    setFailed(false);
    // A new period or search: the old rows go, so they never sit under the new question.
    if (!cursor) {
      setRows([]);
      setPage(null);
      setHead(null);
      setOpen(null);
      setFresh(new Set());
    }
    fetch(`/api/journal-log?${p.toString()}`, { signal: ac.signal })
      .then((r) => (r.ok ? (r.json() as Promise<JournalLogPageDTO>) : Promise.reject(new Error(String(r.status)))))
      .then((d) => {
        if (ac.signal.aborted) return;
        setPage(d);
        if (!cursor) setHead(d.head);
        setRows((old) => (cursor ? [...old, ...d.rows] : d.rows));
        setLoading(false);
      })
      .catch(() => {
        if (ac.signal.aborted) return;
        setFailed(true);
        setLoading(false);
      });
  };
  const loadRef = useRef(load);
  loadRef.current = load;

  useEffect(() => {
    loadRef.current(null);
    return () => ask.current?.abort();
  }, [range, q]);

  // The live rows: asked for after the last line read, every LIVE_MS while the window is visible.
  useEffect(() => {
    if (!live || !head || loading) return;
    let stopped = false;
    const t = setTimeout(() => {
      // A hidden window asks nothing and looks again on the next tick.
      if (document.hidden) {
        setTick((n) => n + 1);
        return;
      }
      const p = new URLSearchParams({ after: head });
      if (q) p.set("q", q);
      if (range.to) p.set("to", range.to);
      fetch(`/api/journal-log/newer?${p.toString()}`)
        .then((r) => (r.ok ? (r.json() as Promise<JournalLogNewerDTO>) : null))
        .then((d) => {
          if (stopped || !d) return;
          if (d.reset) {
            loadRef.current(null);
            return;
          }
          if (d.rows.length) {
            // A line written while the page was read can come both ways: keep it once.
            setRows((old) => {
              const have = new Set(old.slice(0, 400).map((r) => r.id));
              const add = d.rows.filter((r) => !have.has(r.id));
              return add.length ? [...add, ...old] : old;
            });
            setFresh(new Set(d.rows.map((r) => r.id)));
          }
          setHead(d.head ?? head);
          setTick((n) => n + 1);
        })
        .catch(() => {
          if (!stopped) setTick((n) => n + 1);
        });
    }, LIVE_MS);
    return () => {
      stopped = true;
      clearTimeout(t);
    };
  }, [live, head, loading, q, range.to, tick]);

  // Day headings between the rows, and a same-second burst of one event as one row.
  const grouped = useMemo(() => {
    const out: Array<{ day: string; rows: ShownRow[] }> = [];
    for (const r of rows) {
      const day = dayOf(r.at);
      let last = out[out.length - 1];
      if (!last || last.day !== day) {
        last = { day, rows: [] };
        out.push(last);
      }
      const prev = last.rows[last.rows.length - 1];
      if (prev && prev.event === r.event && prev.at === r.at) {
        prev.count++;
        if (r.text) prev.texts.push(r.text);
      } else last.rows.push({ id: r.id, at: r.at, event: r.event, label: r.label, cat: r.cat, count: 1, texts: r.text ? [r.text] : [] });
    }
    return out;
  }, [rows]);

  const copy = async () => {
    if (!rows.length) return;
    try {
      await copyText(asText(rows));
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      toast.error("Clipboard blocked — select the text and copy it instead.");
    }
  };

  const sessionFrom = period === "session" && page?.from ? `${dayOf(page.from)}, ${timeOf(page.from)}` : null;
  const count = `${rows.length.toLocaleString("en-US")} ${rows.length === 1 ? "entry" : "entries"}${page?.cursor ? " so far" : ""}`;

  return (
    <div className="modal-backdrop" role="presentation" onClick={() => withTransition(onClose)}>
      <div
        ref={dialogRef}
        className="modal-panel modal-panel--session"
        {...screenRole}
        aria-labelledby="session-log-title"
        onClick={(e) => e.stopPropagation()}
      >
        <ModalHead
          title="Session log"
          titleId="session-log-title"
          onClose={onClose}
          helpTitle="What the session log shows"
          help={<SessionLogHelp />}
          tools={
            <button
              type="button"
              className="btn-top-neutral session-copy ui-btn ui-btn--secondary ui-btn--sm"
              onClick={() => void copy()}
              disabled={!rows.length}
              title="Copy the rows shown, as text"
            >
              {copied ? "Copied" : "Copy"}
            </button>
          }
        />
        <div className="modal-body modal-body--session">
          <div className="jlog-toolbar">
            <div className="jlog-bar" role="radiogroup" aria-label="Period">
              {PERIODS.map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  role="radio"
                  aria-checked={period === id}
                  className={`disc-tab${period === id ? " disc-tab--on" : ""}`}
                  onClick={() => setPeriod(id)}
                >
                  {label}
                </button>
              ))}
            </div>
            <div className="jlog-tools">
              {period === "custom" ? (
                <span className="jlog-dates">
                  <label>
                    <span className="jlog-dates__k">From</span>
                    <input
                      type="date"
                      className="my-exo-search-input jlog-date"
                      value={custom.from}
                      max={custom.to || undefined}
                      onChange={(e) => setCustom((c) => ({ ...c, from: e.target.value }))}
                    />
                  </label>
                  <label>
                    <span className="jlog-dates__k">To</span>
                    <input
                      type="date"
                      className="my-exo-search-input jlog-date"
                      value={custom.to}
                      min={custom.from || undefined}
                      onChange={(e) => setCustom((c) => ({ ...c, to: e.target.value }))}
                    />
                  </label>
                </span>
              ) : null}
              <input
                type="search"
                className="my-exo-search-input jlog-search"
                placeholder="Search events, systems, bodies, stations, messages…"
                aria-label="Search the log"
                value={typed}
                onChange={(e) => setTyped(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") setQ(typed.trim());
                }}
              />
            </div>
          </div>
          {period === "session" && log ? (
            <div className="facts facts--session">
              <div className="fact">
                <span className="fact-k">Systems</span>
                <span className="fact-v">{log.systems.length}</span>
              </div>
              <div className="fact">
                <span className="fact-k">Landings</span>
                <span className="fact-v">{log.landings.length}</span>
              </div>
              <div className="fact fact--tone-open">
                <span className="fact-k">First footfalls</span>
                <span className="fact-v">{log.firstFootfalls}</span>
              </div>
              <div className="fact">
                <span className="fact-k">Species analysed</span>
                <span className="fact-v">{log.samples.length}</span>
              </div>
              <div className="fact">
                <span className="fact-k">Analysed value</span>
                <span className="fact-v">{fmtCrShort(log.creditsAnalysed)} CR</span>
              </div>
              <div className="fact">
                <span className="fact-k">Sold</span>
                <span className="fact-v">{fmtCrShort(log.creditsSold)} CR</span>
              </div>
            </div>
          ) : null}
          <div className="jlog-status" aria-live="polite">
            {live && !failed ? (
              <span className="jlog-live" title="New journal lines come in at the top as the game writes them">
                <span className="jlog-live__dot" aria-hidden />
                Live
              </span>
            ) : null}
            <span className="dim tiny">
              {failed
                ? "Could not read the journals."
                : loading && !rows.length
                  ? q
                    ? `Searching the journals for “${q}”…`
                    : "Reading the journals…"
                  : `${count}${sessionFrom ? ` · this session began ${sessionFrom}` : ""}${q ? ` · matching “${q}”` : ""}`}
            </span>
          </div>
          <div className="jlog-table">
            <div className="jlog-head" aria-hidden>
              <span>Time</span>
              <span />
              <span>Event</span>
              <span>Details</span>
            </div>
            <div className="jlog-list">
              {!loading && !failed && !rows.length ? (
                <p className="dim jlog-empty">
                  {q
                    ? "Nothing matches in this period."
                    : period === "session" && !page?.from
                      ? "No game session in the journals yet."
                      : "Nothing in this period."}
                </p>
              ) : null}
              {grouped.map((g) => (
                <section key={g.day} className="jlog-day" aria-label={g.day}>
                  <h4 className="jlog-day__h">{g.day}</h4>
                  {g.rows.map((r) => {
                    const isOpen = open === r.id;
                    return (
                      <div key={r.id} className="jlog-rowwrap">
                        <button
                          type="button"
                          aria-expanded={isOpen}
                          className={`jlog-row${isOpen ? " jlog-row--open" : ""}${fresh.has(r.id) ? " jlog-row--new" : ""}`}
                          onClick={() => setOpen(isOpen ? null : r.id)}
                        >
                          <span className="jlog-t">{timeOf(r.at)}</span>
                          <EventIcon cat={r.cat} event={r.event} />
                          <span className="jlog-ev" title={r.label}>
                            {r.label}
                            {r.count > 1 ? <span className="jlog-n"> ×{r.count}</span> : null}
                          </span>
                          <span className="jlog-text">{r.texts.join(" · ")}</span>
                        </button>
                        {isOpen ? <LineDetail id={r.id} burst={r.count > 1 ? r.texts : null} /> : null}
                      </div>
                    );
                  })}
                </section>
              ))}
              {page?.cursor ? (
                <button
                  type="button"
                  className="ui-btn ui-btn--secondary ui-btn--sm jlog-more"
                  disabled={loading}
                  onClick={() => load(page.cursor)}
                >
                  {loading ? "Reading…" : `Older entries (${PAGE} more)`}
                </button>
              ) : null}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

/** Behind the "?" beside the × (owner, 2026-10-23). */
function SessionLogHelp() {
  return (
    <>
      <p>
        Every line the game writes to its journal in the period you pick, newest first: jumps, scans, docking, messages,
        combat, missions, trade, materials, biology and the rest (all but the music changes), each with the time, an
        icon for its kind, the event and what it says. Click a row for every field of its line.
      </p>
      <p>
        <strong>This session</strong> starts at your last login to the game. <strong>Dates…</strong> shows two dates;
        both days count in full. While the period reaches today the list is <strong>live</strong>: new lines come in at
        the top as the game writes them.
      </p>
      <p>
        The search looks in the event&apos;s name, the text and the journal line itself, so a system, body or station
        name always finds its lines. A burst of one event in the same second (a system&apos;s signals on arrival) is one
        row with a count. The counts at the top of This session are what EDEXO tracked since it started.{" "}
        <strong>Copy</strong> puts the rows shown on the clipboard as text.
      </p>
    </>
  );
}
