/**
 * A sortable column header for the EDDN watch's server-sorted tables (Kept, Codex): the same look as the app's other
 * tables (ui/DataTable.tsx SortHeader), a click turns the order round (owner 2026-12-04).
 */
import type { EddnSort } from "./eddnCollectClient";

export function EddnSortHead({
  label,
  col,
  sort,
  onSort,
  num,
  as = "th",
  title,
}: {
  label: string;
  col: string;
  sort: EddnSort;
  onSort: () => void;
  /** Right-aligned (a number column). */
  num?: boolean;
  /** A grid header cell (Kept's rows are a grid, not a table). */
  as?: "th" | "span";
  title?: string;
}) {
  const active = sort.key === col;
  const Tag = as;
  return (
    <Tag
      {...(as === "th" ? { scope: "col" } : { role: "columnheader" })}
      className={`disc-th${num ? " disc-th--num" : ""}${active ? " disc-th--active" : ""} eddn-sort-head`}
      title={title}
      aria-sort={active ? (sort.dir === 1 ? "ascending" : "descending") : "none"}
    >
      <button type="button" className="disc-sort" onClick={onSort}>
        {label}
        <span className="disc-sort-caret">{active ? (sort.dir === 1 ? "▲" : "▼") : ""}</span>
      </button>
    </Tag>
  );
}
