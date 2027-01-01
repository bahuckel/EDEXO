/**
 * Points of interest — the Galactic Exploration Catalog, near the commander.
 *
 * Empty until asked, like Carriers: nothing is fetched when the panel opens, and the button says
 * what pressing it will do before it does it.
 *
 * **Organic is the chip that matters here.** 53 of the 2,766 entries are about biology — places
 * commanders flew to, landed on and wrote up — and without a chip they are one row in two thousand.
 *
 * Three things this panel deliberately does not do:
 *
 * - **No photographs.** Every GEC row carries a `mainImage` on edastro.com. Rendering a list full of
 *   them on each panel open would put this app's whole userbase on one person's image server, and
 *   the pictures are the part their licence most clearly covers. The row links out instead.
 * - **No full descriptions.** The 200-character summary is enough to decide on; the write-up stays
 *   where its author put it, one click away.
 * - **No claim of freshness.** The catalogue is curated by hand and changes slowly, so unlike the
 *   carrier list there is no sighting age to report and none is implied.
 */
import { isBool, isNum, isStrArr, usePersistedState } from "./usePersistedState";
import { withTransition } from "./motion";
import { memo, useCallback, useEffect, useRef, useState } from "react";
import { POI_GROUP_OPTIONS } from "@shared/gecCategories";
import { Tooltip } from "./ui/Tooltip";
import { ModalHead } from "./ui/ModalHead";
import { useModal, useScreenRole } from "./ui/useModal";
import { LoadingNote, RefreshBar } from "./ui/Loading";
import type { PoiQueryResultDTO, PoiRowDTO } from "@shared/types";
import { CopySystemButton } from "./CopySystemButton";
import { ShowOnMapButton } from "./ShowOnMapButton";
import { useAfterJump } from "./commanderPosition";
import { useTabInFront } from "./tabs/TabHost";
import { fmtLyAway } from "@shared/format";
import { usePullToRefresh } from "./ui/usePullToRefresh";
import { sendJson } from "./http";
import { EmptyState } from "./ui/EmptyState";

const ly = fmtLyAway;
/** Rows asked for at a time: the next ones when the end of the list comes into view. */
const PAGE = 200;

/**
 * Rating floors as chips.
 *
 * The catalogue rates 1.07 to 9.3, and only its own 643 entries carry one at all. 7+ is roughly "the
 * community thinks this is worth the detour"; the server keeps unrated rows rather than treating a
 * missing rating as zero, which would silently delete the 2,123 mapping-project entries.
 */
const RATING_FILTERS = [0, 5, 7] as const;
const ratingLabel = (n: number) => (n === 0 ? "Any rating" : `${n}+ rated`);

/** Memo: a page more leaves the rows above it as they are. */
const PoiRow = memo(function PoiRow({ r, onClose }: { r: PoiRowDTO; onClose: () => void }) {
  return (
    <tr>
      <td>{ly(r.distanceLy)}</td>
      <td>
        {r.url ? (
          <a className="carriers-source-link" href={r.url} target="_blank" rel="noreferrer">
            {r.name}
          </a>
        ) : (
          <strong>{r.name}</strong>
        )}
        {r.organic ? <span className="poi-organic-badge">ORGANIC</span> : null}
        {r.summary ? <div className="dim poi-summary">{r.summary}</div> : null}
      </td>
      <td>
        {r.system || "—"}
        <CopySystemButton system={r.system} />
        <ShowOnMapButton system={r.system} x={r.x} y={r.y} z={r.z} body={r.name} source={r.typeLabel} closePopup={onClose} />
        {r.region ? <span className="dim"> · {r.region}</span> : null}
      </td>
      <td className="dim">{r.typeLabel}</td>
      {/* Only the 643 GEC rows are rated; a dash is the honest reading for the rest. */}
      <td>{r.rating != null ? r.rating.toFixed(1) : <span className="dim">—</span>}</td>
    </tr>
  );
});

export function PoiModal({ onClose }: { onClose: () => void }) {
  const dialogRef = useModal<HTMLDivElement>(true, onClose);
  const screenRole = useScreenRole();
  const [data, setData] = useState<PoiQueryResultDTO | null>(null);
  const [error, setError] = useState<string | null>(null);
  // A query on its way: the first one shows a note, later ones dim the rows they will replace.
  const [querying, setQuerying] = useState(false);
  const [busy, setBusy] = useState(false);
  // Remembered between opens (usePersistedState); the search box is not.
  const [groups, setGroups] = usePersistedState<string[]>("poi.groups", [], isStrArr);
  const [organicOnly, setOrganicOnly] = usePersistedState("poi.organicOnly", false, isBool);
  const [minRating, setMinRating] = usePersistedState<number>("poi.minRating", 0, isNum);
  const [searchInput, setSearchInput] = useState("");
  const [search, setSearch] = useState("");
  useEffect(() => {
    const t = setTimeout(() => setSearch(searchInput), 200);
    return () => clearTimeout(t);
  }, [searchInput]);

  /** Only the newest request may write state; a narrow query returns before a broad earlier one. */
  const requestSeq = useRef(0);

  const ask = useCallback(
    async (offset: number) => {
      const params = new URLSearchParams();
      if (groups.length) params.set("groups", groups.join(","));
      if (organicOnly) params.set("organicOnly", "1");
      if (minRating) params.set("minRating", String(minRating));
      if (search.trim()) params.set("q", search.trim());
      params.set("limit", String(PAGE));
      if (offset) params.set("offset", String(offset));
      const res = await fetch(`/api/poi/query?${params.toString()}`);
      if (!res.ok) throw new Error(`Query failed (${res.status})`);
      return (await res.json()) as PoiQueryResultDTO;
    },
    [groups, organicOnly, minRating, search],
  );

  const [moreFailed, setMoreFailed] = useState(false);
  const tableRef = useRef<HTMLTableElement>(null);
  const load = useCallback(async () => {
    const seq = (requestSeq.current += 1);
    setQuerying(true);
    try {
      const body = await ask(0);
      if (seq !== requestSeq.current) return;
      // The first page again in place of a longer list: from its top, not from wherever its end now is.
      const box = tableRef.current?.parentElement;
      if (box && (tableRef.current?.rows.length ?? 0) > PAGE + 1) box.scrollTop = 0;
      setData(body);
      setMoreFailed(false);
      setError(null);
    } catch (e) {
      if (seq !== requestSeq.current) return;
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      if (seq === requestSeq.current) setQuerying(false);
    }
  }, [ask]);

  // The next page, under the rows there are; a new query in the meantime drops it.
  const [moreBusy, setMoreBusy] = useState(false);
  const shownCount = data?.rows.length ?? 0;
  const loadMore = useCallback(async () => {
    const seq = requestSeq.current;
    setMoreBusy(true);
    try {
      const body = await ask(shownCount);
      if (seq !== requestSeq.current) return;
      setMoreFailed(false);
      setData((had) => {
        if (!had) return body;
        // The ship moved between two pages: a row can come twice.
        const have = new Set(had.rows.map((r) => r.key));
        const fresh = body.rows.filter((r) => !have.has(r.key));
        return { ...body, rows: [...had.rows, ...fresh], matchCount: fresh.length ? body.matchCount : had.rows.length };
      });
    } catch {
      // Not again by itself: the button stays for another try.
      if (seq === requestSeq.current) setMoreFailed(true);
    } finally {
      setMoreBusy(false);
    }
  }, [ask, shownCount]);
  const hasMore = data != null && shownCount < data.matchCount;
  const moreRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = moreRef.current;
    if (!el || !hasMore || moreBusy || moreFailed || querying || typeof IntersectionObserver === "undefined") return;
    // Asked for a little before the end is reached, inside the list's own scroll box.
    const io = new IntersectionObserver((e) => e.some((x) => x.isIntersecting) && void loadMore(), {
      root: el.closest(".fdb-scroll"),
      rootMargin: "600px",
    });
    io.observe(el);
    return () => io.disconnect();
  }, [hasMore, moreBusy, moreFailed, querying, loadMore]);
  // M2: pull the list down at its top to query again.
  const pullRef = usePullToRefresh<HTMLDivElement>(load);

  // As it is asked now: a download takes its time, and the filters can change meanwhile.
  const loadNow = useRef(load);
  useEffect(() => {
    loadNow.current = load;
    void load();
  }, [load]);
  // The nearest ones are others after a jump.
  useAfterJump(() => void load(), useTabInFront());

  const fetchFromEdastro = async () => {
    setBusy(true);
    setError(null);
    try {
      const res = await sendJson("/api/poi/fetch", {});
      const body = (await res.json()) as { ok?: boolean; error?: string };
      await loadNow.current();
      // After the list: reading it clears the line.
      if (!body.ok) setError(body.error ?? "EDAstro fetch failed.");
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const toggleGroup = (key: string) =>
    setGroups((prev) => (prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key]));

  const status = data?.status;
  const haveData = status?.haveData === true;
  const cooling = (status?.cooldownMsRemaining ?? 0) > 0;
  const rows = data?.rows ?? [];

  return (
    <div className="modal-backdrop" role="presentation" onClick={() => withTransition(onClose)}>
      <div
        ref={dialogRef}
        className="modal-panel fdb-panel"
        {...screenRole}
        aria-label="Points of interest"
        onClick={(ev) => ev.stopPropagation()}
      >
        <ModalHead
          title="Points of interest"
          onClose={onClose}
          helpTitle="Where these come from"
          help={
            <p>
              The Galactic Exploration Catalog and the Galactic Mapping Project, from{" "}
              <a
                className="carriers-source-link"
                href="https://edastro.com/gec"
                target="_blank"
                rel="noreferrer"
              >
                EDAstro
              </a>
              . Places commanders went to and wrote up. Each row links to its own page.
            </p>
          }
        />

        <div className="carriers-fetch">
          <button
            type="button"
            className="fdb-chip fdb-chip--on fdb-chip--primary ui-btn ui-btn--primary ui-btn--sm"
            onClick={() => void fetchFromEdastro()}
            disabled={busy || cooling}
          >
            {busy ? "Fetching…" : haveData ? "Refresh from EDAstro" : "Fetch from EDAstro"}
          </button>
          <span className="dim">
            {busy
              ? "Downloading ~6 MB from edastro.com."
              : haveData
                ? `${status?.rowCount.toLocaleString("en-US")} points of interest`
                : "Downloads a ~6 MB catalogue from edastro.com to this machine. Nothing is sent anywhere."}
          </span>
          {cooling ? (
            <span className="dim">
              Curated by hand and changes slowly — next fetch in{" "}
              {Math.ceil((status?.cooldownMsRemaining ?? 0) / 3600000)} h.
            </span>
          ) : null}
        </div>

        {error ? <EmptyState tone="error">{error}</EmptyState> : null}

        {!data && querying ? (
          <LoadingNote className="fdb-empty" label="Searching the points of interest…" />
        ) : !haveData && !busy ? (
          <EmptyState>
            No data. Click <strong>Fetch from EDAstro</strong> above to download the catalogue.
          </EmptyState>
        ) : null}

        {haveData ? (
          <>
            <div className="carriers-search">
              <input
                type="search"
                className="carriers-search__input"
                value={searchInput}
                onChange={(ev) => setSearchInput(ev.target.value)}
                placeholder="Search name, system, region, type, summary"
                aria-label="Search points of interest"
              />
              <span className="dim carriers-search__hint">All words must match, in any field.</span>
            </div>

            <div className="fdb-filters">
              {/*
                Organic first and set apart: 53 rows of 2,766, and the only chip on this panel that
                answers the question this app is for. Without it they are one row in fifty.
              */}
              <Tooltip text="Biology worth the trip — 53 of the catalogue's entries, across both source projects.">
                <button
                  type="button"
                  className={`fdb-chip${organicOnly ? " fdb-chip--on" : ""}`}
                  onClick={() => setOrganicOnly((v) => !v)}
                  aria-pressed={organicOnly}
                >
                  Organic only
                </button>
              </Tooltip>
              <span className="fdb-filters__gap" />
              {POI_GROUP_OPTIONS.filter((g) => g.key !== "organic").map((opt) => (
                <Tooltip key={opt.key} text={opt.hint}>
                  <button
                    type="button"
                    className={`fdb-chip${groups.includes(opt.key) ? " fdb-chip--on" : ""}`}
                    onClick={() => toggleGroup(opt.key)}
                    aria-pressed={groups.includes(opt.key)}
                  >
                    {opt.label}
                  </button>
                </Tooltip>
              ))}
              <span className="fdb-filters__gap" />
              {RATING_FILTERS.map((n) => (
                <button
                  key={n}
                  type="button"
                  className={`fdb-chip${minRating === n ? " fdb-chip--on" : ""}`}
                  onClick={() => setMinRating(n)}
                  aria-pressed={minRating === n}
                >
                  {ratingLabel(n)}
                </button>
              ))}
            </div>

            <div className="fdb-summary">
              <span>
                <strong>{rows.length}</strong> shown
              </span>
              {data && data.matchCount > rows.length ? (
                <span className="dim">of {data.matchCount.toLocaleString("en-US")} matching</span>
              ) : null}
              {!data?.origin ? (
                <span className="dim">No position yet — jump once and distances appear.</span>
              ) : null}
            </div>

            {/* Same scroller as Carriers: without it the panel clips instead of scrolling. */}
            <RefreshBar active={querying} />
            <div ref={pullRef} className={`fdb-scroll${querying ? " is-refreshing" : ""}`} aria-busy={querying}>
              <table className="fdb-table carriers-table poi-table" ref={tableRef}>
                <thead>
                  <tr>
                    <th>Distance</th>
                    <th>Name</th>
                    <th>System</th>
                    <th>Type</th>
                    <th>Rating</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => (
                    <PoiRow key={r.key} r={r} onClose={onClose} />
                  ))}
                </tbody>
              </table>
              {hasMore ? (
                <div className="poi-more" ref={moreRef}>
                  <button type="button" className="fdb-chip" onClick={() => void loadMore()} disabled={moreBusy || querying}>
                    {moreBusy ? "Loading…" : `Show ${Math.min(PAGE, data!.matchCount - rows.length)} more`}
                  </button>
                </div>
              ) : null}
            </div>

            {rows.length === 0 ? (
              <EmptyState>
                Nothing matches{search.trim() ? <> “{search.trim()}”</> : " those filters"}. The catalogue is
                2,766 points across the whole galaxy, so the nearest can be a long way out.
              </EmptyState>
            ) : null}
          </>
        ) : null}
      </div>
    </div>
  );
}
