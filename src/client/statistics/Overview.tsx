/** The period at a glance: a card per measure (each also chooses what the charts show), columns over time, records, sittings. */
import { useMemo } from "react";
import { ArrowDown, ArrowUp } from "lucide-react";
import { fmtPct } from "@shared/format";
import {
  bucketEdges,
  bucketStatistics,
  COUNT_KEYS,
  playStreaks,
  QUARTER_MS,
  type BucketUnit,
  type PlayStreak,
  type StatisticsDTO,
  type StatsBucket,
  type StatsSlice,
} from "@shared/statisticsWindows";
import { usePersistedState } from "../usePersistedState";
import { ActivityColumns } from "./ActivityColumns";
import { HeatGrid, type HeatCell } from "./HeatGrid";
import {
  bucketValue,
  clockOf,
  dateOf,
  dayStart,
  enoughNote,
  figure,
  fmtHours,
  fmtRate,
  isActive,
  isShown,
  measureInfo,
  periodValue,
  shownMeasures,
  stepLimits,
  tooLittle,
  whole,
  type Shown,
} from "./measures";

const DAY = 86_400_000;
const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
/** A return to the main menu starts a new journal; a shorter break than this is the same sitting. */
const SITTING_GAP_MS = 30 * 60_000;

/** "↑ 39% · was 33": against the same length of time just before. */
function Change({ now, before, fmt }: { now: number | null; before: number | null; fmt: (v: number) => string }) {
  if (now == null || before == null || (before <= 0 && now <= 0)) return null;
  const pct = before > 0 ? ((now - before) / before) * 100 : 0;
  const Arrow = pct > 0 ? ArrowUp : ArrowDown;
  return (
    <span className="stats-card__was">
      {Math.abs(pct) >= 1 ? (
        <>
          <Arrow size={11} strokeWidth={2.4} aria-label={pct > 0 ? "up" : "down"} /> {pct > 999 ? `×${Math.round(now / before)}` : fmtPct(Math.abs(pct))} ·{" "}
        </>
      ) : null}
      was {fmt(before)}
    </span>
  );
}

/** "3–25 Mar 2026", "28 Dec 2025 – 4 Jan 2026". */
function spanOf({ days, from, to }: PlayStreak): string {
  const [a, b] = [new Date(from), new Date(to)];
  const year = a.getFullYear() !== b.getFullYear();
  const start = dateOf(from, { day: "numeric", ...(year || a.getMonth() !== b.getMonth() ? { month: "short" } : {}), ...(year ? { year: "numeric" } : {}) });
  const end = dateOf(to, { day: "numeric", month: "short", year: "numeric" });
  return days === 1 ? end : start.includes(" ") ? `${start} – ${end}` : `${start}–${end}`;
}

/** Days played in a row, of all time: the run that goes on and the longest. */
function Streak({ d, nowMs }: { d: StatisticsDTO; nowMs: number }) {
  const { now, longest } = useMemo(() => playStreaks(d.sessions, nowMs), [d, nowMs]);
  if (!longest) return null;
  const n = (days: number) => `${whole(days)} ${days === 1 ? "day" : "days"}`;
  const today = now != null && now.to >= dayStart(nowMs);
  return (
    <p className="stats-card stats-card--line">
      <span className="stats-card__k">Days in a row</span>
      <strong>{n(now?.days ?? 0)}</strong>
      <span className="stats-card__was">
        {now && !today ? "not played yet today · " : ""}
        {now && now.from === longest.from ? "your longest so far" : `your longest: ${n(longest.days)}, ${spanOf(longest)}`}
      </span>
    </p>
  );
}

export function Overview({
  d,
  nowMs,
  perHour,
  from,
  to,
  now,
  before,
  beforeLabel,
  onDay,
  onMonth,
}: {
  d: StatisticsDTO;
  nowMs: number;
  /** Counts by the hour played. */
  perHour: boolean;
  /** First moment shown; the first journal for "All". */
  from: number;
  to: number;
  now: StatsSlice;
  before: StatsSlice | null;
  beforeLabel: string;
  onDay: (ms: number) => void;
  onMonth: (ms: number) => void;
}) {
  const [measure, setMeasure] = usePersistedState<Shown["key"]>("statistics.shown", "bodies", isShown);
  const cards = useMemo(() => shownMeasures(perHour), [perHour]);
  const m = cards.find((x) => x.key === measure)!;
  const span = (to - from) / DAY;
  const unit: BucketUnit = span <= 2.1 ? "hour" : span <= 95 ? "day" : span <= 400 ? "week" : "month";
  const buckets = useMemo(() => {
    const edges = bucketEdges(from, to, unit);
    // The first and the last column hold only their part of the time shown.
    edges[0] = Math.max(edges[0]!, Math.floor(from / QUARTER_MS) * QUARTER_MS);
    edges[edges.length - 1] = Math.min(edges.at(-1)!, Math.ceil(to / QUARTER_MS) * QUARTER_MS);
    return bucketStatistics(d, edges);
  }, [d, from, to, unit]);
  const days = useMemo(() => bucketStatistics(d, bucketEdges(from, to, "day")), [d, from, to]);
  const played = days.filter((b) => b.hours > 0).length;

  return (
    <>
      <div className="stats-cards">
        <div className="stats-cards__choice" role="radiogroup" aria-label="What the charts show">
          {cards.map((x) => {
            const v = periodValue(now, x);
            return (
              <button
                key={x.key}
                type="button"
                role="radio"
                aria-checked={x.key === measure}
                className={`stats-card${x.key === measure ? " stats-card--on" : ""}`}
                title={x.help}
                onClick={() => setMeasure(x.key)}
              >
                <span className="stats-card__k">{x.label}</span>
                <strong>{v == null ? "—" : x.fmt(v)}</strong>
                {before ? <Change now={v} before={periodValue(before, x)} fmt={x.fmt} /> : null}
              </button>
            );
          })}
        </div>
        <Streak d={d} nowMs={nowMs} />
      </div>
      {before ? <p className="dim stats-note">“Was” is {beforeLabel}. A card also chooses what the charts below show.</p> : null}
      <h3 className="stats-h3">
        {m.title} by {unit}
      </h3>
      <ActivityColumns buckets={buckets} unit={unit} measure={m} onOpen={(b) => (unit === "hour" || unit === "day" ? onDay(dayStart(b.from)) : onMonth(b.from))} />
      {span > 2.1 ? (
        <p className="dim stats-note">
          Played on {whole(played)} of {whole(days.length)} days
          {played && !m.per ? `, ${m.fmt(periodValue(now, m)! / played)} ${measure === "hours" || measure === "credits" || measure === "ly" ? "" : m.label.toLowerCase()} on an average one` : ""}.
        </p>
      ) : null}
      <div className="stats-two">
        <BestDays days={days} m={m} onDay={onDay} />
        <Sittings d={d} from={from} to={to} perHour={perHour} onDay={onDay} />
      </div>
      {span > 2.1 ? <HourGrid d={d} from={from} to={to} days={days} m={m} onDay={onDay} /> : null}
    </>
  );
}

function BestDays({ days, m, onDay }: { days: readonly StatsBucket[]; m: Shown; onDay: (ms: number) => void }) {
  const best = days
    .map((b) => ({ from: b.from, v: bucketValue(b, m, "day") ?? 0 }))
    .filter((b) => b.v > 0)
    .sort((a, b) => b.v - a.v)
    .slice(0, 8);
  const note = enoughNote(m);
  return (
    <section>
      <h3 className="stats-h3">Best days</h3>
      {best.length ? (
        <ul className="stats-bars">
          {best.map((b) => (
            <li key={b.from}>
              <button type="button" className="stats-bars__row" onClick={() => onDay(b.from)} title="Open this day">
                <span className="stats-bars__k">{dateOf(b.from, { weekday: "short", day: "numeric", month: "short", year: "numeric" })}</span>
                <span className="stats-bars__track">
                  <i style={{ width: `${(b.v / best[0]!.v) * 100}%` }} />
                </span>
                <span className="stats-bars__v">{m.fmt(b.v)}</span>
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="dim stats-note">None in this period.</p>
      )}
      {note ? <p className="dim stats-note">{note}</p> : null}
    </section>
  );
}

function Sittings({ d, from, to, perHour, onDay }: { d: StatisticsDTO; from: number; to: number; perHour: boolean; onDay: (ms: number) => void }) {
  const rows = useMemo(() => {
    const joined: [number, number][] = [];
    for (const [a, b] of d.sessions) {
      const last = joined.at(-1);
      if (last && a - last[1] <= SITTING_GAP_MS) last[1] = Math.max(last[1], b);
      else joined.push([a, b]);
    }
    return joined
      .filter(([a, b]) => b > from && a < to)
      .slice(-8)
      .reverse()
      .map(([a, b]) => ({ a, b, x: bucketStatistics(d, [Math.floor(a / QUARTER_MS) * QUARTER_MS, Math.ceil(b / QUARTER_MS) * QUARTER_MS])[0]! }));
  }, [d, from, to]);
  // By the hour, a sitting shorter than a quarter of one says nothing.
  const cell = (x: StatsBucket, v: number, fmt?: (v: number) => string) => (perHour && x.hours < 0.25 ? "—" : figure(v, perHour ? x.hours : null, fmt));
  return (
    <section>
      <h3 className="stats-h3">Last times you played</h3>
      {rows.length ? (
        <div className="stats-rec__scroll">
          <table className="stats-rec">
            <thead>
              <tr>
                <th>Started</th>
                <th className="stats-rec__n">Played</th>
                <th className="stats-rec__n">Bodies</th>
                <th className="stats-rec__n">Exobiology</th>
                <th className="stats-rec__n">Jumps</th>
                <th className="stats-rec__n" title="Bodies scanned for each jump">
                  Per jump
                </th>
                <th className="stats-rec__n">Credits</th>
              </tr>
            </thead>
            <tbody>
              {rows.map(({ a, x }) => (
                <tr key={a}>
                  <td>
                    <button type="button" className="stats-link" onClick={() => onDay(dayStart(a))} title="Open this day">
                      {dateOf(a, { day: "numeric", month: "short", year: "numeric" })}, {clockOf(a)}
                    </button>
                  </td>
                  <td className="stats-rec__n">{fmtHours(x.hours)}</td>
                  <td className="stats-rec__n">{cell(x, x.bodies)}</td>
                  <td className="stats-rec__n">{cell(x, x.exobio)}</td>
                  <td className="stats-rec__n">{cell(x, x.jumps)}</td>
                  <td className="stats-rec__n">{x.jumps ? fmtRate(x.bodies / x.jumps) : "—"}</td>
                  <td className="stats-rec__n">{cell(x, x.credits, measureInfo("credits").fmt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="dim stats-note">Not played in this period.</p>
      )}
    </section>
  );
}

const hourName = (h: number): string => `${String(h).padStart(2, "0")}:00–${String(h + 1).padStart(2, "0")}:00`;
/** Up to a week the rows are its days. */
const DAY_ROWS = 7;

/** The hours of each day, the last one at the bottom; a longer period folded into one week, Monday first. */
function HourGrid({ d, from, to, days, m, onDay }: { d: StatisticsDTO; from: number; to: number; days: readonly StatsBucket[]; m: Shown; onDay: (ms: number) => void }) {
  const byDay = days.length <= DAY_ROWS;
  const { cells, rows, limits } = useMemo(() => {
    const hours = bucketStatistics(d, bucketEdges(from, to, "hour"));
    const rows = byDay ? days.map((b) => dateOf(b.from, { weekday: "short", day: "numeric", month: "short" }).replace(",", "")) : WEEKDAYS;
    const sum = rows.map(() => new Array<StatsBucket | null>(24).fill(null));
    for (const b of hours) {
      const t = new Date(b.from);
      const row = sum[byDay ? days.findIndex((x) => b.from < x.to) : (t.getDay() + 6) % 7];
      if (!row) continue;
      const was = row[t.getHours()];
      row[t.getHours()] = was ? add(was, b) : b;
    }
    const value = (b: StatsBucket | null) => (b ? bucketValue(b, m, "hour") : null);
    const limits = stepLimits(sum.flat().map((b) => value(b) ?? 0), !m.per);
    return {
      limits,
      rows,
      cells: sum.map((row, r) =>
        row.map((b, h): HeatCell => {
          const v = value(b);
          return {
            v: v ?? 0,
            text: "",
            title: `${rows[r]} ${hourName(h)}: ${b && isActive(b) ? (v != null ? m.fmt(v) : tooLittle(b, m)) : b || !byDay || r === 0 ? "not played" : "not yet"}`,
            away: !b || !isActive(b),
          };
        }),
      ),
    };
  }, [d, from, to, days, m, byDay]);
  return (
    <>
      <h3 className="stats-h3">
        {byDay ? `Day by day: ${m.title.toLowerCase()} by hour` : `Your week: ${m.title.toLowerCase()} by weekday and hour`}
      </h3>
      <HeatGrid label={`${m.title} by ${byDay ? "day" : "weekday"} and hour`} hue="bodies" limits={limits} rows={rows} cells={cells} onRow={byDay ? (r) => onDay(dayStart(days[r]!.from)) : undefined} />
      <p className="dim stats-note">Hatched squares: not playing.</p>
    </>
  );
}

function add(a: StatsBucket, b: StatsBucket): StatsBucket {
  const sum = { ...a };
  for (const k of [...COUNT_KEYS, "credits", "hours"] as const) sum[k] += b[k];
  return sum;
}
