/**
 * Statistics: what the journals add up to, cut by period, by day and by quarter of an hour.
 *
 * The server sends everything once (shared/statisticsWindows.ts); a period, a tab, a month and a day are arithmetic
 * here, so they open at once. Reloaded when the screen comes to the front and every minute while it is, so today grows
 * as it is played.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Download } from "lucide-react";
import { journalHistoryPresetLabel } from "@shared/journalHistoryPreset";
import {
  bucketEdges,
  bucketStatistics,
  MIN_RATE_HOURS,
  QUARTER_MS,
  sliceStatistics,
  STATS_WINDOWS,
  windowStartMs,
  type StatisticsDTO,
  type StatsWindowKey,
} from "@shared/statisticsWindows";
import { csvFileName, downloadCsv, toCsv } from "./csv";
import { withTransition } from "./motion";
import { PredictionQualitySection, StarPredictionScore } from "./PredictionQuality";
import { StatisticsCalendar } from "./statistics/Calendar";
import { Exobiology, Exploration } from "./statistics/Exploring";
import { Income } from "./statistics/Income";
import { dayStart, fmtHours, isActive, MEASURES } from "./statistics/measures";
import { Overview } from "./statistics/Overview";
import { RetryButton, Switch } from "./statistics/parts";
import { useTabInFront } from "./tabs/TabHost";
import { DatePicker, ymdOf } from "./ui/DatePicker";
import { EmptyState } from "./ui/EmptyState";
import { LoadingNote, RefreshBar } from "./ui/Loading";
import { ModalHead } from "./ui/ModalHead";
import { tabListKeyDown } from "./ui/Tabs";
import { useModal, useScreenRole } from "./ui/useModal";
import { oneOf, usePersistedState } from "./usePersistedState";
import { OptionsLink } from "./options/OptionsLink";

const TABS = [
  ["overview", "Overview"],
  ["calendar", "Calendar"],
  ["exobiology", "Exobiology"],
  ["exploration", "Exploration"],
  ["income", "Income"],
  ["predictions", "Predictions"],
] as const;
type Tab = (typeof TABS)[number][0];
/** The tabs the period belongs to. */
const BY_PERIOD: readonly Tab[] = ["overview", "exobiology", "exploration", "income"];

type Period = StatsWindowKey | "own";
const RELOAD_MS = 60_000;

const fromYmd = (v: string, addDays = 0): number => {
  const [y, m, d] = v.split("-").map(Number);
  return new Date(y!, m! - 1, d! + addDays).getTime();
};
const isYmd = (v: unknown): v is string => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v);

function Help() {
  return (
    <>
      <p>
        Everything here is read from your own journals, on this PC. A period ends now: <b>7 days</b> is today and the six
        days before it. “Was” on a card is the same length of time just before.
      </p>
      <p>
        <b>Per hour played</b> divides every figure by the hours you played in that time, whatever you did in them. What
        is too short or too little to divide by says so instead: a day needs an hour of play, 5 jumps or 10 bodies.
      </p>
      <p>
        <b>Overview</b>: each card also chooses what the charts under it show; click a column to open that day.{" "}
        <b>Calendar</b>: scanned bodies and finished exobiology of every day of a month; click a day for its 24 hours in
        quarters of an hour. <b>Exobiology</b>, <b>Exploration</b> and <b>Income</b> say what the period was made of.{" "}
        <b>Predictions</b> scores the app&apos;s own lists against what grew.
      </p>
      <p>
        Times are your PC&apos;s own. A body counts once per journal however often it was scanned, and belts are not
        counted. Time played runs from the first to the last line of each journal, so waiting in the menu counts too.
      </p>
    </>
  );
}

export function StatisticsModal({ onClose }: { onClose: () => void }) {
  const dialogRef = useModal<HTMLDivElement>(true, onClose);
  const screenRole = useScreenRole();
  const inFront = useTabInFront();
  const [data, setData] = useState<{ d: StatisticsDTO; at: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [tab, setTab] = usePersistedState<Tab>("statistics.tab", "overview", oneOf(...TABS.map((t) => t[0])));
  const [period, setPeriod] = usePersistedState<Period>("statistics.window", "30d", oneOf("own", ...STATS_WINDOWS.map((w) => w.key)));
  /** Every figure of the period as it is, or by the hour played. */
  const [count, setCount] = usePersistedState<"credits" | "perHour">("statistics.measure", "credits", oneOf("credits", "perHour"));
  const today = ymdOf(new Date());
  const [own, setOwn] = usePersistedState(
    "statistics.own",
    () => ({ from: ymdOf(new Date(dayStart(Date.now(), -6))), to: today }),
    (v): v is { from: string; to: string } => !!v && isYmd((v as { from?: unknown }).from) && isYmd((v as { to?: unknown }).to),
  );
  const [month, setMonth] = useState(() => Date.now());
  const [day, setDay] = useState<number | null>(null);

  const loading = useRef(false);
  const load = useCallback(async () => {
    if (loading.current) return;
    loading.current = true;
    setBusy(true);
    try {
      const res = await fetch("/api/statistics", { cache: "no-store" });
      if (!res.ok) throw new Error(`the app answered ${res.status}`);
      setData({ d: (await res.json()) as StatisticsDTO, at: Date.now() });
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      loading.current = false;
      setBusy(false);
    }
  }, []);
  useEffect(() => {
    if (!inFront) return;
    void load();
    const t = window.setInterval(() => {
      if (!document.hidden) void load();
    }, RELOAD_MS);
    return () => window.clearInterval(t);
  }, [inFront, load]);

  /* While the first scan runs, how many journals are read. */
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const firstLoad = busy && !data;
  useEffect(() => {
    if (!firstLoad) return setProgress(null);
    const t = window.setInterval(() => {
      void fetch("/api/statistics/progress", { cache: "no-store" })
        .then((r) => r.json() as Promise<{ progress: { done: number; total: number } | null }>)
        .then((j) => setProgress(j.progress))
        .catch(() => {});
    }, 300);
    return () => window.clearInterval(t);
  }, [firstLoad]);

  const view = useMemo(() => {
    if (!data) return null;
    const { d, at } = data;
    const first = Math.min(d.quarters[0] ? d.quarters[0][0]! * QUARTER_MS : at, d.sessions[0]?.[0] ?? at);
    const start = period === "own" ? fromYmd(own.from) : windowStartMs(period, at);
    const end = period === "own" ? Math.min(at, fromYmd(own.to, 1)) : at;
    // Own dates that end before the first journal show their own time: nothing played.
    const from = start != null && end <= first ? start : Math.max(first, start ?? first);
    const to = period === "own" ? Math.max(from + QUARTER_MS, end) : at;
    // The same length of time just before, when the journals reach back that far.
    const was = start != null && start > first ? sliceStatistics(d, start - (to - start), start) : null;
    return { d, from, to, first, now: sliceStatistics(d, from, to), before: was && was.playedHours > 0 ? was : null };
  }, [data, period, own]);

  const openMonth = (ms: number) => {
    setMonth(ms);
    setDay(null);
    setTab("calendar");
  };
  const openDay = (ms: number) => {
    openMonth(ms);
    setDay(ms);
  };
  const save = () => {
    if (!view) return;
    const rows = bucketStatistics(view.d, bucketEdges(view.first, data!.at, "day")).filter(isActive);
    downloadCsv(
      csvFileName("statistics by day"),
      toCsv(rows, [
        { label: "Day", value: (b) => ymdOf(new Date(b.from)) },
        ...MEASURES.map((m) => ({ label: m.key === "hours" ? "Hours played" : m.key === "ly" ? "Distance (ly)" : m.label, value: (b: (typeof rows)[number]) => Math.round(b[m.key] * 100) / 100 })),
      ]),
    );
  };

  const canPerHour = !view || view.now.playedHours >= MIN_RATE_HOURS;
  const perHour = count === "perHour" && canPerHour;
  const hours = perHour && view ? view.now.playedHours : null;

  const periodName = period === "own" ? "as many days just before" : period === "24h" ? "the 24 hours before" : `the ${STATS_WINDOWS.find((w) => w.key === period)?.label} before`;

  return (
    <div className="modal-backdrop" role="presentation" onClick={() => withTransition(onClose)}>
      <div
        ref={dialogRef}
        className="modal-panel modal-panel--session modal-panel--stats"
        {...screenRole}
        aria-labelledby="stats-title"
        onClick={(ev) => ev.stopPropagation()}
      >
        <ModalHead title="Statistics" titleId="stats-title" onClose={onClose} helpTitle="What Statistics counts" help={<Help />} />
        <div className="modal-body modal-body--session">
          <div className="jlog-toolbar">
            <div className="jlog-bar" role="tablist" aria-label="Statistics" onKeyDown={(ev) => tabListKeyDown(ev, { follow: true })}>
              {TABS.map(([k, name]) => (
                <button
                  key={k}
                  type="button"
                  role="tab"
                  aria-selected={tab === k}
                  tabIndex={tab === k ? 0 : -1}
                  className={`disc-tab${tab === k ? " disc-tab--on" : ""}`}
                  onClick={() => {
                    setTab(k);
                    if (k === "calendar") setDay(null);
                  }}
                >
                  {name}
                </button>
              ))}
            </div>
            <button type="button" className="disc-tab" disabled={!view} onClick={save} title="Every day you played with all its figures, for a spreadsheet">
              <Download size={13} aria-hidden="true" /> CSV by day
            </button>
          </div>
          {BY_PERIOD.includes(tab) ? (
            <div className="stats-period" role="radiogroup" aria-label="Period">
              {[...STATS_WINDOWS, { key: "own", label: "Own dates" } as const].map((w) => (
                <button
                  key={w.key}
                  type="button"
                  role="radio"
                  aria-checked={period === w.key}
                  className={`fdb-chip${period === w.key ? " fdb-chip--on" : ""}`}
                  onClick={() => setPeriod(w.key)}
                >
                  {w.label}
                </button>
              ))}
              {period === "own" ? (
                <span className="jlog-dates">
                  <DatePicker label="From" value={own.from} max={own.to} onChange={(from) => setOwn((o) => ({ ...o, from }))} />
                  <span className="dim">to</span>
                  <DatePicker label="To" value={own.to} min={own.from} max={today} onChange={(to) => setOwn((o) => ({ ...o, to }))} />
                </span>
              ) : null}
              <span className="stats-period__end">
                {view ? <span className="dim stats-period__played">{view.now.playedHours > 0 ? `${fmtHours(view.now.playedHours)} played` : "not played"}</span> : null}
                <Switch
                  label="Count"
                  value={perHour ? "perHour" : "credits"}
                  options={[
                    ["credits", "Totals"],
                    ["perHour", "Per hour played"],
                  ]}
                  off={canPerHour ? undefined : "Less than three minutes played: too short for figures by the hour."}
                  onChange={setCount}
                />
              </span>
            </div>
          ) : null}

          <RefreshBar active={busy && !!data && !!error} />
          {error ? (
            <EmptyState tone="error" action={<RetryButton onClick={() => void load()} />}>
              {data ? "These figures could not be refreshed" : "Your statistics could not be read"}: {error}.
            </EmptyState>
          ) : null}
          {firstLoad ? (
            <LoadingNote
              label={progress ? `Reading your journals… ${progress.done} of ${progress.total}` : "Reading your journals…"}
              detail={progress ? null : "The first time takes a few seconds."}
            />
          ) : null}
          {view ? (
            <div className="stats-body" role="tabpanel" aria-label={TABS.find((t) => t[0] === tab)![1]}>
              {view.d.history !== "all" && tab !== "predictions" ? (
                <p className="stats-limit">
                  Only part of your journals: the history in <OptionsLink to="journals" /> is set to “
                  {journalHistoryPresetLabel(view.d.history)}”, so “All” begins there too.
                </p>
              ) : null}
              {tab === "overview" ? (
                <Overview d={view.d} nowMs={data!.at} perHour={perHour} from={view.from} to={view.to} now={view.now} before={view.before} beforeLabel={periodName} onDay={openDay} onMonth={openMonth} />
              ) : tab === "calendar" ? (
                <StatisticsCalendar d={view.d} nowMs={data!.at} month={month} day={day} onMonth={setMonth} onDay={setDay} />
              ) : tab === "exobiology" ? (
                <Exobiology d={view.d} s={view.now} hours={hours} />
              ) : tab === "exploration" ? (
                <Exploration d={view.d} s={view.now} hours={hours} />
              ) : tab === "income" ? (
                <Income d={view.d} s={view.now} perHour={perHour} from={view.from} to={view.to} />
              ) : (
                <>
                  <PredictionQualitySection />
                  <StarPredictionScore />
                </>
              )}
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}
