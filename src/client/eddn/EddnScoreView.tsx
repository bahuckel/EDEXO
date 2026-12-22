/**
 * The EDDN watch tab's Scoreboard (the collector's, server/eddn/collectScoreboard.ts): points per uploading app over
 * a window of days, from what the relay carried while the watch was on, with the scoring rules and their caveats.
 * Ranked by points per commander-hour (owner 2026-12-12: EDDN's sender ids last 3 minutes, so commanders can't be counted).
 * Every column sorts both ways (owner 2026-12-04).
 */
import { useEffect, useMemo, useState } from "react";
import type { EddnScoreRowDTO } from "@shared/eddnCollect";
import { Table, type Column } from "../ui/DataTable";
import { eddnCollect, nextEddnSort, type EddnScoreboard, type EddnSort } from "./eddnCollectClient";
import { useTabInFront } from "../tabs/TabHost";

const WINDOWS: readonly [number, string][] = [
  [1, "Today"],
  [7, "7 days"],
  [30, "30 days"],
  [90, "90 days"],
];

const pct = (v: number) => `${Math.round(v * 100)} %`;
const n = (v: number) => v.toLocaleString("en-US");
const h = (v: number) => v.toLocaleString("en-US", { minimumFractionDigits: 1, maximumFractionDigits: 1 });

const COLUMNS: Column<EddnScoreRowDTO>[] = [
  { key: "app", label: "App", value: (r) => r.app, render: (r) => r.app },
  {
    key: "perHour",
    label: "Points per commander-hour",
    numeric: true,
    title: "Points for one commander playing an hour with this app",
    value: (r) => r.perHour,
    render: (r) => <b>{n(r.perHour)}</b>,
  },
  { key: "points", label: "Points", numeric: true, value: (r) => r.points, render: (r) => n(r.points) },
  {
    key: "commanderHours",
    label: "Commander-hours",
    numeric: true,
    // Owner 2026-12-12: the old "Commanders" counted EDDN's 3-minute ids as people.
    title: "Time commanders spent sending with this app. EDDN gives each sender a new anonymous id about every 3 minutes, so commanders themselves can't be counted",
    value: (r) => r.commanderHours,
    render: (r) => h(r.commanderHours),
  },
  { key: "events", label: "Events", numeric: true, value: (r) => r.events, render: (r) => n(r.events) },
  {
    key: "newShare",
    label: "New",
    numeric: true,
    title: "Share of scored honks, scans and maps that were firsts",
    value: (r) => r.newShare,
    render: (r) => pct(r.newShare),
  },
  {
    key: "footfallShare",
    label: "First footfall",
    numeric: true,
    title: "Share of organic scans with the first-footfall bonus",
    value: (r) => r.footfallShare,
    render: (r) => pct(r.footfallShare),
  },
  {
    key: "bubble",
    label: "In the Bubble",
    numeric: true,
    title: "Events in the Bubble, which score nothing",
    value: (r) => r.bubble,
    render: (r) => n(r.bubble),
  },
];
const NUMERIC = new Set(COLUMNS.filter((c) => c.numeric).map((c) => c.key));

export function EddnScoreView() {
  const [days, setDays] = useState(1);
  const inFront = useTabInFront();
  const [data, setData] = useState<EddnScoreboard | null>(null);
  const [sort, setSort] = useState<EddnSort>({ key: "perHour", dir: -1 });
  useEffect(() => {
    if (!inFront) return;
    let alive = true;
    const load = () =>
      void eddnCollect.scoreboard(days).then((d) => {
        if (alive && d) setData(d);
      });
    load();
    const t = setInterval(load, 15_000);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, [inFront, days]);

  const table = useMemo(
    () =>
      data && data.rows.length ? (
        <Table<EddnScoreRowDTO>
          rows={data.rows}
          columns={COLUMNS}
          sort={sort}
          onSort={(key) => setSort((s) => nextEddnSort(s, key, NUMERIC.has(key)))}
          rowKey={(r) => r.app}
          csvName="EDDN scoreboard"
          empty="Nothing scored in this window."
        />
      ) : null,
    [data, sort],
  );

  return (
    <>
      <div className="eddn-tab__bar" role="radiogroup" aria-label="Window">
        {WINDOWS.map(([d, label]) => (
          <button
            key={d}
            type="button"
            role="radio"
            aria-checked={days === d}
            className={`disc-tab${days === d ? " disc-tab--on" : ""}`}
            onClick={() => setDays(d)}
          >
            {label}
          </button>
        ))}
      </div>
      {!data ? (
        <p className="dim tiny">Reading…</p>
      ) : data.rows.length === 0 ? (
        <p className="dim tiny">Nothing scored in this window: the scoreboard counts while the watch is on.</p>
      ) : (
        table
      )}
      {data ? (
        <details className="eddn-score__rules">
          <summary className="tiny">How points are given</summary>
          <ul className="tiny">
            {data.rules.map((t) => (
              <li key={t}>{t}</li>
            ))}
          </ul>
          <p className="tiny dim">What EDDN cannot tell:</p>
          <ul className="tiny dim">
            {data.caveats.map((t) => (
              <li key={t}>{t}</li>
            ))}
          </ul>
        </details>
      ) : null}
    </>
  );
}
