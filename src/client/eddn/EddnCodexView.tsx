/**
 * The EDDN watch tab's Codex view: every codex entry the watch heard, one row per entry, system and body, whatever the
 * rules say (the collector's ledger). "New in region": the first the ledger heard of it there and, for a plant, not
 * in EDSM's codex data or EDAstro's either (owner 2026-12-04: "something not yet reported for that region").
 */
import { useCallback, useEffect, useRef, useState } from "react";
import type { EddnCodexRowDTO } from "@shared/eddnCollect";
import { CopySystemButton } from "../CopySystemButton";
import { ShowOnMapButton } from "../ShowOnMapButton";
import { useConfirm, useToast } from "../ui/feedback";
import { EddnCsvButton, everyRow } from "./EddnCsvButton";
import { EddnSortHead } from "./EddnSortHead";
import { eddnCollect, nextEddnSort, type EddnSort } from "./eddnCollectClient";
import { useTabInFront } from "../tabs/TabHost";

const SIZE = 100;

/** The ledger's columns: header, server sort key, numbers (and times) first biggest. */
const HEADS: readonly { key: string; label: string; numeric: boolean; num?: boolean }[] = [
  { key: "firstAt", label: "First heard", numeric: true },
  { key: "name", label: "Entry", numeric: false },
  { key: "region", label: "Region", numeric: false },
  { key: "place", label: "System / body", numeric: false },
  { key: "count", label: "Heard", numeric: true, num: true },
];

const rowKey = (r: EddnCodexRowDTO) => `${r.token}|${r.system ?? ""}|${r.body ?? ""}`;

const CSV = [
  { label: "First heard (UTC)", value: (r: EddnCodexRowDTO) => r.firstAt },
  { label: "Entry", value: (r: EddnCodexRowDTO) => r.name },
  { label: "Region", value: (r: EddnCodexRowDTO) => r.region },
  { label: "System", value: (r: EddnCodexRowDTO) => r.system },
  { label: "Body", value: (r: EddnCodexRowDTO) => r.body },
  { label: "Times heard", value: (r: EddnCodexRowDTO) => r.count },
  { label: "New in region", value: (r: EddnCodexRowDTO) => (r.newInRegion ? "yes" : "") },
];

export function EddnCodexView() {
  const [draft, setDraft] = useState("");
  const inFront = useTabInFront();
  const [q, setQ] = useState("");
  // On by default (owner 2026-12-08): the ledger hears tens of thousands of entries, the new ones are the point.
  const [newOnly, setNewOnly] = useState(true);
  const [page, setPage] = useState(0);
  const [sort, setSort] = useState<EddnSort>({ key: "firstAt", dir: -1 });
  const [data, setData] = useState<{ total: number; all?: number; rows: EddnCodexRowDTO[] } | null>(null);
  // The whole ledger, not what the filter shows (an older server sends no `all`: the filtered count stands in).
  const all = data ? (data.all ?? data.total) : 0;

  const seq = useRef(0);
  const load = useCallback(async () => {
    const n = ++seq.current;
    const d = await eddnCollect.codex({ q, new: newOnly, sort: sort.key, dir: sort.dir, page, size: SIZE });
    if (d && n === seq.current) setData(d);
  }, [q, newOnly, page, sort]);
  useEffect(() => {
    if (!inFront) return;
    void load();
    const t = setInterval(() => void load(), 5000);
    return () => clearInterval(t);
  }, [inFront, load]);

  const confirm = useConfirm();
  const toast = useToast();
  // The whole ledger, after a yes (owner 2026-12-08: "needs a Empty list"). What was first heard where is kept on the
  // server, so an entry heard again is not taken for new in its region.
  const empty = async () => {
    const ok = await confirm({
      title: "Empty the codex list?",
      message: `All ${all.toLocaleString("en-US")} codex entries the watch has heard are removed${
        newOnly || q ? ", not only those the filter shows" : ""
      }. It fills again as EDDN tells of new ones, and what was already heard in a region is remembered, so those do not come back as new in their region. This cannot be undone.`,
      confirmLabel: "Empty list",
      tone: "danger",
    });
    if (!ok) return;
    const r = await eddnCollect.clearCodex();
    if (r.ok) toast.success(`Removed ${(("removed" in r && r.removed) || 0).toLocaleString("en-US")} codex rows.`);
    else toast.error(r.error ?? "Could not empty the list.");
    setPage(0);
    void load();
  };

  const pages = data ? Math.max(1, Math.ceil(data.total / SIZE)) : 1;
  return (
    <>
      <div className="eddn-tab__bar">
        <input
          type="search"
          className="my-exo-search-input eddn-tab__search"
          placeholder="Find an entry, region or system…"
          aria-label="Find a codex entry"
          value={draft}
          maxLength={200}
          onChange={(ev) => setDraft(ev.target.value)}
          onKeyDown={(ev) => {
            if (ev.key === "Enter") {
              setQ(draft.trim());
              setPage(0);
            }
          }}
          onBlur={() => {
            setQ(draft.trim());
            setPage(0);
          }}
        />
        <label className="options-toggle">
          <input
            type="checkbox"
            checked={newOnly}
            onChange={(ev) => {
              setNewOnly(ev.target.checked);
              setPage(0);
            }}
          />
          <span>Only new in their region</span>
        </label>
        {data && data.rows.length ? (
          <EddnCsvButton
            name="EDDN codex ledger"
            columns={CSV}
            rows={() => everyRow((n, size) => eddnCollect.codex({ q, new: newOnly, sort: sort.key, dir: sort.dir, page: n, size }), rowKey)}
          />
        ) : null}
        {all > 0 ? (
          <button type="button" className="btn-top-neutral ui-btn ui-btn--secondary ui-btn--sm" onClick={() => void empty()}>
            Empty list
          </button>
        ) : null}
      </div>
      <p className="dim tiny" role="status">
        {!data
          ? "Reading…"
          : data.total === 0
            ? q
              ? "Nothing matches."
              : newOnly
                ? "No entry new in its region yet: a plant counts when neither EDSM's codex data, EDAstro's, nor anything the watch heard has it there, which is rare. Untick “Only new in their region” to see every entry heard."
                : "No codex entries heard yet."
            : `${data.total.toLocaleString("en-US")} rows${pages > 1 ? ` · page ${page + 1} of ${pages}` : ""}. A plant is new in its region when neither EDSM's codex data, EDAstro's, nor anything the watch heard has it there. Star and planet types are never marked new: nothing says where they have been seen.`}
      </p>
      {data && data.rows.length ? (
        <table className="eddn-table eddn-table--wide">
          <thead>
            <tr>
              {HEADS.map((h) => (
                <EddnSortHead
                  key={h.key}
                  label={h.label}
                  num={h.num}
                  sort={sort}
                  col={h.key}
                  onSort={() => {
                    setSort((s) => nextEddnSort(s, h.key, h.numeric));
                    setPage(0);
                  }}
                />
              ))}
            </tr>
          </thead>
          <tbody>
            {data.rows.map((r) => (
              <tr key={rowKey(r)}>
                <td className="dim tiny">{`${r.firstAt.slice(5, 10)} ${r.firstAt.slice(11, 16)}`}</td>
                <td>
                  {r.name}
                  {r.newInRegion ? <span className="eddn-chip eddn-chip--new">new in region</span> : null}
                </td>
                <td>{r.region ?? "—"}</td>
                <td>
                  <span className="eddn-tab__where">
                    {r.body ?? r.system ?? "—"}
                    <CopySystemButton system={r.system} />
                    <ShowOnMapButton system={r.system} body={r.body} source={`Codex entry heard on EDDN: ${r.name}`} />
                  </span>
                </td>
                <td className="num">{r.count.toLocaleString("en-US")}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : null}
      {pages > 1 ? (
        <div className="eddn-tab__bar">
          <button type="button" className="ui-btn ui-btn--secondary ui-btn--sm" disabled={page === 0} onClick={() => setPage(page - 1)}>
            Previous
          </button>
          <button type="button" className="ui-btn ui-btn--secondary ui-btn--sm" disabled={page + 1 >= pages} onClick={() => setPage(page + 1)}>
            Next
          </button>
        </div>
      ) : null}
    </>
  );
}
