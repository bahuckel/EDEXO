/**
 * The month calendar: every day with its scanned bodies and finished exobiology, and a day opened into its 24 hours in
 * quarters of an hour. All in the PC's own time.
 */
import { useMemo, useState } from "react";
import { ArrowLeft, ChevronLeft, ChevronRight, Orbit, Sprout } from "lucide-react";
import { bucketEdges, bucketStatistics, QUARTER_MS, sliceStatistics, type StatisticsDTO, type StatsBucket } from "@shared/statisticsWindows";
import { HeatGrid, StepLegend, type HeatCell } from "./HeatGrid";
import { clockOf, dateOf, dayStart, fmtHours, isActive, longDay, measureInfo, stepLimits, stepOf, whole, type Measure } from "./measures";

const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const monthStart = (ms: number, n = 0): number => {
  const d = new Date(ms);
  return new Date(d.getFullYear(), d.getMonth() + n, 1).getTime();
};

const plural = (v: number, one: string, many: string) => `${whole(v)} ${v === 1 ? one : many}`;
const inWords = (b: StatsBucket): string =>
  `${plural(b.bodies, "body", "bodies")} scanned, ${plural(b.exobio, "exobiology sample", "exobiology samples")} finished`;

function addUp(rows: readonly StatsBucket[], key: Measure): number {
  return rows.reduce((s, b) => s + b[key], 0);
}

/** The totals under a month or a day; what is zero is left out. */
function Totals({ rows }: { rows: readonly StatsBucket[] }) {
  const keys: Measure[] = ["hours", "bodies", "firsts", "mapped", "exobio", "footfalls", "landings", "jumps", "ly", "credits"];
  return (
    <ul className="stats-totals">
      {keys.map((k) => {
        const v = addUp(rows, k);
        const m = measureInfo(k);
        return v === 0 ? null : (
          <li key={k}>
            <strong>{m.fmt(v)}</strong> {k === "ly" ? "jumped" : k === "hours" ? "played" : m.label.toLowerCase()}
          </li>
        );
      })}
    </ul>
  );
}

export function StatisticsCalendar({
  d,
  nowMs,
  month,
  day,
  onMonth,
  onDay,
}: {
  d: StatisticsDTO;
  nowMs: number;
  /** Any moment of the month shown. */
  month: number;
  /** The opened day, or null for the month. */
  day: number | null;
  onMonth: (ms: number) => void;
  onDay: (ms: number | null) => void;
}) {
  const first = Math.min(d.quarters[0] ? d.quarters[0][0]! * QUARTER_MS : nowMs, d.sessions[0]?.[0] ?? nowMs);
  const days = useMemo(() => bucketStatistics(d, bucketEdges(first, nowMs, "day")), [d, first, nowMs]);
  const limits = useMemo(
    () => ({ bodies: stepLimits(days.map((b) => b.bodies)), exobio: stepLimits(days.map((b) => b.exobio)) }),
    [days],
  );
  const firstDay = days[0]?.from ?? dayStart(nowMs);
  const today = dayStart(nowMs);

  if (day != null)
    return <Day d={d} day={day} nowMs={nowMs} canBack={day > firstDay} canForward={day < today} onDay={onDay} onMonth={onMonth} />;

  const from = monthStart(month);
  const to = monthStart(month, 1);
  const byDay = new Map(days.map((b) => [b.from, b]));
  const shown = days.filter((b) => b.from >= from && b.from < to);
  const lead = (new Date(from).getDay() + 6) % 7;
  const count = new Date(new Date(to).getTime() - 1).getDate();
  const title = dateOf(from, { month: "long", year: "numeric" });

  return (
    <section className="stats-cal" aria-label={title}>
      <header className="stats-cal__head">
        <button type="button" className="disc-tab stats-cal__nav" aria-label="Previous month" disabled={from <= monthStart(firstDay)} onClick={() => onMonth(monthStart(month, -1))}>
          <ChevronLeft size={16} aria-hidden="true" />
        </button>
        <h3 aria-live="polite">{title}</h3>
        <button type="button" className="disc-tab stats-cal__nav" aria-label="Next month" disabled={to > nowMs} onClick={() => onMonth(to)}>
          <ChevronRight size={16} aria-hidden="true" />
        </button>
        {to <= nowMs ? (
          <button type="button" className="disc-tab" onClick={() => onMonth(nowMs)}>
            This month
          </button>
        ) : null}
        <span className="stats-cal__legends">
          <StepLegend hue="bodies" limits={limits.bodies} name="Bodies scanned" />
          <StepLegend hue="exobio" limits={limits.exobio} name="Exobiology finished" />
        </span>
      </header>
      <div className="stats-cal__grid">
        {WEEKDAYS.map((w) => (
          <span key={w} className="stats-cal__wd">
            {w}
          </span>
        ))}
        {Array.from({ length: count }, (_, i) => {
          const t = dayStart(from, i);
          const b = byDay.get(t);
          const on = b != null && isActive(b);
          const place = i === 0 ? { gridColumnStart: lead + 1 } : undefined;
          const cls = `stats-day${t === today ? " stats-day--today" : ""}`;
          if (!on || !b)
            return (
              <div key={t} className={`${cls} stats-day--off`} style={place} aria-label={`${longDay(t)}: ${t > nowMs ? "not yet" : "not played"}`}>
                <span className="stats-day__n">{i + 1}</span>
              </div>
            );
          return (
            <button
              key={t}
              type="button"
              className={cls}
              style={place}
              aria-label={`${longDay(t)}: ${inWords(b)}, ${fmtHours(b.hours)} played. Open the day.`}
              title={`${inWords(b)}, ${plural(b.jumps, "jump", "jumps")}. Click for the day in quarters of an hour.`}
              onClick={() => onDay(t)}
            >
              <span className="stats-day__n">{i + 1}</span>
              <span className="stats-day__h">{b.hours > 0 ? fmtHours(b.hours) : ""}</span>
              <span className={`stats-day__band stats-hue--bodies stats-step stats-step--${stepOf(b.bodies, limits.bodies)}`}>
                <Orbit size={13} aria-hidden="true" /> {whole(b.bodies)}
              </span>
              <span className={`stats-day__band stats-hue--exobio stats-step stats-step--${stepOf(b.exobio, limits.exobio)}`}>
                <Sprout size={13} aria-hidden="true" /> {whole(b.exobio)}
              </span>
            </button>
          );
        })}
      </div>
      {shown.some(isActive) ? (
        <>
          <Totals rows={shown} />
          <p className="dim stats-note">
            Played on {plural(shown.filter((b) => b.hours > 0).length, "day", "days")}. Click a day to see it hour by hour.
          </p>
        </>
      ) : (
        <p className="dim stats-note">Nothing in your journals for this month.</p>
      )}
      <YearStrip days={days} month={from} nowMs={nowMs} firstMs={firstDay} onMonth={onMonth} />
    </section>
  );
}

/** The year's twelve months with their bodies, to jump between them. */
function YearStrip({ days, month, nowMs, firstMs, onMonth }: { days: readonly StatsBucket[]; month: number; nowMs: number; firstMs: number; onMonth: (ms: number) => void }) {
  const sums = useMemo(() => {
    const m = new Map<number, { bodies: number; exobio: number }>();
    for (const b of days) {
      const k = monthStart(b.from);
      const s = m.get(k) ?? { bodies: 0, exobio: 0 };
      s.bodies += b.bodies;
      s.exobio += b.exobio;
      m.set(k, s);
    }
    return { of: m, limits: stepLimits([...m.values()].map((s) => s.bodies)) };
  }, [days]);
  const year = new Date(month).getFullYear();
  const [y, setY] = useState(year);
  // The strip follows the month shown until its own arrows are used.
  const [seen, setSeen] = useState(year);
  if (seen !== year) {
    setSeen(year);
    setY(year);
  }
  return (
    <div className="stats-year">
      <button type="button" className="disc-tab stats-cal__nav" aria-label="Previous year" disabled={y <= new Date(firstMs).getFullYear()} onClick={() => setY(y - 1)}>
        <ChevronLeft size={14} aria-hidden="true" />
      </button>
      <strong>{y}</strong>
      <button type="button" className="disc-tab stats-cal__nav" aria-label="Next year" disabled={y >= new Date(nowMs).getFullYear()} onClick={() => setY(y + 1)}>
        <ChevronRight size={14} aria-hidden="true" />
      </button>
      <div className="stats-year__months stats-hue--bodies">
        {Array.from({ length: 12 }, (_, i) => {
          const t = new Date(y, i, 1).getTime();
          const s = sums.of.get(t);
          return (
            <button
              key={t}
              type="button"
              disabled={!s}
              aria-current={t === month ? "true" : undefined}
              className={`stats-step stats-step--${stepOf(s?.bodies ?? 0, sums.limits)}${t === month ? " stats-year__on" : ""}`}
              title={s ? `${dateOf(t, { month: "long", year: "numeric" })}: ${whole(s.bodies)} bodies, ${whole(s.exobio)} exobiology finished` : undefined}
              onClick={() => onMonth(t)}
            >
              {dateOf(t, { month: "short" })}
            </button>
          );
        })}
      </div>
    </div>
  );
}

function Day({
  d,
  day,
  nowMs,
  canBack,
  canForward,
  onDay,
  onMonth,
}: {
  d: StatisticsDTO;
  day: number;
  nowMs: number;
  canBack: boolean;
  canForward: boolean;
  onDay: (ms: number | null) => void;
  onMonth: (ms: number) => void;
}) {
  const end = dayStart(day, 1);
  // 96 quarters, 92 or 100 on the days the clocks change; each goes to its own hour and row.
  const quarters = useMemo(() => {
    const edges: number[] = [];
    for (let t = day; t <= end; t += QUARTER_MS) edges.push(t);
    return bucketStatistics(d, edges);
  }, [d, day, end]);
  const limits = useMemo(() => ({ bodies: stepLimits(d.quarters.map((q) => q[1]!)), exobio: stepLimits(d.quarters.map((q) => q[4]!)) }), [d]);
  const s = useMemo(() => sliceStatistics(d, day, end), [d, day, end]);

  const grid = (key: "bodies" | "exobio") => {
    const cells: HeatCell[][] = [0, 1, 2, 3].map(() => Array.from({ length: 24 }, () => ({ v: 0, text: "", title: "", away: true })));
    const hours = new Array<number>(24).fill(0);
    for (const q of quarters) {
      const t = new Date(q.from);
      const c = cells[Math.floor(t.getMinutes() / 15)]![t.getHours()]!;
      c.v += q[key];
      c.text = c.v > 0 ? whole(c.v) : "";
      c.away = c.away && q.hours === 0 && !isActive(q);
      c.title = `${clockOf(q.from)}–${clockOf(q.to)}: ${q.from > nowMs ? "not yet" : c.away ? "not played" : key === "bodies" ? `${plural(c.v, "body", "bodies")} scanned` : `${whole(c.v)} finished`}`;
      hours[t.getHours()]! += q[key];
    }
    return { cells, totals: hours.map((v) => (v > 0 ? whole(v) : "")) };
  };
  const bodies = grid("bodies");
  const exobio = grid("exobio");
  const go = (n: number) => {
    const t = dayStart(day, n);
    onMonth(t);
    onDay(t);
  };
  const rows = [":00", ":15", ":30", ":45"];

  return (
    <section className="stats-cal" aria-label={longDay(day)}>
      <header className="stats-cal__head">
        <button type="button" className="disc-tab stats-cal__back" onClick={() => onDay(null)}>
          <ArrowLeft size={14} aria-hidden="true" /> {dateOf(day, { month: "long" })}
        </button>
        <button type="button" className="disc-tab stats-cal__nav" aria-label="Previous day" disabled={!canBack} onClick={() => go(-1)}>
          <ChevronLeft size={16} aria-hidden="true" />
        </button>
        <h3 aria-live="polite">{longDay(day)}</h3>
        <button type="button" className="disc-tab stats-cal__nav" aria-label="Next day" disabled={!canForward} onClick={() => go(1)}>
          <ChevronRight size={16} aria-hidden="true" />
        </button>
      </header>
      {quarters.some(isActive) ? (
        <Totals rows={quarters} />
      ) : (
        <p className="dim stats-note">You did not play on this day, or its journal is not in the folder.</p>
      )}
      <div className="stats-heat__head">
        <h4>Bodies scanned</h4>
        <StepLegend hue="bodies" limits={limits.bodies} name="" />
      </div>
      <HeatGrid label="Bodies scanned by hour, in quarters of an hour" hue="bodies" limits={limits.bodies} rows={rows} {...bodies} />
      <div className="stats-heat__head">
        <h4>Exobiology finished</h4>
        <StepLegend hue="exobio" limits={limits.exobio} name="" />
      </div>
      <HeatGrid label="Exobiology finished by hour, in quarters of an hour" hue="exobio" limits={limits.exobio} rows={rows} {...exobio} />
      <p className="dim stats-note">Your PC&apos;s own time. Hatched squares: not playing.</p>
      {s.species.length ? (
        <>
          <h4 className="stats-h4">Finished that day</h4>
          <ul className="stats-totals">
            {s.species.map((x) => (
              <li key={x.name}>
                {x.name}
                {x.n > 1 ? <strong> ×{x.n}</strong> : null}
              </li>
            ))}
          </ul>
        </>
      ) : null}
    </section>
  );
}
