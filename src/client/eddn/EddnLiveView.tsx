/**
 * The EDDN watch tab's Live view: what the collector did lately (bodies kept, kept bodies with new news), its
 * counters, and what the relay carries by event and by uploading app since the watch was switched on.
 */
import { useState } from "react";
import type { EddnCollectStatusDTO } from "@shared/eddnCollect";
import { CopySystemButton } from "../CopySystemButton";
import { useCommanderPosition } from "../commanderPosition";
import { ShowOnMapButton } from "../ShowOnMapButton";
import { useTabInFront } from "../tabs/TabHost";
import { Table, type Column } from "../ui/DataTable";
import { eddnAwayText, nextEddnSort, type EddnSort } from "./eddnCollectClient";

type Tally = { name: string; count: number };
const tallies = (m: Record<string, number>): Tally[] => Object.entries(m).map(([name, count]) => ({ name, count }));

/** What the relay carried, by event or by app: both columns sort both ways (owner 2026-12-04). */
function TallyTable({ rows, label }: { rows: Tally[]; label: string }) {
  const [sort, setSort] = useState<EddnSort>({ key: "count", dir: -1 });
  const columns: Column<Tally>[] = [
    { key: "name", label, value: (r) => r.name, render: (r) => r.name },
    { key: "count", label: "Messages", numeric: true, value: (r) => r.count, render: (r) => r.count.toLocaleString("en-US") },
  ];
  return (
    <Table<Tally>
      rows={rows}
      columns={columns}
      sort={sort}
      onSort={(key) => setSort((s) => nextEddnSort(s, key, key === "count"))}
      rowKey={(r) => r.name}
      empty="Nothing yet."
    />
  );
}

export function EddnLiveView({ status, on }: { status: EddnCollectStatusDTO | null; on: boolean }) {
  const here = useCommanderPosition(useTabInFront());
  if (!status) return <p className="dim tiny">Reading…</p>;
  const events = tallies(status.byEvent);
  const apps = tallies(status.bySoftware);
  const n = (v: number) => v.toLocaleString("en-US");
  return (
    <>
      <div className="eddn-live__counts" role="status">
        <span>
          <b>{n(status.kept)}</b> <span className="dim tiny">kept</span>
        </span>
        <span>
          <b>{n(status.keptToday)}</b> <span className="dim tiny">kept today</span>
        </span>
        <span title="Bodies heard lately that no rule kept yet: a signal or codex entry that comes later can still make one keep it">
          <b>{n(status.pending)}</b> <span className="dim tiny">waiting</span>
        </span>
        <span title="Bodies a drop rule kept out">
          <b>{n(status.droppedByRule)}</b> <span className="dim tiny">dropped by a rule</span>
        </span>
        <span>
          <b>{n(status.codexRows)}</b> <span className="dim tiny">codex ledger rows</span>
        </span>
      </div>
      <h3 className="eddn-tab__h">Lately</h3>
      {status.recent.length ? (
        <div className="eddn-tab__list" role="table" aria-label="Bodies kept lately">
          {status.recent.map((r, i) => (
            <div key={`${r.key}-${r.at}-${i}`} className="eddn-tab__row" role="row">
              <span className="dim tiny" role="cell">
                {r.at.slice(11, 19)}
              </span>
              <span className={`eddn-tab__kind eddn-tab__kind--${r.kind === "kept" ? "codex" : "scan"}`} role="cell">
                {r.kind === "kept" ? "Kept" : "News"}
              </span>
              <span role="cell">
                {r.what}
                {r.rules.length ? <span className="dim tiny"> · {r.rules.join(", ")}</span> : null}
              </span>
              <span role="cell" className="eddn-tab__where">
                {r.body ?? r.system ?? "—"}
                <CopySystemButton system={r.system} />
                <ShowOnMapButton system={r.system} {...r.pos} body={r.body} source="Heard on EDDN" />
              </span>
              <span className="dim tiny" role="cell">
                {eddnAwayText(here, r)}
              </span>
            </div>
          ))}
        </div>
      ) : (
        <p className="dim tiny">{on ? "Nothing kept since the app started. Your rules decide what is kept (Rules)." : "The watch is off: switch it on to start listening."}</p>
      )}
      {events.length ? (
        <div className="eddn-live__tallies">
          <div>
            <h3 className="eddn-tab__h">On the relay, by event</h3>
            <TallyTable rows={events} label="Event" />
          </div>
          <div>
            <h3 className="eddn-tab__h">By uploading app</h3>
            <TallyTable rows={apps} label="App" />
          </div>
        </div>
      ) : null}
    </>
  );
}
