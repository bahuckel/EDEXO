/** The period at a glance: a card per measure (each also chooses what the charts show), columns over time, records, sittings. */
import { useMemo } from "react";
import { ArrowDown, ArrowUp } from "lucide-react";
import { fmtPct } from "@shared/format";
import {
  bucketEdges,
  bucketStatistics,
  QUARTER_MS,
  type BucketUnit,
  type StatisticsDTO,
  type StatsBucket,
  type StatsSlice,
} from "@shared/statisticsWindows";
import { usePersistedState } from "../usePersistedState";
import { ActivityColumns } from "./ActivityColumns";
import { HeatGrid, type HeatCell } from "./HeatGrid";
import { clockOf, dateOf, dayStart, fmtHours, isActive, isMeasure, measureInfo, MEASURES, stepLimits, whole, type Measure } from "./measures";

const DAY = 86_400_000;
const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
/** A return to the main menu starts a new journal; a shorter break than this is the same sitting. */
const SITTING_GAP_MS = 30 * 60_000;

const valueOf = (s: StatsSlice, m: Measure): number =>
  m === "credits" ? s.income.reduce((t, c) => t + c.credits, 0) : m === "hours" ? s.playedHours : s.counts[m];

/** "↑ 39% · was 33": against the same length of time just before. */
function Change({ now, before, fmt }: { now: number; before: number; fmt: (v: number) => string }) {
  if (before <= 0 && now <= 0) return null;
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

export function Overview({
  d,
  from,
  to,
  now,
  before,
  beforeLabel,
  onDay,
  onMonth,
}: {
  d: StatisticsDTO;
  /** First moment shown; the first journal for "All". */
  from: number;
  to: number;
  now: StatsSlice;
  before: StatsSlice | null;
  beforeLabel: string;
  onDay: (ms: number) => void;
  onMonth: (ms: number) => void;
}) {
  const [measure, setMeasure] = usePersistedState<Measure>("statistics.shown", "bodies", isMeasure);
  const m = measureInfo(measure);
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
      <div className="stats-cards" role="radiogroup" aria-label="What the charts show">
        {MEASURES.map((x) => {
          const v = valueOf(now, x.key);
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
              <strong>{x.fmt(v)}</strong>
              {before ? <Change now={v} before={valueOf(before, x.key)} fmt={x.fmt} /> : null}
            </button>
          );
        })}
      </div>
      {before ? <p className="dim stats-note">“Was” is {beforeLabel}. A card also chooses what the charts below show.</p> : null}
      <h3 className="stats-h3">
        {m.label} by {unit}
      </h3>
      <ActivityColumns buckets={buckets} unit={unit} measure={m} onOpen={(b) => (unit === "hour" || unit === "day" ? onDay(dayStart(b.from)) : onMonth(b.from))} />
      {span > 2.1 ? (
        <p className="dim stats-note">
          Played on {whole(played)} of {whole(days.length)} days
          {played ? `, ${m.fmt(valueOf(now, measure) / played)} ${measure === "hours" || measure === "credits" || measure === "ly" ? "" : m.label.toLowerCase()} on an average one` : ""}.
        </p>
      ) : null}
      <div className="stats-two">
        <BestDays days={days} measure={measure} onDay={onDay} />
        <Sittings d={d} from={from} to={to} onDay={onDay} />
      </div>
      {span > 6 ? <WeekGrid d={d} from={from} to={to} measure={measure} /> : null}
    </>
  );
}

function BestDays({ days, measure, onDay }: { days: readonly StatsBucket[]; measure: Measure; onDay: (ms: number) => void }) {
  const m = measureInfo(measure);
  const best = days.filter((b) => b[measure] > 0).sort((a, b) => b[measure] - a[measure]).slice(0, 8);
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
                  <i style={{ width: `${(b[measure] / best[0]![measure]) * 100}%` }} />
                </span>
                <span className="stats-bars__v">{m.fmt(b[measure])}</span>
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="dim stats-note">None in this period.</p>
      )}
    </section>
  );
}

function Sittings({ d, from, to, onDay }: { d: StatisticsDTO; from: number; to: number; onDay: (ms: number) => void }) {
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
                  <td className="stats-rec__n">{whole(x.bodies)}</td>
                  <td className="stats-rec__n">{whole(x.exobio)}</td>
                  <td className="stats-rec__n">{whole(x.jumps)}</td>
                  <td className="stats-rec__n">{measureInfo("credits").fmt(x.credits)}</td>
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

/** The period folded into one week: which days and hours the measure falls on. */
function WeekGrid({ d, from, to, measure }: { d: StatisticsDTO; from: number; to: number; measure: Measure }) {
  const m = measureInfo(measure);
  const { cells, limits } = useMemo(() => {
    const sum = WEEKDAYS.map(() => new Array<number>(24).fill(0));
    for (const b of bucketStatistics(d, bucketEdges(from, to, "hour"))) {
      if (!isActive(b)) continue;
      const t = new Date(b.from);
      sum[(t.getDay() + 6) % 7]![t.getHours()]! += b[measure];
    }
    return {
      limits: stepLimits(sum.flat()),
      cells: sum.map((row, r) =>
        row.map((v, h): HeatCell => ({ v, text: "", title: `${WEEKDAYS[r]} ${String(h).padStart(2, "0")}:00–${String(h + 1).padStart(2, "0")}:00: ${m.fmt(v)}` })),
      ),
    };
  }, [d, from, to, measure, m]);
  return (
    <>
      <h3 className="stats-h3">Your week: {m.label.toLowerCase()} by weekday and hour</h3>
      <HeatGrid label={`${m.label} by weekday and hour`} hue="bodies" limits={limits} rows={WEEKDAYS} cells={cells} />
    </>
  );
}
