/** Rows of coloured squares, 00h to 23h across: a day in quarters of an hour, or a week in hours. */
import { stepOf } from "./measures";

export type Hue = "bodies" | "exobio";

export interface HeatCell {
  v: number;
  /** Shown in the square; empty for zero. */
  text: string;
  title: string;
  /** Not played: hatched, so it does not read as "played and found nothing". */
  away?: boolean;
}

const HOURS = Array.from({ length: 24 }, (_, h) => String(h).padStart(2, "0"));

export function HeatGrid({
  label,
  hue,
  limits,
  rows,
  cells,
  totals,
  onRow,
}: {
  label: string;
  hue: Hue;
  limits: readonly number[];
  rows: readonly string[];
  cells: readonly (readonly HeatCell[])[];
  /** A last row under the squares: each hour's sum. */
  totals?: readonly string[];
  /** Rows that are days: a click on the name opens it. */
  onRow?: (r: number) => void;
}) {
  return (
    <div className="stats-heat__scroll">
      <table className={`stats-heat stats-hue--${hue}${onRow ? " stats-heat--days" : ""}`} aria-label={label}>
        <thead>
          <tr>
            <td />
            {HOURS.map((h) => (
              <th key={h} scope="col">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {cells.map((row, r) => (
            <tr key={rows[r]}>
              <th scope="row">
                {onRow ? (
                  <button type="button" className="stats-link" onClick={() => onRow(r)} title="Open this day">
                    {rows[r]}
                  </button>
                ) : (
                  rows[r]
                )}
              </th>
              {row.map((c, i) => (
                <td key={i} className={`stats-step stats-step--${stepOf(c.v, limits)}${c.away ? " stats-step--away" : ""}`} title={c.title}>
                  {c.text}
                </td>
              ))}
            </tr>
          ))}
          {totals ? (
            <tr className="stats-heat__sum">
              <th scope="row">Hour</th>
              {totals.map((t, i) => (
                <td key={i}>{t}</td>
              ))}
            </tr>
          ) : null}
        </tbody>
      </table>
    </div>
  );
}

/** "less ▢▢▢▢▢ more", each step's range in its tooltip. */
export function StepLegend({ hue, limits, name }: { hue: Hue; limits: readonly number[]; name: string }) {
  const n = (v: number) => v.toLocaleString("en-US");
  const range = (i: number) => {
    const from = i === 0 ? 1 : limits[i - 1]! + 1;
    return i === 4 ? `${n(from)} or more` : from >= limits[i]! ? n(limits[i]!) : `${n(from)} to ${n(limits[i]!)}`;
  };
  return (
    <span className={`stats-legend stats-hue--${hue}`}>
      {name}
      <span className="dim">less</span>
      {limits.length
        ? [0, 1, 2, 3, 4].map((i) => <i key={i} className={`stats-step stats-step--${i + 1}`} title={range(i)} role="img" aria-label={range(i)} />)
        : null}
      <span className="dim">more</span>
    </span>
  );
}
