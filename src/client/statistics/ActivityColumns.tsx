/**
 * One measure over time as columns, by hour, day, week or month. The pointer or the arrow keys read a column; a click
 * or Enter opens its day (or month) in the calendar.
 */
import { useState, type KeyboardEvent } from "react";
import type { BucketUnit, StatsBucket } from "@shared/statisticsWindows";
import { bucketValue, clockOf, dateOf, longDay, tooLittle, type Shown } from "./measures";

/** 1, 2 or 5 times a power of ten, so the scale has two to five round steps. */
function scaleStep(max: number): number {
  const raw = max / 4;
  const p = 10 ** Math.floor(Math.log10(raw));
  return p * [1, 2, 5, 10].find((m) => m * p >= raw)!;
}

function bucketName(b: StatsBucket, unit: BucketUnit): string {
  if (unit === "hour") return `${dateOf(b.from, { weekday: "short", day: "numeric", month: "short" })}, ${clockOf(b.from)}–${clockOf(b.to)}`;
  if (unit === "day") return longDay(b.from);
  if (unit === "month") return dateOf(b.from, { month: "long", year: "numeric" });
  const day = { day: "numeric", month: "short" } as const;
  return `${dateOf(b.from, day)} – ${dateOf(b.to - 1, { ...day, year: "numeric" })}`;
}

const shortName = (b: StatsBucket, unit: BucketUnit): string =>
  unit === "hour" ? clockOf(b.from) : dateOf(b.from, unit === "month" ? { month: "short", year: "2-digit" } : { day: "numeric", month: "short" });

export function ActivityColumns({
  buckets,
  unit,
  measure,
  onOpen,
}: {
  buckets: readonly StatsBucket[];
  unit: BucketUnit;
  measure: Shown;
  onOpen: (b: StatsBucket) => void;
}) {
  const [at, setAt] = useState<number | null>(null);
  const read = buckets.map((b) => bucketValue(b, measure, unit));
  const values = read.map((v) => Math.max(0, v ?? 0));
  const max = Math.max(...values, 0);
  // Counts go in whole steps; hours and rates may go in parts.
  const step = max > 0 ? (measure.key === "hours" || measure.per ? scaleStep(max) : Math.max(1, scaleStep(max))) : 1;
  const top = Math.max(step, Math.ceil(max / step - 1e-9) * step);
  const ticks = Array.from({ length: Math.round(top / step) + 1 }, (_, i) => i * step);
  const every = Math.ceil(buckets.length / 12);
  const here = at != null ? buckets[at] : undefined;

  const onKey = (e: KeyboardEvent) => {
    const last = buckets.length - 1;
    const i = at ?? last;
    const next = { ArrowLeft: Math.max(0, i - 1), ArrowRight: Math.min(last, i + 1), Home: 0, End: last }[e.key];
    if (next != null) setAt(next);
    else if ((e.key === "Enter" || e.key === " ") && here) onOpen(here);
    else return;
    e.preventDefault();
  };

  return (
    <div
      className="stats-cols"
      role="group"
      tabIndex={0}
      aria-label={`${measure.title} by ${unit}. Arrow keys read a column, Enter opens it in the calendar.`}
      onKeyDown={onKey}
      onFocus={(e) => e.target.matches(":focus-visible") && setAt((v) => v ?? buckets.length - 1)}
      onBlur={() => setAt(null)}
      onPointerLeave={() => setAt(null)}
    >
      <div className="stats-cols__plot">
        {ticks.map((t) => (
          <div key={t} className="stats-cols__line" style={{ bottom: `${(t / top) * 100}%` }}>
            <span>{t === 0 ? "0" : measure.fmt(t)}</span>
          </div>
        ))}
        <div className="stats-cols__bars">
          {buckets.map((b, i) => (
            <div
              key={b.from}
              className={`stats-cols__col${i === at ? " stats-cols__col--on" : ""}`}
              onPointerEnter={() => setAt(i)}
              onClick={() => onOpen(b)}
            >
              <i style={{ height: `${(values[i]! / top) * 100}%` }} />
            </div>
          ))}
        </div>
        {here ? (
          <div
            className="stats-tip"
            style={{ left: `clamp(6rem, ${((at! + 0.5) / buckets.length) * 100}%, calc(100% - 6rem))` }}
            aria-live="polite"
          >
            {read[at!] != null ? <strong>{measure.fmt(read[at!]!)}</strong> : <span>{tooLittle(here, measure)}</span>}
            <span>{bucketName(here, unit)}</span>
          </div>
        ) : null}
      </div>
      <div className="stats-cols__names" aria-hidden="true">
        {buckets.map((b, i) => (
          <span key={b.from}>{(buckets.length - 1 - i) % every === 0 ? shortName(b, unit) : ""}</span>
        ))}
      </div>
    </div>
  );
}
