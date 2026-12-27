/**
 * My exobiology: the finds table and the discoveries views. Split out of AppModals.tsx (code review D, 2026-09-27).
 */
import { tabListKeyDown } from "./ui/Tabs";
import { withTransition } from "./motion";
import { showPickedSystem } from "./tabs/tabStore";
import { usePersistedState } from "./usePersistedState";
import { footConfirmationLabel } from "@shared/footConfirmationLabel";
import { CopySystemButton } from "./CopySystemButton";
import { ShowOnMapButton } from "./ShowOnMapButton";
import {
  Column,
  DiscoveriesLayout,
  DiscoveriesTab,
  DiscoveriesTables,
  PAGE,
  Table,
} from "./DiscoveriesTables";
import { fuzzyRankAny } from "./fuzzyMatch";
import { ScrollArea } from "./ui/ScrollArea";
import { InfoPopover } from "./ui/Tooltip";
import { ModalHead } from "./ui/ModalHead";
import { useModal, useScreenRole } from "./ui/useModal";
import { LoadingNote, RefreshBar } from "./ui/Loading";
import type { DiscoveriesDTO, OwnFindEntry, SystemMetalsDTO } from "@shared/types";
import { readableAtmosphereType } from "@shared/atmosphereLabel";
import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { EmptyState } from "./ui/EmptyState";

/**
 * Every species the commander has found on a body, on foot or with the composition scanner.
 *
 * **The search (A1).** This opened with a line explaining where the records come from — a mechanism
 * described to somebody who has already opened the panel and therefore already trusts it. The owner
 * has 373 entries in here and wanted the one thing he comes for: find the body, the system, or every
 * time he has seen a genus. So the line is behind the ⓘ and its space is the search.
 *
 * Filtering, not re-ranking. {@link fuzzyRankAny} returns a rank and it is tempting to sort by it,
 * but the list's spine is time — newest first — and a query that reshuffles the order costs more
 * than a slightly better first row wins. A match is kept where it was.
 */
type DiscoveriesView = "species" | DiscoveriesTab;

/*
  The last tab and view, remembered per viewer (owner, 2026-09-25). A view preference, so browser
  storage is the right home: it never has to reach another device. Guarded, because storage can be
  missing or refuse (private window, blocked site data) and the panel must open regardless.
*/
const DISCOVERIES_PREF_KEY = "edexo.myDiscoveries";
const DISCOVERIES_VIEWS: DiscoveriesView[] = ["species", "systems", "bodies", "stars"];

function readDiscoveriesPref(): { view: DiscoveriesView; layout: DiscoveriesLayout } {
  try {
    const j = JSON.parse(localStorage.getItem(DISCOVERIES_PREF_KEY) ?? "{}") as Record<string, unknown>;
    const view = DISCOVERIES_VIEWS.includes(j.view as DiscoveriesView)
      ? (j.view as DiscoveriesView)
      : "species";
    const layout: DiscoveriesLayout = j.layout === "cards" ? "cards" : "list";
    return { view, layout };
  } catch {
    return { view: "species", layout: "list" };
  }
}

function writeDiscoveriesPref(pref: { view: DiscoveriesView; layout: DiscoveriesLayout }): void {
  try {
    localStorage.setItem(DISCOVERIES_PREF_KEY, JSON.stringify(pref));
  } catch {
    /* no storage: the choice lasts until the panel closes */
  }
}

const temperatures = (e: OwnFindEntry): string =>
  e.tempBandMinK != null && e.tempBandMaxK != null ? `${e.tempBandMinK.toFixed(0)} · ${e.tempBandMaxK.toFixed(0)}` : "—";

/** The Exobiology tab as a list — the same records as the cards, one row each. */
function exobiologyColumns(
  onNavigateEntry: ((e: OwnFindEntry) => void) | undefined,
  onClose: () => void,
): Column<OwnFindEntry>[] {
  const species = (e: OwnFindEntry) =>
    e.variantLocalised || [e.genusLocalised, e.speciesLocalised].filter(Boolean).join(" ") || "—";
  return [
    {
      key: "body",
      label: "Body",
      value: (e) => e.bodyName,
      render: (e) => (
        <>
          {onNavigateEntry ? (
            <button
              type="button"
              className="disc-link"
              title="Show this system in the app (journal view)"
              onClick={() => {
                onNavigateEntry(e);
                showPickedSystem(onClose);
              }}
            >
              {e.bodyName}
            </button>
          ) : (
            e.bodyName
          )}
          <CopySystemButton system={e.starSystem} />
          <ShowOnMapButton system={e.starSystem} addr={e.systemAddress} body={e.bodyName} source="From your exobiology" closePopup={onClose} />
        </>
      ),
    },
    {
      key: "system",
      label: "System",
      value: (e) => e.starSystem ?? null,
      render: (e) => (
        <>
          {e.starSystem || "—"}
          <CopySystemButton system={e.starSystem} />
        </>
      ),
    },
    { key: "species", label: "Species", value: species, render: species },
    {
      key: "from",
      label: "From",
      value: (e) => e.confirmationSource ?? null,
      render: (e) => footConfirmationLabel(e.confirmationSource),
    },
    { key: "planet", label: "Planet", value: (e) => e.planetClass || null, render: (e) => e.planetClass || "—" },
    {
      key: "atmo",
      label: "Atmosphere",
      value: (e) => readableAtmosphereType(e.atmosphereNorm) || null,
      render: (e) => readableAtmosphereType(e.atmosphereNorm) || "—",
    },
    {
      key: "temp",
      label: "Temperature (K)",
      numeric: true,
      value: (e) => e.tempBandMinK,
      render: temperatures,
    },
    {
      key: "when",
      label: "Recorded",
      value: (e) => e.recordedAt,
      render: (e) => e.recordedAt.slice(0, 19).replace("T", " "),
    },
  ];
}

/** Memo: open over the app, which re-renders on every push. */
export const MyExobiologyModal = memo(function MyExobiologyModal({
  entries,
  rebuilding = false,
  onClose,
  onNavigateEntry,
  onNavigateSystem,
}: {
  entries: OwnFindEntry[];
  /** Every log is being read again beside the app (after an update). */
  rebuilding?: boolean;
  onClose: () => void;
  onNavigateEntry?: (e: OwnFindEntry) => void;
  onNavigateSystem?: (systemAddress: number, bodyKey?: string) => void;
}) {
  /*
    The other three tabs are fetched, not pushed.

    ~14,000 scanned bodies would be on every websocket tick to serve a panel that is shut almost all
    of the time, so `/api/discoveries` builds them when a tab is first opened and they are kept for
    as long as the dialog is. As a tab of the app it can stay open all day, so "Refresh" asks for the
    list again, the old one staying on screen meanwhile.

    One list per tab: all three were 31.5 MB on every open for a commander with 37,773 bodies, the
    bodies 23.4 MB of it; the Systems or Stars tab fetches 3-4 MB.
  */
  const [view, setViewState] = useState<DiscoveriesView>(() => readDiscoveriesPref().view);
  const [layout, setLayoutState] = useState<DiscoveriesLayout>(() => readDiscoveriesPref().layout);
  const setView = (v: DiscoveriesView) => {
    setViewState(v);
    writeDiscoveriesPref({ view: v, layout });
  };
  const setLayout = (l: DiscoveriesLayout) => {
    setLayoutState(l);
    writeDiscoveriesPref({ view, layout: l });
  };
  const [exoSort, setExoSort] = usePersistedState<{ key: string; dir: 1 | -1 }>(
    "discoveries.exoSort",
    { key: "when", dir: -1 },
    (v): v is { key: string; dir: 1 | -1 } =>
      !!v &&
      typeof v === "object" &&
      typeof (v as { key?: unknown }).key === "string" &&
      ((v as { dir?: unknown }).dir === 1 || (v as { dir?: unknown }).dir === -1),
  );
  // A system, body or star row: the app shows it, Main to the front (the pop-up stays, as it always did).
  const navigateSystem = useMemo(
    () =>
      onNavigateSystem
        ? (systemAddress: number, bodyKey?: string) => {
            onNavigateSystem(systemAddress, bodyKey);
            showPickedSystem();
          }
        : undefined,
    [onNavigateSystem],
  );
  const exoColumns = useMemo(() => exobiologyColumns(onNavigateEntry, onClose), [onNavigateEntry, onClose]);
  const [discoveries, setDiscoveries] = useState<DiscoveriesDTO | null>(null);
  /** When each list was built; a list without one has not been read (or is out of date since another was refreshed). */
  const [builtAt, setBuiltAt] = useState<Partial<Record<DiscoveriesTab, string>>>({});
  const [listErrors, setListErrors] = useState<Partial<Record<DiscoveriesTab, string>>>({});
  const [reading, setReading] = useState<ReadonlySet<DiscoveriesTab>>(() => new Set());
  // A list asked for is kept when it arrives even if the tab changed meanwhile (it is keyed by list), and not asked
  // for twice: leaving a tab mid-fetch and coming back fetched the 23 MB Bodies list again.
  const inFlight = useRef(new Set<DiscoveriesTab>());
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  /*
    The Systems list's metallicity and helium come after it: the first time they take a few seconds to read. Left out
    without a word when they cannot be read; "Refresh" asks again.
  */
  const [metals, setMetals] = useState<SystemMetalsDTO["systems"] | null>(null);
  const [metalsReading, setMetalsReading] = useState(false);
  const metalsInFlight = useRef(false);
  const readMetals = useCallback(async () => {
    if (metalsInFlight.current) return;
    metalsInFlight.current = true;
    setMetalsReading(true);
    try {
      const r = await fetch("/api/discoveries/metals");
      const j = r.ok ? ((await r.json()) as SystemMetalsDTO) : null;
      if (j?.systems && mounted.current) setMetals(j.systems);
    } catch {
      /* the columns stay as they were */
    }
    metalsInFlight.current = false;
    if (mounted.current) setMetalsReading(false);
  }, []);
  const listed = useMemo(
    () =>
      discoveries && metals
        ? { ...discoveries, systems: discoveries.systems.map((r) => (metals[r.systemAddress] ? { ...r, ...metals[r.systemAddress] } : r)) }
        : discoveries,
    [discoveries, metals],
  );
  const readList = useCallback(async (list: DiscoveriesTab) => {
    if (inFlight.current.has(list)) return;
    inFlight.current.add(list);
    setReading(new Set(inFlight.current));
    let error: string | undefined;
    try {
      const r = await fetch(`/api/discoveries?list=${list}`);
      if (!r.ok) throw new Error(r.statusText || `HTTP ${r.status}`);
      const j = (await r.json()) as DiscoveriesDTO;
      if (!mounted.current) return;
      setDiscoveries((prev) => ({
        ...(prev ?? { generatedAt: j.generatedAt, systems: [], bodies: [], stars: [] }),
        generatedAt: j.generatedAt,
        [list]: j[list],
      }));
      setBuiltAt((prev) => ({ ...prev, [list]: j.generatedAt }));
      if (list === "systems") void readMetals();
    } catch (e) {
      error = e instanceof Error ? e.message : "Could not read your journals.";
    } finally {
      inFlight.current.delete(list);
    }
    if (!mounted.current) return;
    setReading(new Set(inFlight.current));
    setListErrors((prev) => ({ ...prev, [list]: error }));
  }, [readMetals]);
  // A failed read waits for "Try again": asking by itself would repeat a 23 MB request against a server in trouble.
  useEffect(() => {
    if (view !== "species" && !builtAt[view] && !listErrors[view]) void readList(view);
  }, [view, builtAt, listErrors, readList]);
  /** This list now; the other two when their tab is next opened. */
  const refresh = () => {
    setListErrors({});
    if (view === "species") return setBuiltAt({});
    const kept = view;
    setBuiltAt((prev) => (prev[kept] ? { [kept]: prev[kept] } : {}));
    void readList(kept);
  };
  // The logs are read again: what is listed is from before.
  const refreshNow = useRef(refresh);
  refreshNow.current = refresh;
  const wasRebuilding = useRef(rebuilding);
  useEffect(() => {
    if (wasRebuilding.current && !rebuilding) refreshNow.current();
    wasRebuilding.current = rebuilding;
  }, [rebuilding]);
  /*
    `useModal` focuses the first focusable in the dialog, which is the close button — right for
    every other dialog in the app, wrong for one whose whole purpose is now a search box. So it
    hands over initial focus and the input claims it. The focus trap and focus restore are
    untouched; a plain `autoFocus` attribute would not work here, because the hook's effect runs
    after React applies it and would take the focus straight back.
  */
  const dialogRef = useModal<HTMLDivElement>(true, onClose, { autoFocus: false });
  const screenRole = useScreenRole();
  const searchRef = useRef<HTMLInputElement | null>(null);
  const [query, setQuery] = useState("");
  useEffect(() => {
    (searchRef.current ?? dialogRef.current)?.focus({ preventScroll: true });
  }, [dialogRef]);

  const shown = useMemo(() => {
    const q = query.trim();
    if (!q) return entries;
    return entries.filter(
      (e) =>
        fuzzyRankAny(
          [e.starSystem, e.bodyName, e.genusLocalised, e.speciesLocalised, e.variantLocalised, footConfirmationLabel(e.confirmationSource)],
          q,
        ) != null,
    );
  }, [entries, query]);

  return (
    <div className="modal-backdrop" role="presentation" onClick={() => withTransition(onClose)}>
      <div
        ref={dialogRef}
        tabIndex={-1}
        className="modal-panel modal-panel--my-exo"
        {...screenRole}
        aria-labelledby="my-exo-title"
        onClick={(ev) => ev.stopPropagation()}
      >
        <ModalHead
          title="My discoveries"
          titleId="my-exo-title"
          onClose={onClose}
          helpTitle="What My discoveries shows"
          help={<MyDiscoveriesHelp />}
          tools={
            <>
              <div className="disc-tabs" role="tablist" aria-label="What to show" onKeyDown={(ev) => tabListKeyDown(ev, { follow: true })}>
                {(
                  [
                    ["species", "Exobiology"],
                    ["systems", "Systems"],
                    ["bodies", "Bodies"],
                    ["stars", "Stars"],
                  ] as const
                ).map(([k, label]) => (
                  <button
                    key={k}
                    type="button"
                    role="tab"
                    aria-selected={view === k}
                    tabIndex={view === k ? 0 : -1}
                    className={`disc-tab${view === k ? " disc-tab--on" : ""}`}
                    onClick={() => setView(k)}
                  >
                    {label}
                  </button>
                ))}
              </div>
              {view !== "species" && builtAt[view] ? (
                <button
                  type="button"
                  className="btn-top-neutral ui-btn ui-btn--secondary ui-btn--sm"
                  disabled={reading.has(view)}
                  title={`This list was read at ${new Date(builtAt[view]).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}: read it again, with what you have scanned since`}
                  onClick={refresh}
                >
                  {reading.has(view) ? "Reading…" : "Refresh"}
                </button>
              ) : null}
              {/* List by default everywhere; cards on request. */}
              <div className="disc-layout" role="group" aria-label="View">
                {(
                  [
                    ["list", "List"],
                    ["cards", "Cards"],
                  ] as const
                ).map(([k, label]) => (
                  <button
                    key={k}
                    type="button"
                    aria-pressed={layout === k}
                    className={`disc-layout__btn${layout === k ? " disc-layout__btn--on" : ""}`}
                    onClick={() => setLayout(k)}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </>
          }
        />
        <div className="modal-body modal-body--my-exo">
          {view !== "species" ? (
            <>
              {listErrors[view] && !reading.has(view) ? (
                <EmptyState tone="error">
                  This list could not be read ({listErrors[view]}).{" "}
                  <button type="button" className="fdb-chip" onClick={() => void readList(view)}>
                    Try again
                  </button>
                </EmptyState>
              ) : null}
              {listed && builtAt[view] ? (
                <>
                  <RefreshBar active={reading.has(view)} />
                  <DiscoveriesTables data={listed} metalsReading={metalsReading} tab={view} layout={layout} onNavigateSystem={navigateSystem} closePopup={onClose} />
                </>
              ) : reading.has(view) || !listErrors[view] ? (
                <LoadingNote className="disc-empty" label="Reading your journals…" detail="Every system and body you have scanned." />
              ) : null}
            </>
          ) : (
            <>
              <div className="my-exo-search">
                <input
                  ref={searchRef}
                  type="search"
                  className="my-exo-search-input"
                  value={query}
                  placeholder="Search system, planet, genus or species…"
                  aria-label="Search your finds"
                  onChange={(ev) => setQuery(ev.target.value)}
                />
                <span className="my-exo-search-count dim tiny">
                  {query.trim() ? `${shown.length} of ${entries.length}` : `${entries.length}`}
                </span>
                <InfoPopover title="My exobiology" label="Where these records come from">
                  <p>
                    From your journals: every species scanned on foot (<strong>Analysed</strong>, <strong>Sampled</strong>{" "}
                    or <strong>Logged</strong>, how far you got), and every one you named only with the composition
                    scanner (<strong>Comp scan</strong>), with the body it grows on.
                  </p>
                </InfoPopover>
              </div>
              {entries.length === 0 ? (
                <p className="dim">Nothing found yet.</p>
              ) : shown.length === 0 ? (
                <p className="dim">Nothing here matches “{query.trim()}”.</p>
              ) : layout === "list" ? (
                <Table
                  rows={shown}
                  columns={exoColumns}
                  sort={exoSort}
                  onSort={(key) =>
                    setExoSort((s) =>
                      s.key === key ? { key, dir: (s.dir === 1 ? -1 : 1) as 1 | -1 } : { key, dir: -1 },
                    )
                  }
                  rowKey={(e) => e.id}
                  csvName="exobiology found"
                  empty="Nothing found yet."
                  resetKey={query}
                />
              ) : (
                <ScrollArea className="my-exo-card-scroll" resetKey={query}>
                  {/* Capped like the list (UI review P6): every card for a long history was thousands of elements. */}
                  <ul className="my-exo-card-list">
                    {shown.slice(0, PAGE).map((e) => (
                      <li key={e.id} className="my-exo-card">
                        <div className="my-exo-card-top">
                          <div className="my-exo-card-loc">
                            {onNavigateEntry ? (
                              <button
                                type="button"
                                className="my-exo-nav-icon"
                                title="Show this system in the app (journal view)"
                                aria-label={`Focus journal view: ${e.starSystem ?? "system"} — ${e.bodyName}`}
                                onClick={() => {
                                  onNavigateEntry(e);
                                  showPickedSystem(onClose);
                                }}
                              >
                                <svg
                                  className="my-exo-nav-icon-svg"
                                  viewBox="0 0 16 16"
                                  width="15"
                                  height="15"
                                  aria-hidden
                                >
                                  <circle
                                    cx="8"
                                    cy="8"
                                    r="6.25"
                                    fill="none"
                                    stroke="currentColor"
                                    strokeWidth="1.35"
                                  />
                                  <path d="M8 1.5v13M1.5 8h13" stroke="currentColor" strokeWidth="1.15" />
                                  <circle cx="8" cy="8" r="1.4" fill="currentColor" />
                                </svg>
                              </button>
                            ) : null}
                            <span className="my-exo-body">{e.bodyName}</span>
                          </div>
                          <time className="my-exo-card-time tab" dateTime={e.recordedAt}>
                            {e.recordedAt.slice(0, 19).replace("T", " ")}
                          </time>
                        </div>
                        <div
                          className={`my-exo-card-sub dim tiny${onNavigateEntry ? " my-exo-card-sub--indented" : ""}`}
                        >
                          {e.starSystem || "—"}
                          <CopySystemButton system={e.starSystem} />
                          <ShowOnMapButton system={e.starSystem} addr={e.systemAddress} body={e.bodyName} source="From your exobiology" closePopup={onClose} />
                        </div>
                        <dl className="my-exo-card-facts">
                          <div className="my-exo-card-fact">
                            <dt>Species</dt>
                            <dd>
                              {e.variantLocalised ||
                                [e.genusLocalised, e.speciesLocalised].filter(Boolean).join(" ") ||
                                "—"}
                              {e.dbProbableDisagreed ? (
                                <span
                                  className="dim tiny tab"
                                  title="Top strict DB guess at record time differed"
                                >
                                  {" "}
                                  (DB note)
                                </span>
                              ) : null}
                            </dd>
                          </div>
                          <div className="my-exo-card-fact">
                            <dt>From</dt>
                            <dd>{footConfirmationLabel(e.confirmationSource)}</dd>
                          </div>
                          <div className="my-exo-card-fact">
                            <dt>Planet</dt>
                            <dd>{e.planetClass || "—"}</dd>
                          </div>
                          <div className="my-exo-card-fact">
                            <dt>Atmosphere</dt>
                            <dd>{readableAtmosphereType(e.atmosphereNorm) || "—"}</dd>
                          </div>
                          <div className="my-exo-card-fact my-exo-card-fact--wide">
                            <dt>Temperature (K)</dt>
                            <dd className="tab">
                              {temperatures(e)}
                            </dd>
                          </div>
                        </dl>
                      </li>
                    ))}
                  </ul>
                  {shown.length > PAGE ? (
                    <p className="dim tiny disc-more">
                      Showing the newest {PAGE.toLocaleString("en-US")} of {shown.length.toLocaleString("en-US")} — narrow
                      the search to bring the rest into view.
                    </p>
                  ) : null}
                </ScrollArea>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
});

/** Behind the "?" beside the × (owner, 2026-10-23). */
function MyDiscoveriesHelp() {
  return (
    <>
      <p>
        Everything you have scanned, from your own journals on this machine. <strong>Exobiology</strong> is
        every species you have found on a body, on foot or with the composition scanner; <strong>From</strong> says
        which. <strong>Systems</strong>, <strong>Bodies</strong> and{" "}
        <strong>Stars</strong> are every system, body and star your journals hold.
      </p>
      <p>
        In Systems, <strong>Metallicity</strong> is the one on the System card: it belongs to the boxel, so all its
        systems share it. <strong>Helium</strong> is what your scans of the system&apos;s gas giants read; with ≈ it
        comes from other systems of the boxel, yours or EDAstro&apos;s.
      </p>
      <p>
        Search to narrow a tab, and click a column heading to sort by it. Long lists show their first rows; narrow
        the search to reach the rest; <strong>Export CSV</strong> on the Exobiology list saves every row.{" "}
        <strong>List</strong> and <strong>Cards</strong> switch the layout, and the
        last tab and layout are remembered. <strong>Refresh</strong> reads Systems, Bodies or Stars again, with what you
        have scanned since the list was made.
      </p>
    </>
  );
}
