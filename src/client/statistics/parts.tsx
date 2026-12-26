/** Small pieces the Statistics tabs share. */
import { useState, type ReactNode } from "react";

export function RetryButton({ onClick }: { onClick: () => void }) {
  return (
    <button type="button" className="disc-tab" onClick={onClick}>
      Try again
    </button>
  );
}

/** One number and what it is. */
export function Fact({ k, children, note }: { k: string; children: ReactNode; note?: ReactNode }) {
  return (
    <div className="stats-card stats-card--plain">
      <span className="stats-card__k">{k}</span>
      <strong>{children}</strong>
      {note ? <span className="stats-card__was">{note}</span> : null}
    </div>
  );
}

export interface BarRow {
  key: string;
  label: ReactNode;
  /** Beside the name, dim. */
  sub?: string;
  n: number;
  value: string;
  extra?: string;
}

const SHOWN = 15;

/** Rows with a bar each, the longest first; the first fifteen until asked for all. */
export function BarList({ rows, hue = "bodies", empty }: { rows: readonly BarRow[]; hue?: "bodies" | "exobio"; empty: string }) {
  const [all, setAll] = useState(false);
  if (!rows.length) return <p className="dim stats-note">{empty}</p>;
  const max = Math.max(...rows.map((r) => r.n));
  return (
    <>
      <ul className={`stats-bars stats-bars--${hue}`}>
        {(all ? rows : rows.slice(0, SHOWN)).map((r) => (
          <li key={r.key} className="stats-bars__row">
            <span className="stats-bars__k">
              {r.label}
              {r.sub ? <span className="dim"> {r.sub}</span> : null}
            </span>
            <span className="stats-bars__track">
              <i style={{ width: `${(r.n / max) * 100}%` }} />
            </span>
            <span className="stats-bars__v">{r.value}</span>
            {r.extra != null ? <span className="stats-bars__x dim">{r.extra}</span> : null}
          </li>
        ))}
      </ul>
      {rows.length > SHOWN ? (
        <button type="button" className="disc-tab" onClick={() => setAll((v) => !v)}>
          {all ? "Fewer" : `All ${rows.length}`}
        </button>
      ) : null}
    </>
  );
}

/** A small either-or switch in a heading. */
export function Switch<K extends string>({
  label,
  value,
  options,
  off,
  onChange,
}: {
  label: string;
  value: K;
  options: readonly (readonly [K, string])[];
  /** Why it cannot be used now. */
  off?: string;
  onChange: (k: K) => void;
}) {
  return (
    <span className="stats-switch" role="group" aria-label={label} title={off}>
      {options.map(([k, name]) => (
        <button key={k} type="button" className={`disc-tab${k === value ? " disc-tab--on" : ""}`} aria-pressed={k === value} disabled={off != null} onClick={() => onChange(k)}>
          {name}
        </button>
      ))}
    </span>
  );
}
