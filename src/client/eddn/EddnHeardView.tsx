/**
 * The EDDN watch tab's "Everything heard" view (the tab as it was in 1.4.3, plan-01122026-eddn-watch.md §4b): what the
 * watch has heard since the app started, newest first, a search over it, and the alerts on the main screen while the
 * tab is open (EddnTabAlerts). Not the tab's first view any more (owner 2026-12-04: "I just get a wall of text every
 * second"): the collector's Kept view is.
 */
import { useEffect, useRef, useState } from "react";
import { CopySystemButton } from "../CopySystemButton";
import { useCommanderPosition } from "../commanderPosition";
import { ShowOnMapButton } from "../ShowOnMapButton";
import { eddnTabStore, useEddnTab } from "./eddnTabStore";
import { eddnAwayText } from "./eddnCollectClient";
import { fetchEddnFeed, type EddnFeedPage, type EddnFeedRow } from "./eddnFeedClient";
import { EddnCsvButton } from "./EddnCsvButton";
import { useTabInFront } from "../tabs/TabHost";

const KIND_TEXT: Record<EddnFeedRow["kind"], string> = { scan: "Scan", signals: "Signals", organic: "Organic", codex: "Codex" };
const LIMIT = 500;
/** More than the server holds: everything heard that the search leaves, for the CSV file. */
const EVERY_ROW = 100_000;

const CSV = [
  { label: "Time (UTC)", value: (r: EddnFeedRow) => r.at },
  { label: "Kind", value: (r: EddnFeedRow) => KIND_TEXT[r.kind] },
  { label: "What", value: (r: EddnFeedRow) => r.text },
  { label: "System", value: (r: EddnFeedRow) => r.system },
  { label: "Body", value: (r: EddnFeedRow) => r.body },
  { label: "Light years from you", value: (r: EddnFeedRow) => r.distanceLy },
  { label: "Uploaded with", value: (r: EddnFeedRow) => r.software },
];

export function EddnHeardView({ on }: { on: boolean }) {
  const tab = useEddnTab();
  const inFront = useTabInFront();
  const here = useCommanderPosition(inFront);
  const [draft, setDraft] = useState(tab.query);
  const [page, setPage] = useState<EddnFeedPage | null>(null);
  const pageRef = useRef<EddnFeedPage | null>(null);
  pageRef.current = page;

  // The search, from the start, and then what came since every 3 s (new rows on top, at most LIMIT kept here).
  useEffect(() => {
    if (!inFront) return;
    let alive = true;
    let last = 0;
    const load = async (fresh: boolean) => {
      const p = await fetchEddnFeed(tab.query, fresh ? 0 : last);
      if (!alive || !p) return;
      last = p.last;
      if (fresh || !pageRef.current) setPage(p);
      else
        setPage({
          ...p,
          rows: [...p.rows, ...pageRef.current.rows].slice(0, LIMIT),
          matched: pageRef.current.matched + p.matched,
        });
    };
    void load(true);
    const t = setInterval(() => void load(false), 3000);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, [inFront, tab.query]);

  const search = () => eddnTabStore.set({ query: draft.trim() });

  return (
    <>
      <div className="eddn-tab__bar">
        <input
          type="search"
          className="my-exo-search-input eddn-tab__search"
          placeholder="Search: Helium gas giant, Wolf-Rayet, Brain Tree, a system…"
          aria-label="Search what was seen"
          value={draft}
          maxLength={300}
          onChange={(ev) => setDraft(ev.target.value)}
          onKeyDown={(ev) => {
            if (ev.key === "Enter") search();
          }}
          onBlur={search}
        />
        <label className="options-toggle" title="A toast on the main screen for each new match, while this tab is open">
          <input type="checkbox" checked={tab.alerts} disabled={!tab.query} onChange={(ev) => eddnTabStore.set({ alerts: ev.target.checked })} />
          <span>Alert me on the main screen while this tab is open</span>
        </label>
        {page && page.rows.length ? (
          <EddnCsvButton
            name="EDDN watch"
            columns={CSV}
            rows={async () => (await fetchEddnFeed(tab.query, 0, EVERY_ROW))?.rows ?? null}
          />
        ) : null}
      </div>
      <p className="dim tiny">
        {!page
          ? "Reading…"
          : page.held === 0
            ? on
              ? "Nothing heard yet."
              : "The watch is off: switch it on to start listening."
            : `${page.held.toLocaleString("en-US")} heard since ${page.since?.slice(11, 16) ?? "?"} UTC${tab.query ? ` · ${page.matched.toLocaleString("en-US")} match “${tab.query}”` : ""}${page.rows.length < (tab.query ? page.matched : page.held) ? ` · newest ${page.rows.length.toLocaleString("en-US")} shown` : ""}`}
      </p>
      {page && page.rows.length ? (
        <div className="eddn-tab__list" role="table" aria-label="What the EDDN watch heard">
          {page.rows.map((r) => (
            <div key={r.seq} className="eddn-tab__row" role="row">
              <span className="dim tiny" role="cell">
                {r.at.slice(11, 19)}
              </span>
              <span className={`eddn-tab__kind eddn-tab__kind--${r.kind}`} role="cell">
                {KIND_TEXT[r.kind]}
              </span>
              <span role="cell">{r.text}</span>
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
      ) : null}
    </>
  );
}
