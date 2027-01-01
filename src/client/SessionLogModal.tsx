/**
 * The session log (owner 2026-12-12: "It should be a full log similar to EDDiscovery's main screen, not just visited
 * systems landings footfalls and so on"): every journal line of a period but Music and ShipLocker, newest first, one
 * row each with the time, an icon for the event, the event in words and what it says (server/journalLog.ts,
 * GET /api/journal-log). Periods: this game session, the last day, 7 / 30 days, 3 / 6 months, a year, or two dates.
 *
 * Live: while the period reaches today, the rows written since the newest one are asked for every 2 s and come in at
 * the top. Every row is one line (owner: "if some message is too long (more than 1 line) just add something like
 * (+12 others)"): a list is cut to what fits with "(+N others)", the rest of the row in its drawer with every field of
 * its line. A burst of one event in the same second is one row; the same line written twice shows once.
 */
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { withTransition } from "./motion";
import { fmtCrShort } from "@shared/format";
import { useToast } from "./ui/feedback";
import { ModalHead } from "./ui/ModalHead";
import { useModal, useScreenRole } from "./ui/useModal";
import { DatePicker, ymdOf as ymd } from "./ui/DatePicker";
import { EventIcon } from "./sessionLogIcons";
import type { SessionLogDTO } from "@shared/types";
import type {
  JournalLogCategory,
  JournalLogLineDTO,
  JournalLogNewerDTO,
  JournalLogPageDTO,
  JournalLogRowDTO,
  JournalLogStatsDTO,
} from "@shared/journalLog";
import { copyText } from "./copyText";
import { CopySystemButton } from "./CopySystemButton";
import { ShowOnMapButton } from "./ShowOnMapButton";
import { useTabInFront } from "./tabs/TabHost";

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
/** The longer periods come 300 rows at a time; "This session" all at once (owner 2026-12-12). */
const PAGE = 300;
const SESSION_PAGE = 100_000;
const LIVE_MS = 2000;
/** Live lines that change the cards: they are read again a moment after one comes in. */
const STATS_EVENTS = new Set(["FSDJump", "CarrierJump", "Touchdown", "Disembark", "Scan", "ScanOrganic", "SellOrganicData"]);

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

/* ------------------------------------------------------------------------------------------------ one line */

/** A row's whole text: the lead, then its list. */
const fullText = (text: string, items?: string[]): string =>
  items?.length ? `${text}${text ? ": " : ""}${items.join(" · ")}` : text;

const others = (k: number): string => `(+${k.toLocaleString("en-US")} other${k === 1 ? "" : "s"})`;

/**
 * As much of a list as fits `budget` characters after its lead, at least one item, and how many are left for
 * "(+N others)". A row with no list is cut by the cell itself (an ellipsis); its drawer has the rest.
 */
export function fitLine(text: string, items: string[] | undefined, budget: number): { main: string; rest: number } {
  if (!items?.length) return { main: text, rest: 0 };
  let main = text;
  let shown = 0;
  for (let i = 0; i < items.length; i++) {
    const left = items.length - i - 1;
    const next = `${main}${i === 0 ? (text ? ": " : "") : " · "}${items[i]}`;
    if (shown > 0 && next.length + (left ? others(left).length + 1 : 0) > budget) break;
    main = next;
    shown++;
  }
  return { main, rest: items.length - shown };
}

/** Same texts counted once each, the most frequent first: ["A", "B", "A"] -> ["A ×2", "B"]. */
function counted(list: string[]): string[] {
  const m = new Map<string, number>();
  for (const x of list) m.set(x, (m.get(x) ?? 0) + 1);
  return [...m.entries()].sort((a, b) => b[1] - a[1]).map(([k, c]) => (c > 1 ? `${k} ×${c}` : k));
}

/**
 * The words every text starts with, cut back to a whole word ("Beta AB 8, …" and "Beta AB 6, …" -> "Beta AB"), when
 * they are long enough to be a name worth saying once (a burst of scans in one system).
 */
export function sharedStart(texts: string[]): string {
  if (texts.length < 2) return "";
  let p = texts[0]!;
  for (const t of texts) {
    let i = 0;
    while (i < p.length && i < t.length && p[i] === t[i]) i++;
    p = p.slice(0, i);
    if (!p) return "";
  }
  const cut = p.lastIndexOf(" ");
  const start = cut > 0 ? p.slice(0, cut) : "";
  return start.length >= 10 && texts.every((t) => t.length > start.length + 1) ? start : "";
}

/** One row on screen: a journal line, or a same-second burst of one event (like EDDiscovery's "2 Texts From npc"). */
interface ShownRow {
  id: string;
  at: string;
  event: string;
  label: string;
  cat: JournalLogCategory;
  icon: string;
  /** Lines in the burst (exact repeats counted once). */
  count: number;
  text: string;
  items?: string[];
}

/** Day headings between the rows; a burst as one row, its lines as the list; a line written twice as one. */
export function groupRows(rows: JournalLogRowDTO[]): Array<{ day: string; rows: ShownRow[] }> {
  const out: Array<{ day: string; rows: ShownRow[]; texts: string[][] }> = [];
  for (const r of rows) {
    const day = dayOf(r.at);
    let last = out[out.length - 1];
    if (!last || last.day !== day) {
      last = { day, rows: [], texts: [] };
      out.push(last);
    }
    const prev = last.rows[last.rows.length - 1];
    const full = fullText(r.text, r.items);
    if (prev && prev.event === r.event && prev.at === r.at) {
      last.texts[last.texts.length - 1]!.push(full);
      continue;
    }
    last.rows.push({ id: r.id, at: r.at, event: r.event, label: r.label, cat: r.cat, icon: r.icon, count: 1, text: r.text, items: r.items });
    last.texts.push([full]);
  }
  return out.map((g) => ({
    day: g.day,
    rows: g.rows.map((row, i) => {
      const texts = g.texts[i]!;
      const distinct = new Set(texts);
      if (texts.length === 1 || distinct.size === 1) return row; // one line, or the same line written again
      // A shared start (the system of a burst of scans) is said once, before the list.
      const start = sharedStart([...distinct]);
      const rest = start ? texts.map((t) => t.slice(start.length).replace(/^[\s,:]+/, "")) : texts;
      return { ...row, count: texts.length, text: start, items: counted(rest) };
    }),
  }));
}

/** How many characters fit the Details column: its width over the width of the list's own letters. */
function useCharBudget(headCell: React.RefObject<HTMLElement | null>, list: React.RefObject<HTMLElement | null>): number {
  const [budget, setBudget] = useState(120);
  useLayoutEffect(() => {
    const cell = headCell.current;
    const box = list.current;
    if (!cell || !box) return;
    const ctx = document.createElement("canvas").getContext("2d");
    const measure = () => {
      const sample = box.querySelector(".jlog-text") ?? box;
      if (ctx) ctx.font = getComputedStyle(sample).font;
      const probe = "Resource Extraction Site [High] · Conflict Zone · 6 Planetary Mining Location";
      const per = ctx ? ctx.measureText(probe).width / probe.length : 7;
      // The narrow layout hides the column's head: the list minus the time and icon columns.
      const width = cell.offsetWidth || box.clientWidth - 140;
      setBudget(Math.max(24, Math.floor(width / Math.max(4, per)) - 2));
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(box);
    return () => ro.disconnect();
  }, [headCell, list]);
  return budget;
}

/* ------------------------------------------------------------------------------------------------ drawer */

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
      return `${k}: ${typeof words === "string" && words && !words.startsWith("$") ? words : fieldText(x, k)}`;
    })
    .join(", ");
}

/** Where the line's own system is: a jump and an arrival say it, the others are looked up by name. */
function placeOf(fields: Record<string, unknown>): { x?: number; y?: number; z?: number; addr?: number } {
  const p = fields.StarPos;
  const addr = typeof fields.SystemAddress === "number" ? fields.SystemAddress : undefined;
  return Array.isArray(p) && p.length === 3 && p.every((n) => typeof n === "number") ? { x: p[0], y: p[1], z: p[2], addr } : { addr };
}

/** The rest of a row: its whole text or list, then every field of its line (fetched when it opens). */
function LineDetail({ row, onClose }: { row: ShownRow; onClose: () => void }) {
  const [line, setLine] = useState<JournalLogLineDTO | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const ac = new AbortController();
    fetch(`/api/journal-log/line?id=${encodeURIComponent(row.id)}`, { signal: ac.signal })
      .then((r) => (r.ok ? (r.json() as Promise<JournalLogLineDTO>) : Promise.reject(new Error(String(r.status)))))
      .then(setLine)
      .catch(() => {
        if (!ac.signal.aborted) setFailed(true);
      });
    return () => ac.abort();
  }, [row.id]);
  const fields = line
    ? Object.entries(line.fields).filter(([k]) => k !== "timestamp" && k !== "event" && !k.endsWith("_Localised"))
    : [];
  return (
    <div className="jlog-detail">
      {row.items?.length ? (
        <div className="jlog-detail__list">
          {row.text ? <p className="jlog-detail__lead">{row.text}</p> : null}
          <ul>
            {row.items.map((t, i) => (
              <li key={i}>{t}</li>
            ))}
          </ul>
        </div>
      ) : row.text ? (
        <p className="jlog-detail__lead">{row.text}</p>
      ) : null}
      {failed ? (
        <p className="dim tiny">This line could not be read (the journal file moved or changed).</p>
      ) : !line ? (
        <p className="dim tiny">Reading the line…</p>
      ) : (
        <>
          {row.count > 1 ? <p className="jlog-detail__note dim tiny">Fields of the first of the {row.count} lines:</p> : null}
          <dl className="jlog-detail__fields">
            {fields.map(([k, v]) => {
              const words = line.fields[`${k}_Localised`];
              return (
                <div key={k} className="jlog-detail__f">
                  <dt>{k}</dt>
                  <dd>
                    {typeof words === "string" && words && !words.startsWith("$") ? (
                      <>
                        {words} <span className="dim">({fieldText(v, k)})</span>
                      </>
                    ) : (
                      fieldText(v, k)
                    )}
                    {typeof v === "string" && (k === "StarSystem" || k === "System" || (k === "Name" && line.fields.event === "FSDTarget")) ? (
                      <>
                        <CopySystemButton system={v} />
                        <ShowOnMapButton system={v} {...placeOf(line.fields)} source="From your session log" closePopup={onClose} />
                      </>
                    ) : null}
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

function asText(rows: JournalLogRowDTO[]): string {
  return (
    rows
      .map((r) => {
        const t = fullText(r.text, r.items);
        return `${ymd(new Date(r.at))} ${timeOf(r.at)}  ${r.label}${t ? `  ${t}` : ""}`;
      })
      .join("\n") + "\n"
  );
}

interface LogRowProps {
  row: ShownRow;
  open: boolean;
  fresh: boolean;
  budget: number;
  onToggle: (id: string) => void;
  onClose: () => void;
}

/** A journal line never changes once written; only a burst still coming in does, by its count and its list. */
export function sameLogRow(a: LogRowProps, b: LogRowProps): boolean {
  return (
    a.row.id === b.row.id &&
    a.row.count === b.row.count &&
    a.row.text === b.row.text &&
    a.row.items?.length === b.row.items?.length &&
    a.open === b.open &&
    a.fresh === b.fresh &&
    a.budget === b.budget &&
    a.onToggle === b.onToggle &&
    a.onClose === b.onClose
  );
}

/**
 * One line of the list. Memoised: the log looks for new lines every two seconds and a session has thousands of rows, so
 * only the ones that change are drawn again. Grouping makes new row objects each time, hence the comparison by content.
 */
const LogRow = memo(function LogRow({ row: r, open, fresh, budget, onToggle, onClose }: LogRowProps) {
  const fit = fitLine(r.text, r.items, budget);
  return (
    <div className="jlog-rowwrap">
      <button
        type="button"
        aria-expanded={open}
        className={`jlog-row${open ? " jlog-row--open" : ""}${fresh ? " jlog-row--new" : ""}`}
        onClick={() => onToggle(r.id)}
      >
        <span className="jlog-t">{timeOf(r.at)}</span>
        <EventIcon icon={r.icon} cat={r.cat} event={r.event} />
        <span className="jlog-ev" title={r.label}>
          {r.label}
          {r.count > 1 ? <span className="jlog-n"> ×{r.count}</span> : null}
        </span>
        <span className="jlog-text">
          <span className="jlog-text__main">{fit.main}</span>
          {fit.rest > 0 ? <span className="jlog-text__more">{others(fit.rest)}</span> : null}
        </span>
      </button>
      {open ? <LineDetail row={r} onClose={onClose} /> : null}
    </div>
  );
}, sameLogRow);

/* ------------------------------------------------------------------------------------------------ screen */

export function SessionLogModal({ onClose }: { log: SessionLogDTO | null; onClose: () => void }) {
  const dialogRef = useModal<HTMLDivElement>(true, onClose);
  const screenRole = useScreenRole();
  const toast = useToast();
  const inFront = useTabInFront();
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
  const [stats, setStats] = useState<JournalLogStatsDTO | null>(null);
  const [statsAsk, setStatsAsk] = useState(0);
  /** The next card read follows a live line: it waits a moment so a burst of lines makes one read. */
  const liveStats = useRef(false);
  const ask = useRef<AbortController | null>(null);
  const detailsHead = useRef<HTMLSpanElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);
  const budget = useCharBudget(detailsHead, listRef);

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
    p.set("limit", String(range.session ? SESSION_PAGE : PAGE));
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
  const toggle = useCallback((id: string) => setOpen((now) => (now === id ? null : id)), []);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  const close = useCallback(() => closeRef.current(), []);
  const loadRef = useRef(load);
  loadRef.current = load;

  useEffect(() => {
    loadRef.current(null);
    return () => ask.current?.abort();
  }, [range, q]);

  // The cards: the whole period from the journals, whatever the list shows (owner 2026-12-12). Asked again a moment
  // after a live line that changes them; a year is read once, then only the file the game is writing.
  useEffect(() => {
    const ac = new AbortController();
    const p = new URLSearchParams();
    if (range.session) p.set("session", "1");
    if (range.from) p.set("from", range.from);
    if (range.to) p.set("to", range.to);
    const delay = liveStats.current ? 1500 : 0;
    liveStats.current = false;
    const t = setTimeout(
      () => {
        fetch(`/api/journal-log/stats?${p.toString()}`, { signal: ac.signal })
          .then((r) => (r.ok ? (r.json() as Promise<JournalLogStatsDTO>) : null))
          .then((d) => {
            if (d && !ac.signal.aborted) setStats(d);
          })
          .catch(() => {});
      },
      delay,
    );
    return () => {
      ac.abort();
      clearTimeout(t);
    };
  }, [range, statsAsk]);
  useEffect(() => setStats(null), [range]);

  /*
    The live rows: asked for after the last line read, every LIVE_MS while the window is visible and the log is the tab
    in front. Behind other tabs nothing is asked or drawn; coming back asks at once for all that was written meanwhile.
  */
  const wasBehind = useRef(false);
  useEffect(() => {
    if (!inFront) {
      wasBehind.current = true;
      return;
    }
    if (!live || !head || loading) return;
    const wait = wasBehind.current ? 0 : LIVE_MS;
    wasBehind.current = false;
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
          if (stopped) return;
          if (!d) {
            // An error answer: the next tick asks again, or the live rows would end here.
            setTick((n) => n + 1);
            return;
          }
          if (d.reset) {
            loadRef.current(null);
            return;
          }
          // "This session" is the new one now: its list and its cards start again together.
          if (d.login && range.session) {
            loadRef.current(null);
            setStatsAsk((n) => n + 1);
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
            if (d.rows.some((r) => STATS_EVENTS.has(r.event))) {
              liveStats.current = true;
              setStatsAsk((n) => n + 1);
            }
          }
          setHead(d.head ?? head);
          setTick((n) => n + 1);
        })
        .catch(() => {
          if (!stopped) setTick((n) => n + 1);
        });
    }, wait);
    return () => {
      stopped = true;
      clearTimeout(t);
    };
  }, [inFront, live, head, loading, q, range.session, range.to, tick]);

  const grouped = useMemo(() => groupRows(rows), [rows]);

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
                  <span className="jlog-dates__k">From</span>
                  <DatePicker
                    label="From"
                    value={custom.from}
                    max={custom.to || undefined}
                    onChange={(v) => setCustom((c) => ({ ...c, from: v }))}
                  />
                  <span className="jlog-dates__k">To</span>
                  <DatePicker
                    label="To"
                    value={custom.to}
                    min={custom.from || undefined}
                    max={ymd(new Date())}
                    onChange={(v) => setCustom((c) => ({ ...c, to: v }))}
                  />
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
          <div className="facts facts--session" aria-busy={!stats} title="The whole period, from your journals">
            <div className="fact" title={stats ? `${stats.jumps.toLocaleString("en-US")} jumps` : undefined}>
              <span className="fact-k">Systems</span>
              <span className="fact-v">{stats ? stats.systems.toLocaleString("en-US") : "…"}</span>
            </div>
            <div className="fact">
              <span className="fact-k">Landings</span>
              <span className="fact-v">{stats ? stats.landings.toLocaleString("en-US") : "…"}</span>
            </div>
            <div className="fact fact--tone-open">
              <span className="fact-k">First footfalls</span>
              <span className="fact-v">{stats ? stats.firstFootfalls.toLocaleString("en-US") : "…"}</span>
            </div>
            <div className="fact">
              <span className="fact-k">Species analysed</span>
              <span className="fact-v">{stats ? stats.analysed.toLocaleString("en-US") : "…"}</span>
            </div>
            <div className="fact">
              <span className="fact-k">Analysed value</span>
              <span className="fact-v">{stats ? `${fmtCrShort(stats.analysedValue)} CR` : "…"}</span>
            </div>
            <div className="fact">
              <span className="fact-k">Sold</span>
              <span className="fact-v">{stats ? `${fmtCrShort(stats.sold)} CR` : "…"}</span>
            </div>
          </div>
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
            {failed ? (
              <button type="button" className="ui-btn ui-btn--secondary ui-btn--sm" onClick={() => load(null)}>
                Try again
              </button>
            ) : null}
          </div>
          <div className="jlog-table">
            <div className="jlog-head" aria-hidden>
              <span>Time</span>
              <span />
              <span>Event</span>
              <span ref={detailsHead}>Details</span>
            </div>
            <div className="jlog-list" ref={listRef}>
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
                  {g.rows.map((r) => (
                    <LogRow
                      key={r.id}
                      row={r}
                      open={open === r.id}
                      fresh={fresh.has(r.id)}
                      budget={budget}
                      onToggle={toggle}
                      onClose={close}
                    />
                  ))}
                </section>
              ))}
              {page?.cursor ? (
                <button
                  type="button"
                  className="ui-btn ui-btn--secondary ui-btn--sm jlog-more"
                  disabled={loading}
                  onClick={() => load(page.cursor)}
                >
                  {loading ? "Reading…" : `Older entries (${range.session ? "the rest" : `${PAGE} more`})`}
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
        combat, missions, trade, materials, biology and the rest (all but the music changes and the ship locker
        refreshes), each with the time, an icon for the event, the event and what it says.
      </p>
      <p>
        The cards at the top count the whole period from your journals, not only the rows shown: systems jumped to
        (each once), landings, first footfalls, species analysed and their value (×5 on a first footfall), and organic
        data sold. This session lists every row; the longer periods come 300 rows at a time.
      </p>
      <p>
        Each row is one line. A long list ends in <strong>(+N others)</strong>; click the row for all of it and every
        field of its journal line. A burst of one event in the same second (a system&apos;s signals on arrival) is one
        row with a count, and a line the game wrote twice shows once.
      </p>
      <p>
        <strong>This session</strong> starts at your last login to the game. <strong>Dates…</strong> shows two dates;
        both days count in full. While the period reaches today the list is <strong>live</strong>: new lines come in at
        the top as the game writes them. The search looks in the event&apos;s name, the text and the journal line
        itself, so a system, body or station name always finds its lines (the cards stay the whole period).{" "}
        <strong>Copy</strong> puts the rows shown on the clipboard as text.
      </p>
    </>
  );
}
