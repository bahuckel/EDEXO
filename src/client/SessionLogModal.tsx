/**
 * The session log (owner 2026-12-12: "It should be a full log similar to EDDiscovery's main screen, not just visited
 * systems landings footfalls and so on"): every journal line of a period, newest first, one row each with the time,
 * the event in words and what it says (server/journalLog.ts, GET /api/journal-log). Periods: this game session, the
 * last day, 7 / 30 days, 3 / 6 months, a year, or two dates; a search box; the background lines (music, side-file
 * refreshes) hidden unless asked for. Icons and more come with 1.4.7.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { withTransition } from "./motion";
import { fmtCrShort } from "@shared/format";
import { useToast } from "./ui/feedback";
import { ModalHead } from "./ui/ModalHead";
import { useModal, useScreenRole } from "./ui/useModal";
import type { SessionLogDTO } from "@shared/types";
import type { JournalLogPageDTO, JournalLogRowDTO } from "@shared/journalLog";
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

/** A local date as YYYY-MM-DD, for the date inputs. */
const ymd = (d: Date): string => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

/** The request's range for a period (custom: local midnight of the first day to the end of the last). */
export function periodRange(period: Period, custom: { from: string; to: string }, now = Date.now()): { session?: true; from?: string; to?: string } {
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

/** One row on screen: a journal line, or a same-second burst of one event. */
interface ShownRow {
  at: string;
  event: string;
  label: string;
  count: number;
  texts: string[];
}

const timeOf = (iso: string): string => new Date(iso).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
const dayOf = (iso: string): string =>
  new Date(iso).toLocaleDateString([], { weekday: "long", day: "numeric", month: "long", year: "numeric" });

function asText(rows: JournalLogRowDTO[]): string {
  return (
    rows
      .map((r) => {
        const d = new Date(r.at);
        return `${ymd(d)} ${timeOf(r.at)}  ${r.label}${r.text ? `  ${r.text}` : ""}`;
      })
      .join("\n") + "\n"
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
  const [showAll, setShowAll] = useState(false);
  const [rows, setRows] = useState<JournalLogRowDTO[]>([]);
  const [page, setPage] = useState<JournalLogPageDTO | null>(null);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  const [copied, setCopied] = useState(false);
  const ask = useRef<AbortController | null>(null);

  // The search waits for a pause in typing.
  useEffect(() => {
    const t = setTimeout(() => setQ(typed.trim()), 300);
    return () => clearTimeout(t);
  }, [typed]);

  const load = (cursor: string | null) => {
    ask.current?.abort();
    const ac = new AbortController();
    ask.current = ac;
    const range = periodRange(period, custom);
    const p = new URLSearchParams();
    if (range.session) p.set("session", "1");
    if (range.from) p.set("from", range.from);
    if (range.to) p.set("to", range.to);
    if (q) p.set("q", q);
    if (showAll) p.set("all", "1");
    p.set("limit", String(PAGE));
    if (cursor) p.set("cursor", cursor);
    setLoading(true);
    setFailed(false);
    // A new period or search: the old rows go, so they never sit under the new question.
    if (!cursor) {
      setRows([]);
      setPage(null);
    }
    fetch(`/api/journal-log?${p.toString()}`, { signal: ac.signal })
      .then((r) => (r.ok ? (r.json() as Promise<JournalLogPageDTO>) : Promise.reject(new Error(String(r.status)))))
      .then((d) => {
        if (ac.signal.aborted) return;
        setPage(d);
        setRows((old) => (cursor ? [...old, ...d.rows] : d.rows));
        setLoading(false);
      })
      .catch(() => {
        if (ac.signal.aborted) return;
        setFailed(true);
        setLoading(false);
      });
  };

  useEffect(() => {
    load(null);
    return () => ask.current?.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- a new period, dates, search or filter starts over
  }, [period, custom.from, custom.to, q, showAll]);

  // Day headings between the rows: a list to read, not a sheet. A burst of one event in the same second (a system's
  // 30 signals on arrival, two texts from a station) is one row, like EDDiscovery's "2 Texts From npc".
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
      } else last.rows.push({ at: r.at, event: r.event, label: r.label, count: 1, texts: r.text ? [r.text] : [] });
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
                  From <input type="date" value={custom.from} max={custom.to || undefined} onChange={(e) => setCustom((c) => ({ ...c, from: e.target.value }))} />
                </label>
                <label>
                  to <input type="date" value={custom.to} min={custom.from || undefined} onChange={(e) => setCustom((c) => ({ ...c, to: e.target.value }))} />
                </label>
              </span>
            ) : null}
            <input
              type="search"
              className="jlog-search"
              placeholder="Search: event, system, body, station, text…"
              aria-label="Search the log"
              value={typed}
              onChange={(e) => setTyped(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") setQ(typed.trim());
              }}
            />
            <label className="jlog-check" title="Music, fuel reservoir ticks, ship locker / backpack / cargo snapshots, module info and nav route file refreshes">
              <input type="checkbox" checked={showAll} onChange={(e) => setShowAll(e.target.checked)} /> Background events
            </label>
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
          <p className="dim tiny jlog-status" aria-live="polite">
            {failed
              ? "Could not read the journals."
              : loading && !rows.length
                ? q
                  ? `Searching the journals for “${q}”…`
                  : "Reading the journals…"
                : `${rows.length.toLocaleString("en-US")} ${rows.length === 1 ? "entry" : "entries"}${page?.cursor ? " so far" : ""}${
                    sessionFrom ? ` · this session began ${sessionFrom}` : ""
                  }${q ? ` · matching “${q}”` : ""}`}
          </p>
          {!loading && !failed && !rows.length ? (
            <p className="dim">{q ? "Nothing matches in this period." : period === "session" && !page?.from ? "No game session in the journals yet." : "Nothing in this period."}</p>
          ) : null}
          <div className="jlog-list">
            {grouped.map((g) => (
              <section key={g.day} className="jlog-day">
                <h4 className="jlog-day__h">{g.day}</h4>
                {g.rows.map((r, i) => (
                  <div key={`${r.at}-${i}`} className="jlog-row">
                    <span className="jlog-t">{timeOf(r.at)}</span>
                    <span className="jlog-ev" title={r.label}>
                      {r.label}
                      {r.count > 1 ? <span className="jlog-n"> ×{r.count}</span> : null}
                    </span>
                    <span className="jlog-text">{r.texts.join(" · ")}</span>
                  </div>
                ))}
              </section>
            ))}
            {page?.cursor ? (
              <button type="button" className="ui-btn ui-btn--secondary ui-btn--sm jlog-more" disabled={loading} onClick={() => load(page.cursor)}>
                {loading ? "Reading…" : `Older entries (${PAGE} more)`}
              </button>
            ) : null}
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
        Every line the game wrote to its journal in the period you pick, newest first: jumps, scans, docking, texts,
        combat, missions, trade, biology and everything else, each with the time, the event and what it says.
      </p>
      <p>
        <strong>This session</strong> starts at your last login to the game. <strong>Dates…</strong> shows two dates;
        both days count in full. The search looks in the event's name, the text and the journal line itself, so a
        system, body or station name always finds its lines.
      </p>
      <p>
        <strong>Background events</strong> adds the lines that only say the game refreshed a file or played music
        (music, fuel reservoir ticks, ship locker, backpack and cargo snapshots, module info, nav route updates). The
        counts above the list in This session are what EDEXO tracked since it started. <strong>Copy</strong> puts the
        rows shown on the clipboard as text.
      </p>
    </>
  );
}
