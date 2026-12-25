/**
 * The EDDN watch tab's Kept view (owner 2026-12-04: "not to save everything scanned, only specific things with
 * filters"): the bodies his keep rules kept, filtered by text and rule, sorted by any field, each opening to every
 * field the collector knows of it and the codex entries heard on it.
 */
import { Fragment, useCallback, useEffect, useRef, useState } from "react";
import { X } from "lucide-react";
import { EDDN_FIELDS, type EddnBodyRowDTO, type EddnCollectStatusDTO } from "@shared/eddnCollect";
import { CopySystemButton } from "../CopySystemButton";
import { ShowOnMapButton } from "../ShowOnMapButton";
import { useConfirm, useToast } from "../ui/feedback";
import { EDDN_GROUPS, eddnBodySummary, eddnCollect, eddnValueText, nextEddnSort, type EddnBodyDetail, type EddnSort } from "./eddnCollectClient";
import { EddnCsvButton, everyRow } from "./EddnCsvButton";
import { EddnSortHead } from "./EddnSortHead";
import { useTabInFront } from "../tabs/TabHost";

const SIZE = 100;

/** The header row: label, server sort key, and whether it starts biggest first (numbers, times). */
const HEADS: readonly { key: string; label: string; numeric: boolean; num?: boolean }[] = [
  { key: "keptAt", label: "Kept", numeric: true },
  { key: "body", label: "System / body", numeric: false },
  { key: "what", label: "What", numeric: false },
  { key: "rules", label: "Rules", numeric: false },
  { key: "distanceFromYouLy", label: "From you", numeric: false, num: true },
];
/** Sorts whose first click goes biggest first (the menu's numbers), not A to Z or nearest first. */
const BIGGEST_FIRST = new Set(["keptAt", "lastAt", "bioValue", "bioValueTop", "speciesCount", "bioSignals"]);

const SORTS: readonly [string, string][] = [
  ["keptAt", "Kept"],
  ["lastAt", "Latest news"],
  ["bioValue", "Exobiology value"],
  ["bioValueTop", "Most valuable species"],
  ["speciesCount", "Species count"],
  ["bioSignals", "Biological signals"],
  ["distanceFromYouLy", "Distance from you"],
  ["distanceFromSolLy", "Distance from Sol"],
  ["systemName", "System name"],
  ["body", "Body name"],
  ["what", "What"],
  ["rules", "Rules"],
];

const GROUP_TEXT: Record<string, string> = Object.fromEntries(EDDN_GROUPS);

const CSV = [
  { label: "Kept (UTC)", value: (r: EddnBodyRowDTO) => r.keptAt },
  { label: "System", value: (r: EddnBodyRowDTO) => r.system },
  { label: "Body", value: (r: EddnBodyRowDTO) => r.body },
  { label: "What", value: (r: EddnBodyRowDTO) => eddnBodySummary(r.values) },
  { label: "Rules", value: (r: EddnBodyRowDTO) => r.rules.join("; ") },
  { label: "Exobiology value (cr)", value: (r: EddnBodyRowDTO) => (typeof r.values.bioValue === "number" ? r.values.bioValue : null) },
  { label: "Light years from you", value: (r: EddnBodyRowDTO) => (typeof r.values.distanceFromYouLy === "number" ? r.values.distanceFromYouLy : null) },
];

const when = (iso: string) => (iso ? `${iso.slice(5, 10)} ${iso.slice(11, 16)}` : "");

export function EddnKeptView({ status }: { status: EddnCollectStatusDTO | null }) {
  const [draft, setDraft] = useState("");
  const inFront = useTabInFront();
  const [q, setQ] = useState("");
  const [rule, setRule] = useState("");
  const [sort, setSort] = useState<EddnSort>({ key: "keptAt", dir: -1 });
  const [page, setPage] = useState(0);
  const [data, setData] = useState<{ total: number; all?: number; rows: EddnBodyRowDTO[] } | null>(null);
  // Every kept body, not what the filter shows (an older server sends no `all`: the filtered count stands in).
  const all = data ? (data.all ?? data.total) : 0;
  const [open, setOpen] = useState<string | null>(null);
  // null: still being read; "none": the read gave nothing.
  const [detail, setDetail] = useState<EddnBodyDetail | "none" | null>(null);

  const seq = useRef(0);
  const load = useCallback(async () => {
    const n = ++seq.current;
    const d = await eddnCollect.bodies({ q, rule, sort: sort.key, dir: sort.dir, page, size: SIZE });
    if (d && n === seq.current) setData(d);
  }, [q, rule, sort, page]);

  useEffect(() => {
    if (!inFront) return;
    void load();
    const t = setInterval(() => void load(), 5000);
    return () => clearInterval(t);
  }, [inFront, load]);

  useEffect(() => {
    setDetail(null);
    if (!open) return;
    let alive = true;
    void eddnCollect.body(open).then((b) => {
      if (alive) setDetail(b ?? "none");
    });
    return () => {
      alive = false;
    };
  }, [open]);

  const confirm = useConfirm();
  const toast = useToast();
  const remove = async (key: string) => {
    await eddnCollect.deleteBody(key);
    if (open === key) setOpen(null);
    void load();
  };
  // Everything kept, after a yes (owner 2026-12-08: a way to clear the list); the rules stay as they are.
  const removeAll = async () => {
    if (!all) return;
    const ok = await confirm({
      title: "Empty the kept list?",
      message: `All ${all.toLocaleString("en-US")} kept bodies are removed${
        all !== data?.total ? ", not only those the filter shows" : ""
      }. Your rules stay, and keep new ones as EDDN tells of them. This cannot be undone.`,
      confirmLabel: "Empty list",
      tone: "danger",
    });
    if (!ok) return;
    const r = await eddnCollect.clearBodies();
    if (r.ok) toast.success(`Removed ${(("removed" in r && r.removed) || 0).toLocaleString("en-US")} kept bodies.`);
    else toast.error(r.error ?? "Could not empty the list.");
    setOpen(null);
    setPage(0);
    void load();
  };

  const pages = data ? Math.max(1, Math.ceil(data.total / SIZE)) : 1;
  const rules = status?.rules.filter((r) => r.action === "keep") ?? [];

  return (
    <>
      <div className="eddn-tab__bar">
        <input
          type="search"
          className="my-exo-search-input eddn-tab__search"
          placeholder="Find a kept system or body…"
          aria-label="Find a kept body"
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
        <label className="eddn-tab__field">
          <span className="dim tiny">Rule</span>
          <select
            value={rule}
            onChange={(ev) => {
              setRule(ev.target.value);
              setPage(0);
            }}
          >
            <option value="">Any rule</option>
            {rules.map((r) => (
              <option key={r.id} value={r.id}>
                {r.name}
              </option>
            ))}
          </select>
        </label>
        <label className="eddn-tab__field">
          <span className="dim tiny">Sort</span>
          <select
            value={sort.key}
            onChange={(ev) => {
              setSort({ key: ev.target.value, dir: BIGGEST_FIRST.has(ev.target.value) ? -1 : 1 });
              setPage(0);
            }}
          >
            {SORTS.map(([k, label]) => (
              <option key={k} value={k}>
                {label}
              </option>
            ))}
          </select>
          <button
            type="button"
            className="ui-btn ui-btn--ghost ui-btn--sm"
            aria-label={sort.dir === 1 ? "Ascending: click for descending" : "Descending: click for ascending"}
            title={sort.dir === 1 ? "Ascending (click for descending)" : "Descending (click for ascending)"}
            onClick={() => {
              setSort((s) => ({ ...s, dir: s.dir === 1 ? -1 : 1 }));
              setPage(0);
            }}
          >
            {sort.dir === 1 ? "▲" : "▼"}
          </button>
        </label>
        {data && data.rows.length ? (
          <EddnCsvButton
            name="EDDN kept bodies"
            columns={CSV}
            rows={() => everyRow((n, size) => eddnCollect.bodies({ q, rule, sort: sort.key, dir: sort.dir, page: n, size }), (r) => r.key)}
          />
        ) : null}
        {all > 0 ? (
          <button type="button" className="btn-top-neutral ui-btn ui-btn--secondary ui-btn--sm" onClick={() => void removeAll()}>
            Empty list
          </button>
        ) : null}
      </div>
      <p className="dim tiny" role="status">
        {!data
          ? "Reading…"
          : data.total === 0
            ? q || rule
              ? "Nothing kept matches."
              : "Nothing kept yet: your rules keep a body the moment EDDN tells of one they want (see Rules)."
            : `${data.total.toLocaleString("en-US")} kept${pages > 1 ? ` · page ${page + 1} of ${pages}` : ""}`}
      </p>
      {data && data.rows.length ? (
        <div className="eddn-kept" role="table" aria-label="Kept bodies">
          <div className="eddn-kept__row eddn-kept__row--head" role="row">
            {HEADS.map((h) => (
              <EddnSortHead
                key={h.key}
                as="span"
                label={h.label}
                col={h.key}
                num={h.num}
                sort={sort}
                onSort={() => {
                  setSort((s) => nextEddnSort(s, h.key, h.numeric));
                  setPage(0);
                }}
              />
            ))}
            <span aria-hidden="true" />
          </div>
          {data.rows.map((r) => (
            <Fragment key={r.key}>
              <div
                className={`eddn-kept__row${open === r.key ? " eddn-kept__row--open" : ""}`}
                role="row"
                tabIndex={0}
                aria-expanded={open === r.key}
                onClick={() => setOpen(open === r.key ? null : r.key)}
                onKeyDown={(ev) => {
                  if (ev.key === "Enter" || ev.key === " ") {
                    ev.preventDefault();
                    setOpen(open === r.key ? null : r.key);
                  }
                }}
              >
                <span className="dim tiny" role="cell">
                  {when(r.keptAt)}
                </span>
                <span role="cell" className="eddn-tab__where">
                  {r.body ?? r.system ?? "—"}
                  {r.system ? (
                    <span onClick={(ev) => ev.stopPropagation()}>
                      <CopySystemButton system={r.system} />
                      <ShowOnMapButton system={r.system} {...r.pos} body={r.body} source="Kept by your EDDN rules" />
                    </span>
                  ) : null}
                </span>
                <span role="cell">{eddnBodySummary(r.values)}</span>
                <span role="cell" className="eddn-kept__rules">
                  {r.rules.map((n) => (
                    <span key={n} className="eddn-chip">
                      {n}
                    </span>
                  ))}
                </span>
                <span className="dim tiny" role="cell">
                  {eddnValueText("distanceFromYouLy", r.values.distanceFromYouLy)}
                </span>
                {/* Right on the row, not only inside it once opened (owner 2026-12-08: no way to remove one). */}
                <span role="cell" className="eddn-kept__remove-cell">
                  <button
                    type="button"
                    className="eddn-kept__remove"
                    aria-label={`Remove ${r.body ?? r.system ?? "this body"} from kept`}
                    title="Remove from kept"
                    onClick={(ev) => {
                      ev.stopPropagation();
                      void remove(r.key);
                    }}
                    onKeyDown={(ev) => ev.stopPropagation()}
                  >
                    <X size={14} aria-hidden="true" />
                  </button>
                </span>
              </div>
              {open === r.key ? (
                <div className="eddn-kept__detail" role="row">
                  <div role="cell">
                    {!detail ? (
                      <p className="dim tiny">Reading…</p>
                    ) : detail === "none" ? (
                      <p className="dim tiny">Its details could not be read. Close and open it to try again.</p>
                    ) : (
                      <>
                        <dl className="eddn-kept__fields">
                          {Object.keys(GROUP_TEXT).flatMap((g) => {
                            const fields = EDDN_FIELDS.filter((f) => f.group === g && eddnValueText(f.key, detail.values[f.key]) !== "—");
                            return fields.length
                              ? [
                                  <Fragment key={g}>
                                    <dt className="eddn-kept__group">{GROUP_TEXT[g]}</dt>
                                    {fields.map((f) => (
                                      <div key={f.key} className="eddn-kept__field">
                                        <dt className="dim tiny">{f.label}</dt>
                                        <dd>{eddnValueText(f.key, detail.values[f.key])}</dd>
                                      </div>
                                    ))}
                                  </Fragment>,
                                ]
                              : [];
                          })}
                        </dl>
                        {detail.codex.length ? (
                          <ul className="eddn-kept__codex">
                            {detail.codex.map((c) => (
                              <li key={c.token}>
                                Codex: {c.name}
                                {c.region ? <span className="dim"> · {c.region}</span> : null}
                                {c.newInRegion ? <span className="eddn-chip eddn-chip--new">new in region</span> : null}
                              </li>
                            ))}
                          </ul>
                        ) : null}
                        <p className="dim tiny">
                          Kept {when(detail.keptAt)} UTC · last news {when(detail.lastAt)} UTC{" "}
                          <button type="button" className="ui-btn ui-btn--ghost ui-btn--sm" onClick={() => void remove(r.key)}>
                            Remove from kept
                          </button>
                        </p>
                      </>
                    )}
                  </div>
                </div>
              ) : null}
            </Fragment>
          ))}
        </div>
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
