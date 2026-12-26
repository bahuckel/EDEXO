/**
 * Boxels (shared/boxel.ts; guild tester report, 2026-09-30; owner's redo, 2026-10-05: "I tried using
 * it and it isn't easy, reliable and functional" — plan in plan-05102026-boxels).
 *
 * A full-window screen laid out like My discoveries: a side menu of every saved boxel (a search over
 * them, a tick per boxel = "in the table"), and one table of every system of every ticked boxel, -0 up
 * to its end — which you have flown, what the galaxy index has there, and the next one to fly.
 *
 * Current boxel saves the boxel you are in (to the last system number typed, else to the highest one
 * anyone knows) and ticks it. Skip and the cut (×) on a row correct a saved boxel, as before; the table
 * and the side menu re-read the journals after every jump, so the ticks follow you.
 */
import { withTransition } from "./motion";
import { useTabInFront } from "./tabs/TabHost";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { BoxelTableDTO, BoxelTableRowDTO, PreviousBoxelDTO, SavedBoxelDTO } from "@shared/boxel";
import type { BoxelLookupStatus } from "@shared/boxel";
import { boxelDone, parseBoxel } from "@shared/boxel";
import { useModal, useScreenRole } from "./ui/useModal";
import { useToast } from "./ui/feedback";
import { isBool, isNum, oneOf, usePersistedState } from "./usePersistedState";
import { Table, type Column } from "./ui/DataTable";
import { fuzzyRankAny } from "./fuzzyMatch";
import { BoxelLookingFor, BoxelMassCodeHelp } from "./BoxelAdvice";
import { LoadingNote, RefreshBar } from "./ui/Loading";
import { useMediaQuery } from "./ui/Menu";
import { boxelFilterSuggestions, boxelRowFilter, nobodyLogged, type BoxelFilterKind } from "./boxelFilter";
import { isIncluded, json, type SideTab } from "./boxel/boxelLabels";
import { boxelColumns } from "./boxel/boxelColumns";
import { BoxelOrderLine } from "./boxel/BoxelOrderLine";
import { BoxelStarCheckLine } from "./boxel/BoxelStarCheckLine";
import { BoxelBodyCheckLine } from "./boxel/BoxelBodyCheckLine";
import { BoxelFlyingStrip } from "./boxel/BoxelFlyingStrip";
import { BoxelAddForm } from "./boxel/BoxelAddForm";
import { BoxelSideTabs } from "./boxel/BoxelSideTabs";
import { BoxelSavedList } from "./boxel/BoxelSavedList";
import { BoxelHistoryList } from "./boxel/BoxelHistoryList";
import { BoxelCutAsk, BoxelLookupLine, BoxelSummary } from "./boxel/BoxelMainNotes";
import { BoxelFilterBar } from "./boxel/BoxelFilterBar";
import { boxelSources } from "./boxel/boxelSources";
import { useBoxelHistory } from "./boxel/useBoxelHistory";
import { openBoxelRow } from "./boxel/boxelOpen";
import { usePresence } from "./ui/usePresence";
import { copyText as writeClipboard } from "./copyText";
import { X } from "lucide-react";
import { EmptyState } from "./ui/EmptyState";

/*
  The labels and helpers and the table's columns live in boxel/ since the audit of 2026-10-22; the
  window-width check is ui/Menu's useMediaQuery (this file had its own copy). The screen's header field, side
  menu lists, notes, search row, History paging and summary counts are in boxel/ too (1.4.4 refactor).
*/

export function BoxelScreen({
  onClose,
  currentSystem,
  dScan = null,
  revision = 0,
  copied: lastCopied = null,
}: {
  onClose: () => void;
  currentSystem: string | null;
  /** The main screen's D-Scan line: the system on screen shows exactly these figures. */
  dScan?: { systemName: string; found: number; total: number } | null;
  /** Snapshot `boxelsRevision`: a route, a target, a run or a copy changed what the lists show. */
  revision?: number;
  /** What a jump or a boxel key last put on the clipboard. */
  copied?: { name: string; at: string; run: boolean } | null;
}) {
  const dialogRef = useModal<HTMLDivElement>(true, onClose);
  const screenRole = useScreenRole();
  const toast = useToast();
  const here = currentSystem ? parseBoxel(currentSystem) : null;

  const [saved, setSaved] = useState<SavedBoxelDTO[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  /** "Copy after each jump" (server/savedBoxels.ts); null until the list has been read. */
  const [autoCopy, setAutoCopy] = useState<boolean | null>(null);
  /** The probe text just copied, for the chip's "copied" look. */
  const [copied, setCopied] = useState<string | null>(null);
  useEffect(() => {
    if (!copied) return;
    const t = setTimeout(() => setCopied(null), 1400);
    return () => clearTimeout(t);
  }, [copied]);
  const copyText = (text: string) =>
    void writeClipboard(text).then(
      () => setCopied(text),
      () => setCopied(null),
    );
  /** The ticked boxels; null until he ticks anything (then: the current boxel, else the newest). */
  const [included, setIncluded] = usePersistedState<string[] | null>("boxel.included", null, isIncluded);
  const [sideQuery, setSideQuery] = useState("");
  // "Add a boxel: paste any system of it" (review P1): the one field of the top row.
  const [addInput, setAddInput] = useState("");
  /*
    The side menu's three lists (owner, 2026-10-05: "Sidebar can get quite large … a button switch
    between saved, fully explored and history on the top").
  */
  const [sideTab, setSideTab] = usePersistedState<SideTab>(
    "boxel.sideTab",
    "saved",
    oneOf("saved", "explored", "history"),
  );
  const showPrevious = sideTab === "history";
  // The side menu folds away to the left (owner, 2026-10-05: "< and > arrows … animated drawer").
  const [sideOpen, setSideOpen] = usePersistedState("boxel.sideOpen", true, isBool);
  // The [?] beside the close button: the mass code tables (owner, 2026-10-05).
  const [helpOpen, setHelpOpen] = usePersistedState("boxel.helpOpen", false, isBool);
  const massHelp = usePresence(helpOpen);
  const [prevDays, setPrevDays] = usePersistedState("boxel.previousDays", 30, isNum);
  const [previous, setPrevious] = useState<PreviousBoxelDTO[] | null>(null);
  /** History's total for the range and search, and whether a page is on its way. */
  const [prevTotal, setPrevTotal] = useState<number | null>(null);
  const [prevLoading, setPrevLoading] = useState(false);
  const prevGen = useRef(0);
  const prevMore = useRef<HTMLDivElement | null>(null);
  const [lookup, setLookup] = useState<BoxelLookupStatus | null>(null);
  const [cutAsk, setCutAsk] = useState<{ id: string; n: number } | null>(null);
  const [table, setTable] = useState<BoxelTableDTO | null>(null);
  // The boxels the table on screen belongs to: other boxels ticked, it is old until theirs lands.
  const [tableFor, setTableFor] = useState("");
  const [sort, setSort] = useState<{ key: string; dir: 1 | -1 }>({ key: "n", dir: 1 });
  const [filterKind, setFilterKind] = usePersistedState<BoxelFilterKind>(
    "boxel.filterKind",
    "body",
    oneOf("system", "body", "star", "species"),
  );
  const [filterQuery, setFilterQuery] = useState("");
  const [notFlownOnly, setNotFlownOnly] = usePersistedState("boxel.notFlownOnly", false, isBool);
  const [unloggedOnly, setUnloggedOnly] = usePersistedState("boxel.unloggedOnly", false, isBool);
  // The optional Birth mass and Age columns (owner 2026-12-01): off unless switched on.
  const [diceColumns, setDiceColumns] = usePersistedState("boxel.diceColumns", false, isBool);

  const call = useCallback(async (init?: RequestInit, path = "/api/boxels") => {
    try {
      const r = await fetch(path, init);
      const j = (await r.json()) as {
        items?: SavedBoxelDTO[];
        id?: string;
        error?: string;
        autoCopyNext?: boolean;
      };
      if (j.items) setSaved(j.items);
      if (typeof j.autoCopyNext === "boolean") setAutoCopy(j.autoCopyNext);
      setError(r.ok ? null : (j.error ?? r.statusText));
      return r.ok ? j : null;
    } catch {
      setError("The app's server could not be reached.");
      return null;
    }
  }, []);

  /*
    Behind other tabs (review 2026-11-10 F4) a change only marks the screen stale: every FSS scan and jump re-read the
    list and the whole table of a Boxels tab nobody was looking at. It reads once when its tab comes to the front.
  */
  const inFront = useTabInFront();
  const inFrontNow = useRef(inFront);
  inFrontNow.current = inFront;
  const staleBehind = useRef(false);
  const callWhenInFront = useCallback(() => {
    if (inFrontNow.current) void call();
    else staleBehind.current = true;
  }, [call]);
  useEffect(() => {
    if (!inFront || !staleBehind.current) return;
    staleBehind.current = false;
    void call();
  }, [inFront, call]);

  // After every jump, route, target, copy or run change: the side menu and the table read again.
  useEffect(() => callWhenInFront(), [currentSystem, revision, callWhenInFront]);

  const ids = useMemo(() => {
    if (!saved) return [];
    const known = new Set(saved.map((b) => b.id));
    if (included) return included.filter((id) => known.has(id));
    const first = saved.find((b) => b.current) ?? saved[0];
    return first ? [first.id] : [];
  }, [saved, included]);
  const idsKey = ids.join(",");

  const idsNow = useRef(idsKey);
  idsNow.current = idsKey;
  const loadTable = useCallback(() => {
    if (!idsKey) {
      setTable(null);
      setTableFor("");
      return;
    }
    void fetch(`/api/boxels/table?ids=${encodeURIComponent(idsKey)}`)
      .then(async (r) => {
        const j = (await r.json()) as BoxelTableDTO & { error?: string };
        if (!r.ok) throw new Error(j.error ?? r.statusText);
        // A slow answer for boxels no longer ticked must not replace the newer one.
        if (idsKey !== idsNow.current) return;
        setTable(j);
        setTableFor(idsKey);
      })
      .catch((e: unknown) => {
        if (idsKey !== idsNow.current) return;
        setError(e instanceof Error ? e.message : String(e));
        setTableFor(idsKey);
      });
  }, [idsKey]);
  // Other boxels ticked and theirs not in yet (a re-read after a jump keeps the same boxels: no sign).
  const tableStale = !!table && tableFor !== idsKey;

  useEffect(loadTable, [loadTable, saved]);
  // Every scan on the main screen re-reads the table (notables, biology) and the side menu's counts.
  const scanKey = dScan ? `${dScan.systemName}|${dScan.found}|${dScan.total}` : "";
  const firstScan = useRef(true);
  useEffect(() => {
    if (firstScan.current) {
      firstScan.current = false;
      return;
    }
    callWhenInFront();
  }, [scanKey, callWhenInFront]);

  /*
    Look up (plan Q1): the boxel's systems from Spansh, pages five seconds apart. Polled while it
    runs; the table is read again as it goes and when it ends.
  */
  const lookupCall = useCallback(async (init?: RequestInit, path = "/api/boxels/lookup") => {
    try {
      const r = await fetch(path, init);
      const j = (await r.json()) as { status?: BoxelLookupStatus | null; error?: string };
      setLookup(j.status ?? null);
      if (!r.ok && j.error) setError(j.error);
    } catch {
      /* the next poll */
    }
  }, []);
  useEffect(() => void lookupCall(), [lookupCall]);
  const running = !!lookup?.running;
  useEffect(() => {
    if (!running) return;
    const t = setInterval(() => {
      void lookupCall();
      loadTable();
    }, 2_500);
    return () => {
      clearInterval(t);
      // The side menu too: a look-up that found systems past the end has extended the boxel.
      void call();
      loadTable();
    };
  }, [running, lookupCall, loadTable, call]);
  const lookUpBoxel = (b: SavedBoxelDTO) =>
    void lookupCall({ method: "POST" }, `/api/boxels/${encodeURIComponent(b.id)}/lookup`);

  const tick = (id: string, on: boolean) => {
    const set = new Set(ids);
    if (on) set.add(id);
    else set.delete(id);
    setIncluded([...set]);
  };
  const only = (id: string) => setIncluded([id]);

  /*
    Save a boxel by any of its systems, flown or not (the name alone says the boxel, owner 2026-10-05), to the highest
    system anyone recorded, or to `end` (a saved boxel's own row sets it: review P1), and tick it.
  */
  const addBoxel = (system: string, end: number | null = null) => {
    void call({
      method: "POST",
      headers: json,
      body: JSON.stringify({ system, end }),
    }).then((j) => {
      if (!j?.id) return;
      setAddInput("");
      if (!ids.includes(j.id)) setIncluded([j.id, ...ids]);
    });
  };
  // What Add saves: the system pasted, else (the field empty) the boxel you are in.
  const typed = parseBoxel(addInput.trim());
  const addTarget = typed ? addInput.trim() : !addInput.trim() && here ? currentSystem : null;
  const addWhat = typed ?? (addTarget ? here : null);

  const { loadPrevious, prevHasMore } = useBoxelHistory({
    showPrevious,
    sideQuery,
    prevDays,
    previous,
    setPrevious,
    prevTotal,
    setPrevTotal,
    prevLoading,
    setPrevLoading,
    prevGen,
    prevMore,
    inFront,
    inFrontNow,
    saved,
    currentSystem,
  });
  const keep = (p: PreviousBoxelDTO) =>
    void call({
      method: "POST",
      headers: json,
      body: JSON.stringify({ system: p.lastSystem, end: null }),
    }).then((j) => {
      if (j?.id && !ids.includes(j.id)) setIncluded([j.id, ...ids]);
    });

  const patch = (id: string, body: Record<string, unknown>) =>
    call(
      { method: "PATCH", headers: json, body: JSON.stringify(body) },
      `/api/boxels/${encodeURIComponent(id)}`,
    );
  const remove = (id: string) => {
    void call({ method: "DELETE" }, `/api/boxels/${encodeURIComponent(id)}`).then(() =>
      setIncluded(ids.filter((x) => x !== id)),
    );
  };

  // Open: in EDEXO from the journals, else looked up on Spansh first (boxel/boxelOpen.ts).
  const openRow = (r: BoxelTableRowDTO) => openBoxelRow(r, onClose, toast);

  const byId = useMemo(() => new Map((saved ?? []).map((b) => [b.id, b])), [saved]);
  const orders = useMemo(() => new Map((table?.boxels ?? []).flatMap((b) => (b.order ? [[b.id, b.order] as const] : []))), [table]);
  const looked = useMemo(() => new Map((table?.lookups ?? []).map((l) => [l.boxelId, l])), [table]);
  /*
    The highest system per boxel known to exist: a cut (×) is offered only after it, since the boxel always
    lists as far as he has flown (owner, 2026-10-05), as far as a route he plotted goes, and as far as a Spansh
    look-up found (review 2026-11-05: a cut below those came straight back).
  */
  const knownMax = useMemo(() => {
    const m = new Map<string, number>();
    for (const r of table?.rows ?? [])
      if (r.flown || r.onRoute || r.from === "lookup" || r.from === "route") m.set(r.boxelId, Math.max(m.get(r.boxelId) ?? -1, r.n));
    return m;
  }, [table]);
  const order = useMemo(() => new Map(ids.map((id, i) => [id, i])), [ids]);
  const columns = useMemo<Column<BoxelTableRowDTO>[]>(
    () => boxelColumns({ byId, orders, order, knownMax, openRow, patch, setCutAsk, closePopup: onClose }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [byId, orders, order, knownMax],
  );
  // A phone gets cards, titled by the system (owner, 2026-10-05: the redo works on a phone too).
  const narrow = useMediaQuery("(max-width: 760px)");
  const shownColumns = useMemo(() => {
    const cols = diceColumns ? columns : columns.filter((c) => c.key !== "birthMass" && c.key !== "agePath");
    return narrow ? [cols[1]!, cols[0]!, ...cols.slice(2)] : cols;
  }, [narrow, columns, diceColumns]);

  const sideShown = useMemo(() => {
    const q = sideQuery.trim();
    const mine = (saved ?? []).filter((b) => (sideTab === "explored") === boxelDone(b));
    if (!q) return mine;
    return mine.filter((b) => fuzzyRankAny([b.boxel, b.sector, b.lastSystem], q) != null);
  }, [saved, sideQuery, sideTab]);
  const exploredCount = (saved ?? []).filter(boxelDone).length;

  const ticked = ids.map((id) => byId.get(id)).filter((b): b is SavedBoxelDTO => !!b);
  const lead = ticked.find((b) => b.current) ?? ticked[0] ?? null;
  const planned = table?.boxels.find((b) => b.id === lead?.id && b.order) ?? null;
  /*
    The system on the main screen reads its D-Scan line as it stands (owner, 2026-10-05: "it stays at
    5/24 … it should get the same data as the main screen"): the server has no system map for it.
  */
  /*
    By its figures, not the object: every snapshot (about once a second) brings a new dScan object, and
    keyed on that the whole table was rebuilt, filtered, sorted and drawn again each time — a quarter
    of a second for one 1,867-system boxel, the "unresponsive" Boxels screen (owner, 2026-10-06).
  */
  const dScanName = dScan?.systemName.toLowerCase() ?? null;
  const dScanFound = dScan?.found ?? 0;
  const dScanTotal = dScan?.total ?? 0;
  const allRows = useMemo(() => {
    const rows = table?.rows ?? [];
    if (dScanName == null) return rows;
    return rows.map((r) =>
      r.flown && r.name.toLowerCase() === dScanName
        ? { ...r, bodies: { scanned: dScanFound, total: dScanTotal } }
        : r,
    );
  }, [table, dScanName, dScanFound, dScanTotal]);
  const rows = useMemo(() => {
    const keep = boxelRowFilter(filterKind, filterQuery);
    return allRows.filter(
      (r) => keep(r) && (!notFlownOnly || (!r.flown && !r.skipped && !r.catalogue)) && (!unloggedOnly || nobodyLogged(r)),
    );
  }, [allRows, filterKind, filterQuery, notFlownOnly, unloggedOnly]);
  const suggestions = useMemo(() => boxelFilterSuggestions(filterKind, allRows), [filterKind, allRows]);
  /** The summary's counts: flown, skipped, and known from elsewhere (the split for its tooltip). */
  const sources = useMemo(() => boxelSources(allRows), [allRows]);
  /*
    The same element while its inputs stand, so a snapshot that changes nothing in the table (one comes
    about every second in game) does not draw its rows again (owner, 2026-10-06).
  */
  const emptyText = table ? (allRows.length ? "No systems match." : "No systems.") : "Reading…";
  const tableEl = useMemo(
    () => (
      <Table
        rows={rows}
        columns={shownColumns}
        layout={narrow ? "cards" : "list"}
        sort={sort}
        onSort={(key) =>
          setSort((s) => (s.key === key ? { key, dir: s.dir === 1 ? -1 : 1 } : { key, dir: 1 }))
        }
        rowKey={(r) => `${r.boxelId}:${r.n}`}
        csvName="boxels"
        empty={emptyText}
        resetKey={`${idsKey}|${filterKind}|${filterQuery}|${notFlownOnly}|${unloggedOnly}`}
      />
    ),
    [rows, shownColumns, narrow, sort, emptyText, idsKey, filterKind, filterQuery, notFlownOnly, unloggedOnly],
  );

  return (
    // In the backdrop only so the header's own layout rule (`.top > :not(.modal-backdrop)`) leaves it be.
    <div className="modal-backdrop" role="presentation">
      <div ref={dialogRef} className="boxel-screen" {...screenRole} aria-label="Boxels">
        <header className="modal-head boxel-screen__head">
          <h3 className="boxel-screen__title">Boxels</h3>
          {/* The one field: any system of a boxel adds it (boxel/BoxelAddForm.tsx). */}
          <BoxelAddForm
            addInput={addInput}
            setAddInput={setAddInput}
            addTarget={addTarget}
            addWhat={addWhat}
            typed={!!typed}
            addBoxel={addBoxel}
          />
          <button
            type="button"
            className={`fold-help-btn boxel-help-btn${helpOpen ? " fold-help-btn--on" : ""}`}
            onClick={() => setHelpOpen(!helpOpen)}
            aria-expanded={helpOpen}
            title={helpOpen ? "Hide the help" : "How the predictions work, and what the mass codes hold"}
          >
            ?
          </button>
          <button type="button" className="modal-close" onClick={() => withTransition(onClose)} aria-label="Close">
            <X size={18} strokeWidth={2} aria-hidden="true" />
          </button>
        </header>
        {massHelp.mounted ? <BoxelMassCodeHelp closing={massHelp.closing} /> : null}
        <BoxelLookingFor here={here} onSave={addBoxel} />

        <div className={`boxel-screen__body${sideOpen ? "" : " boxel-screen__body--folded"}`}>
          <aside
            className="boxel-side"
            aria-label="Your boxels"
            inert={!sideOpen}
            // History's next page when scrolled near its end (the observer below does the same).
            onScroll={(ev) => {
              const el = ev.currentTarget;
              if (
                showPrevious &&
                prevHasMore &&
                !prevLoading &&
                el.scrollTop + el.clientHeight >= el.scrollHeight - 160
              )
                loadPrevious(false);
            }}
          >
            <BoxelSideTabs
              sideTab={sideTab}
              setSideTab={setSideTab}
              saved={saved}
              exploredCount={exploredCount}
              showPrevious={showPrevious}
              prevTotal={prevTotal}
            />
            <input
              type="search"
              className="my-exo-search-input boxel-side__search"
              placeholder={showPrevious ? "Search the boxels you flew through…" : "Search your boxels…"}
              value={sideQuery}
              onChange={(ev) => setSideQuery(ev.target.value)}
            />
            {showPrevious ? (
              <BoxelHistoryList
                prevDays={prevDays}
                setPrevDays={setPrevDays}
                previous={previous}
                prevTotal={prevTotal}
                prevHasMore={prevHasMore}
                prevLoading={prevLoading}
                prevMore={prevMore}
                keep={keep}
              />
            ) : (
              <BoxelSavedList
                saved={saved}
                sideShown={sideShown}
                sideTab={sideTab}
                sideQuery={sideQuery}
                ids={ids}
                tick={tick}
                only={only}
                looked={looked}
                running={running}
                copied={copied}
                copyText={copyText}
                lookUpBoxel={lookUpBoxel}
                patch={patch}
                addBoxel={addBoxel}
                remove={remove}
              />
            )}
          </aside>
          <button
            type="button"
            className="boxel-drawer"
            aria-expanded={sideOpen}
            aria-label={sideOpen ? "Hide your boxels" : "Show your boxels"}
            title={sideOpen ? "Hide the side menu" : "Show the side menu"}
            onClick={() => setSideOpen(!sideOpen)}
          >
            <span aria-hidden>{sideOpen ? "‹" : "›"}</span>
          </button>

          <main className="boxel-main">
            {error ? <EmptyState tone="error">{error}</EmptyState> : null}
            {ticked.length ? <BoxelSummary ticked={ticked} sources={sources} rowCount={allRows.length} /> : null}
            {lead ? (
              <BoxelFlyingStrip
                lead={lead}
                several={ticked.length > 1}
                run={(saved ?? []).find((b) => b.run) ?? null}
                lastCopied={lastCopied}
                autoCopy={autoCopy}
                onAutoCopy={(on) =>
                  void call({ method: "POST", headers: json, body: JSON.stringify({ autoCopyNext: on }) }, "/api/boxels/options")
                }
                onPatch={(id, body) => void patch(id, body)}
              />
            ) : null}
            {lead?.shortest && planned ? <BoxelOrderLine b={planned} /> : null}
            {table?.starChecks?.length ? <BoxelStarCheckLine checks={table.starChecks} byId={byId} /> : null}
            {table?.bodyChecks?.length ? <BoxelBodyCheckLine checks={table.bodyChecks} byId={byId} /> : null}
            {lookup && (lookup.running || lookup.note) ? (
              <BoxelLookupLine lookup={lookup} onStop={() => void lookupCall({ method: "DELETE" })} />
            ) : null}
            {table?.common.length ? (
              <p className="boxel-common">
                <span className="dim">Recorded most: </span>
                {table.common.map((c) => (
                  <span key={c.name} className="bm-tag">
                    {c.name} · {c.systems}
                  </span>
                ))}
              </p>
            ) : null}
            {table?.noIndex ? (
              <p className="dim tiny">No galaxy index on this machine: only your own journals were read.</p>
            ) : null}
            {cutAsk ? <BoxelCutAsk cutAsk={cutAsk} byId={byId} setCutAsk={setCutAsk} patch={patch} /> : null}
            {ticked.length ? (
              <BoxelFilterBar
                filterKind={filterKind}
                setFilterKind={setFilterKind}
                filterQuery={filterQuery}
                setFilterQuery={setFilterQuery}
                suggestions={suggestions}
                notFlownOnly={notFlownOnly}
                setNotFlownOnly={setNotFlownOnly}
                unloggedOnly={unloggedOnly}
                setUnloggedOnly={setUnloggedOnly}
                diceColumns={diceColumns}
                setDiceColumns={setDiceColumns}
                shownCount={rows.length}
                allCount={allRows.length}
              />
            ) : null}
            {!saved && !error ? (
              <LoadingNote label="Reading your boxels…" />
            ) : ticked.length && !table && !error ? (
              <LoadingNote
                label="Reading the systems in this boxel…"
                detail="Every system in it, with the galaxy index and what your journals know of each."
              />
            ) : ticked.length ? (
              <>
                <RefreshBar active={tableStale} />
                <div className={`boxel-table-slot${tableStale ? " is-refreshing" : ""}`} aria-busy={tableStale}>
                  {tableEl}
                </div>
              </>
            ) : saved?.length ? (
              <EmptyState>Tick a boxel in the side menu to list its systems.</EmptyState>
            ) : null}
          </main>
        </div>
      </div>
    </div>
  );
}
