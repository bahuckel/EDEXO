import { lookupSourceName, primaryLookupName } from "@shared/lookupSource";
import { TabHost, TabSlot, useScreenOpen } from "./tabs/TabHost";
import { tabStore } from "./tabs/tabStore";
import type { MouseEvent as ReactMouseEvent } from "react";
import type { NotableBodyInfo } from "@shared/types";
import { isBool, oneOf, usePersistedState } from "./usePersistedState";
import { LookSwitch, SimpleLook, type CompareLook } from "./SimpleLook";
import { useWindowKey } from "./windowKeys";
import { NOTABLE_HOVER_EVENT, NOTABLE_QUICK_EVENT } from "./HeaderBar";
import { UI_COMMAND_EVENT, useLiveSnapshot } from "./useLiveSnapshot";
import { ContributePrompt } from "./ContributePrompt";
import { useToast } from "./ui/feedback";
import { arrivalTripRanks, type ArrivalTrip } from "@shared/systemTriage";
import { useCallback, Suspense, useEffect, useMemo, useRef, useState } from "react";
import { JournalBootScreen, useBootTick } from "./JournalBootScreen";
import type { EncyclopediaSpawnCompare } from "./EncyclopediaModal";
import { EliteTipRotator } from "./EliteTipRotator";
import type { AppSnapshot, BodyComputed, OwnFindEntry, UiCommand } from "@shared/types";
import { useRouteOrder } from "./scanRoute/useRouteOrder";
import { buildBodyOrbitGroups, groupTabBodiesIntoHostCards } from "./bodyTabGroups";
import { useStableBioTabOrder } from "./useStableBioTabOrder";
import {
  pickBodyTab,
  readBodySortPref,
  stepBodyTab,
  useSortedBodies,
  writeBodySortPref,
  type BodySortMode,
} from "./bodySort";
import { BodyTabStrip, TabSection } from "./BodyTabStrip";
import { BodyJumpPalette, bodyJumpItems } from "./BodyJumpPalette";
import { BodyPane } from "./BodyPane";
import { EMPTY_EXO_FILTER, exoFilterView, matchesFirst, type ExoFilter } from "@shared/exoFilter";
import { ExoFilterButton } from "./ExoFilterButton";
import { HeaderBar } from "./HeaderBar";
import { loadHeaderSnapshot, saveHeaderSnapshot } from "./headerCache";
import { CopySystemButton } from "./CopySystemButton";
import { LifelessEmblem } from "./LifelessEmblem";
import { setSnapshotStamp } from "./panelSnapshot";
import { ExoFilterDialog, ModalLoading, SystemMapModal } from "./SharedModals";
import { AppLegalFooter } from "./AppLegalFooter";
import { STREAMER_MODE } from "./streamerMode";
import { sendJson } from "./http";
import { starTypeShort } from "@shared/starTypeNames";
import { sendOrToast } from "./options/postSetting";

const BRAND_AUTHOR = "FALrenica";

/**
 * What to say for a system looked up on Spansh that shows no bio bodies (owner's test, 2026-09-26:
 * "Spansh system bodies are still not present"). The bodies are there — the system map draws them —
 * but Spansh often has no signal counts at all for a system: nobody uploaded an FSS of it. Saying
 * "FSS a world" there read as if the app had lost them.
 */
function remoteEmptyText(snap: AppSnapshot): { hed: string; sub: string } | null {
  const rv = snap.remoteView;
  if (!rv) return null;
  // Who was asked: EDEXO-API while it is online, else Spansh (owner 2026-12-10: "Lookups should show EDEXO-API").
  const asked = primaryLookupName(snap.lookups);
  if (rv.state === "loading") return { hed: `Fetching from ${asked}…`, sub: `Looking up ${rv.starSystem}.` };
  if (rv.state === "error") {
    return { hed: `${asked} could not answer`, sub: `${rv.starSystem}: ${rv.error ?? "no answer."}` };
  }
  const who = lookupSourceName(rv.source);
  const n = rv.bodyCount ?? 0;
  if (rv.signalBodyCount === 0) {
    return {
      hed: `No signal data on ${who}`,
      sub: `${who} knows ${n} ${n === 1 ? "body" : "bodies"} here, but none has a signal count — nobody has uploaded an FSS scan of this system. The bodies are on the system map; whether anything grows here stays unknown until someone scans it.`,
    };
  }
  if (rv.signalBodyCount === undefined) {
    // Fetched before the app counted signal data (the 30-day cache).
    return {
      hed: `No biology on ${who}`,
      sub: `${who} knows ${n} ${n === 1 ? "body" : "bodies"} here and reports no biological signals — either nobody has uploaded an FSS scan of this system, or nothing grows here. The bodies are on the system map.`,
    };
  }
  return {
    hed: `No biology on ${who}`,
    sub: `${who} has signal counts for ${rv.signalBodyCount} of its ${n} bodies here, and none of them is biological.`,
  };
}

/**
 * Idle state: nothing to sample yet.
 *
 * Both art panels used to carry their guidance only in `aria-label` — the one place a sighted user
 * never looks — so the app showed a picture and no instruction. The caption is real text now.
 *
 * This is also the only surface that still shows the brand lockup and the gameplay tip. They used
 * to sit in the header on every screen, costing ~84 px of viewport during play, when the moment
 * they are actually worth reading is the moment there is nothing else on screen.
 */
function BioEmptyState({ snap }: { snap: AppSnapshot }) {
  const dead = snap.fssAllBodiesFoundNoBio === true;
  const remote = remoteEmptyText(snap);
  return (
    <div className="bio-empty-wrap">
      <div
        key={`bio-empty-${snap.viewingSystemAddress ?? snap.currentSystemAddress ?? "na"}-${dead ? "dead" : "fss"}`}
        className={`panel empty${dead ? " panel-empty--dead-system" : " panel-empty--fss-required"}`}
      >
        <div className="bio-empty-caption">
          {/* Still looking: the launcher's radar scope, sweeping. Done and empty: the lifeless emblem. */}
          {dead && !remote ? <LifelessEmblem /> : <div className="bio-empty-scope" aria-hidden="true" />}
          <p className="bio-empty-caption-hed">
            {remote ? remote.hed : dead ? "System scan complete" : "No bio signals yet"}
          </p>
          {dead && !remote ? (
            <>
              <p className="bio-empty-verdict">No biological life detected</p>
              <ul className="bio-empty-readout">
                {snap.dScanBodies?.total ? (
                  <li>
                    <b>{snap.dScanBodies.total}</b> {snap.dScanBodies.total === 1 ? "body" : "bodies"} found
                  </li>
                ) : null}
                <li>
                  <b>0</b> biological signals
                </li>
                <li>
                  Status <span className="bio-empty-readout__status">Lifeless</span>
                </li>
              </ul>
            </>
          ) : null}
          <p className="bio-empty-caption-sub">
            {remote
              ? remote.sub
              : dead
                ? "Every body here has been found and none carries a biological signal. Jump on, or search a system above to browse it from your journal."
                : "FSS a world with biological signals, or DSS map one — bodies appear here on their own. You can also search a visited system above."}
          </p>
          {snap.jumpTarget && !snap.jumpTarget.arrived ? (
            <div
              className="bio-empty-next"
              title="From the journal's StartJump: the system you are jumping to and its main star class"
            >
              <span className="fact-k">Next jump</span>
              <span>
                {snap.jumpTarget.starSystem}
                <CopySystemButton system={snap.jumpTarget.starSystem} />
              </span>
              <span className="bio-empty-next-class">{starTypeShort(snap.jumpTarget.starClass)}</span>
            </div>
          ) : null}
        </div>
      </div>
      <div className="brand-hero brand-hero--idle">
        <div className="brand-top-row">
          <img src="/edexo-icon-124.webp" alt="" className="brand-app-icon" width={62} height={62} />
          <div className="brand-title-bordered">
            <div className="logo brand-lockup-title">ED EXO COMPARE</div>
            <div className="brand-byline-muted brand-lockup-byline">by CMDR {BRAND_AUTHOR}</div>
          </div>
        </div>
        <div className="brand-tip-wrap">
          <EliteTipRotator />
        </div>
      </div>
    </div>
  );
}

/** How long a load waits for the live state before it draws the kept header instead (headerCache.ts). */
const CACHED_HEADER_AFTER_MS = 150;

/** The body tab that is open, for the HUD. The streamer view follows the streamer's tab and never sets it. */
function tellBodyTab(bodyKey: string | null, auto = false): void {
  if (!STREAMER_MODE) void sendJson("/api/ui/selected-body", auto ? { bodyKey, auto } : { bodyKey }).catch(() => {});
}

/** One empty list for every render that has no snapshot yet, so its identity holds still. */
const NO_BODIES: BodyComputed[] = [];

export function App() {
  const toast = useToast();
  const { snapshot, connected } = useLiveSnapshot();
  /*
    The header from this window's last load, drawn until the first live state is in (headerCache.ts) — once that is
    late. Drawn at once, it held the live content back ~25 ms on this PC, where the state is in at ~90 ms. Built app,
    reloads, 20 Mbit link: the state took 2.1 s, the header now comes at ~265 ms; on this PC nothing changes.
  */
  const [cachedHeader] = useState(loadHeaderSnapshot);
  const [cachedHeaderDue, setCachedHeaderDue] = useState(false);
  useEffect(() => {
    if (!cachedHeader) return;
    const t = setTimeout(() => setCachedHeaderDue(true), CACHED_HEADER_AFTER_MS);
    return () => clearTimeout(t);
  }, [cachedHeader]);
  const latestSnapshot = useRef(snapshot);
  latestSnapshot.current = snapshot;
  useEffect(() => {
    const save = () => saveHeaderSnapshot(latestSnapshot.current);
    const onHidden = () => {
      if (document.visibilityState === "hidden") save();
    };
    window.addEventListener("pagehide", save);
    document.addEventListener("visibilitychange", onHidden);
    return () => {
      window.removeEventListener("pagehide", save);
      document.removeEventListener("visibilitychange", onHidden);
    };
  }, []);
  // Shared constant, not a literal: `?? []` mints a new array every render, and anything downstream
  // keyed on its identity treats "still nothing" as "something changed" (§49).
  const rawBodies = snapshot?.bodies ?? NO_BODIES;
  const systemFocusKey = snapshot?.viewingSystemAddress ?? snapshot?.currentSystemAddress ?? null;
  const stableBodies = useStableBioTabOrder(rawBodies, systemFocusKey);
  // The switch under "BODY": system order keeps the orbit groups; the others are a flat strip.
  const [bodySort, setBodySortState] = useState<BodySortMode>(readBodySortPref);
  const setBodySort = useCallback((m: BodySortMode) => {
    setBodySortState(m);
    writeBodySortPref(m);
  }, []);
  const scanRoute = useRouteOrder(bodySort === "route" && stableBodies.length > 1, snapshot, stableBodies);
  const sortedBodies = useSortedBodies(stableBodies, bodySort, snapshot?.shipProximity, systemFocusKey, scanRoute.keys);
  /*
    The exobiology filter (shared/exoFilter.ts; owner, 2026-12-23): bodies without a match go behind the others in
    whichever order he picked, are never opened by themselves, and the body keys skip them.
  */
  const exoFilter = snapshot?.exoFilter ?? EMPTY_EXO_FILTER;
  const orderedBodies = useMemo(() => matchesFirst(sortedBodies, exoFilter), [sortedBodies, exoFilter]);
  const matchingKeys = useMemo(
    () => new Set(orderedBodies.filter((b) => exoFilterView(b, exoFilter).match).map((b) => b.state.key)),
    [orderedBodies, exoFilter],
  );
  const [filterOpen, setFilterOpen] = useState(false);
  const openFilter = useCallback(() => setFilterOpen(true), []);
  const closeFilter = useCallback(() => setFilterOpen(false), []);
  const bodyGroups = useMemo(
    () => buildBodyOrbitGroups(orderedBodies, snapshot?.systemMap),
    [orderedBodies, snapshot?.systemMap],
  );
  const multiOrbit = bodySort === "system" && bodyGroups.length > 1;
  const [selectedBodyKey, setSelectedBodyKey] = useState<string | null>(null);
  /** The body he opened himself: his filter does not close it. */
  const byHand = useRef<string | null>(null);
  const selectByHand = useCallback((key: string) => {
    byHand.current = key;
    setSelectedBodyKey(key);
  }, []);
  /** His click: told at once, also when that tab is open already, for on the HUD it takes over from the game's target. */
  const openByHand = useCallback(
    (key: string) => {
      selectByHand(key);
      tellBodyTab(key);
    },
    [selectByHand],
  );
  // A tab in tab view (owner, 2026-10-09), the pop-up it was with tab view off.
  const [systemMapOpen, setSystemMapOpen] = useScreenOpen("systemMap");
  const [jumpOpen, setJumpOpen] = useState(false);

  /**
   * One section per orbit group, host cards inside it. The orbit label used to be a `<select>` that
   * *filtered* the strip; it became a sticky separator, so every body stays reachable in one scroll.
   *
   * The separator carries no text any more. `Near B` above a tab already labelled `B 1` spends a
   * slot of a strip that has to hold every bio body in the system to repeat what the designation
   * says — commanders read the ancestry straight off the name, which is what the name is for. The
   * grouping itself stays: it is what puts a moon next to its planet.
   */
  // Notable bodies in the tab strip (off by default; BodyTabStrip.tsx).
  const [notableTabs, setNotableTabs] = usePersistedState("tabs.notable", false, isBool);
  const toggleNotableTabs = useCallback(() => setNotableTabs(!notableTabs), [notableTabs, setNotableTabs]);
  const openNotableQuick = useCallback((n: NotableBodyInfo, ev: ReactMouseEvent) => {
    ev.stopPropagation();
    // The quick-facts popup belongs to the header, as the Notable card's does.
    window.dispatchEvent(new CustomEvent(NOTABLE_QUICK_EVENT, { detail: { notable: n, x: ev.clientX, y: ev.clientY } }));
  }, []);
  const hoverNotableQuick = useCallback((n: NotableBodyInfo | null, at?: { x: number; y: number }) => {
    window.dispatchEvent(new CustomEvent(NOTABLE_HOVER_EVENT, { detail: n && at ? { notable: n, ...at } : null }));
  }, []);
  const detailsByBodyId = snapshot?.systemMap?.detailsByBodyId;
  const notableValue = useCallback(
    (bodyId: number) => detailsByBodyId?.[String(bodyId)]?.fssCredits ?? null,
    [detailsByBodyId],
  );

  const tabSections = useMemo<TabSection[]>(
    () =>
      bodySort !== "system"
        ? [{ key: "sorted", label: null, hostCards: orderedBodies.map((b) => [b]) }]
        : [
            ...bodyGroups.map((g) => ({
              key: g.key,
              label: null,
              hostCards: groupTabBodiesIntoHostCards(
                orderedBodies.filter((b) => g.bodyKeys.has(b.state.key) && matchingKeys.has(b.state.key)),
                snapshot?.systemMap,
              ),
            })),
            // Out of their orbit groups, at the back of the strip.
            {
              key: "no-match",
              label: null,
              hostCards: orderedBodies.filter((b) => !matchingKeys.has(b.state.key)).map((b) => [b]),
            },
          ].filter((s) => s.hostCards.length > 0),
    [bodySort, bodyGroups, orderedBodies, matchingKeys, snapshot?.systemMap],
  );

  const jumpItems = useMemo(() => {
    const labels = new Map<string, string>();
    if (multiOrbit) {
      for (const g of bodyGroups) for (const k of g.bodyKeys) labels.set(k, g.label);
    }
    return bodyJumpItems(orderedBodies, multiOrbit ? labels : null);
  }, [orderedBodies, bodyGroups, multiOrbit]);

  /**
   * Keep the selection valid in one pass.
   *
   * This was two chained effects — one against `orderedBodies`, one against a filtered `tabBodies`
   * — each calling setState, so a single snapshot could cost three commits. The strip shows every
   * body now, so one list decides; never write the key that is already set.
   */
  /*
   * Where a fresh page (or a new system) opens: the body the ship is at, then the targeted one,
   * then the first in the sort. The tab-follow on landing / targeting is a one-shot the next
   * broadcast clears, so a reload after landing opened on whatever sorted first (landed on
   * BC 1, reloaded, and read BC 4's Acies colour as BC 1's).
   */
  const shipBodyKey = snapshot?.shipProximity?.originBodyKey ?? null;
  const dest = snapshot?.statusDestination;
  const destBodyKey = dest ? `${dest.systemAddress}:${dest.bodyId}` : null;
  /** The target is his last choice: no tab or body key was used since. */
  const targetLeads = snapshot?.targetLeads === true;
  useEffect(() => {
    if (!orderedBodies.length) {
      setSelectedBodyKey((k) => (k === null ? k : null));
      return;
    }
    // In the Scan route's order the first tab is known when the route is.
    if (scanRoute.waiting) return;
    const keys = orderedBodies.map((b) => b.state.key);
    setSelectedBodyKey((k) =>
      pickBodyTab(keys, k, shipBodyKey, destBodyKey, {
        matching: matchingKeys,
        byHand: byHand.current ?? (targetLeads ? destBodyKey : null),
      }),
    );
  }, [orderedBodies, matchingKeys, shipBodyKey, destBodyKey, targetLeads, scanRoute.waiting]);

  // What a panel snapshot stamps beside the EDEXO mark (Options > Snapshot images).
  const stampPrefs = snapshot?.photoStamp;
  const stampCmdr = snapshot?.commanderName ?? null;
  const stampSystem = snapshot?.viewingSystemName ?? snapshot?.currentSystem ?? null;
  useEffect(() => {
    setSnapshotStamp({
      prefs: stampPrefs ?? { commander: false, system: false, timestamp: false },
      commanderName: stampCmdr,
      systemName: stampSystem,
    });
  }, [stampPrefs, stampCmdr, stampSystem]);

  /*
    Key binds (owner, 2026-10-02): previous / next body tab from inside the game, F1 / F2 by default,
    set in the launcher. The whole tab order, wrapping, over the bodies that match his filter.
  */
  const tabKeys = useMemo(() => tabSections.flatMap((s) => s.hostCards.flat().map((b) => b.state.key)), [tabSections]);
  const tabWalk = useRef<{ keys: string[]; at: string | null; matching: ReadonlySet<string> }>({
    keys: [],
    at: null,
    matching: matchingKeys,
  });
  tabWalk.current = { keys: tabKeys, at: selectedBodyKey, matching: matchingKeys };
  useEffect(() => {
    const onCommand = (ev: Event) => {
      const cmd = (ev as CustomEvent<UiCommand>).detail;
      if (!cmd || cmd.cmd !== "bodyTab") return;
      const { keys, at, matching } = tabWalk.current;
      const next = stepBodyTab(keys, at, cmd.dir, matching);
      if (!next) return;
      byHand.current = null;
      setSelectedBodyKey(next);
      tellBodyTab(next); // as with a click
    };
    window.addEventListener(UI_COMMAND_EVENT, onCommand);
    return () => window.removeEventListener(UI_COMMAND_EVENT, onCommand);
  }, []);

  /** Ctrl+K anywhere opens the jump palette; the strip itself needs no measurement now. */
  useEffect(() => {
    const onKey = (ev: KeyboardEvent) => {
      if ((ev.ctrlKey || ev.metaKey) && !ev.altKey && (ev.key === "k" || ev.key === "K")) {
        ev.preventDefault();
        setJumpOpen((v) => !v);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // Whatever opened the tab. A click, a body key and a landing have said so themselves; the rest is the app's own pick.
  useEffect(() => {
    const t = window.setTimeout(() => tellBodyTab(selectedBodyKey, true), 160);
    return () => window.clearTimeout(t);
  }, [selectedBodyKey]);

  /*
    The streamer view follows the body tab the streamer opens in Compare (owner, 2026-10-27: "I click on something,
    the view does not follow"): the server holds the app's choice and sends it with every snapshot.
  */
  const streamerBodyKey = STREAMER_MODE ? (snapshot?.uiSelectedBodyKey ?? null) : null;
  useEffect(() => {
    if (streamerBodyKey) selectByHand(streamerBodyKey);
  }, [streamerBodyKey, selectByHand]);

  useEffect(() => {
    const key = snapshot?.uiAutoSelectBodyKey ?? null;
    if (!key) return;
    // Targeted in the game, or a notice's Show: his choice, match or not. A landing or a finished DSS is not.
    if (snapshot?.uiAutoSelectByHand) selectByHand(key);
    else if (tabWalk.current.matching.has(key) || tabWalk.current.matching.size === 0) {
      setSelectedBodyKey(key);
      tellBodyTab(key); // where he landed or what he mapped comes after the target he had set
    }
  }, [snapshot?.uiAutoSelectBodyKey, snapshot?.uiAutoSelectByHand, selectByHand]);

  // The tabs' order for the HUD's body line; again when the server has none (it starts anew with a journal reload).
  const tabKeySig = tabKeys.join(",");
  const serverHasOrder = (snapshot?.uiBodyOrder?.length ?? 0) > 0;
  useEffect(() => {
    if (STREAMER_MODE || !tabKeySig) return;
    const t = window.setTimeout(() => {
      void sendJson("/api/ui/body-order", { keys: tabKeySig.split(",") }).catch(() => {});
    }, 160);
    return () => window.clearTimeout(t);
  }, [tabKeySig, serverHasOrder]);

  const selected = orderedBodies.find((b) => b.state.key === selectedBodyKey) ?? orderedBodies[0] ?? null;
  /*
    A2 — the trip, ranked once for the system and read off by whichever body is on screen. Computed
    here rather than in the pane because the comparison is between siblings and the pane only ever
    sees one of them.
  */
  const tripRanks = useMemo(() => arrivalTripRanks(orderedBodies), [orderedBodies]);

  /*
    The tracker line for the selected body, as a value that only changes when it does. Written inline
    in the JSX it was a new object on every snapshot, and `memo(BodyPane)` re-rendered the whole
    candidate list ten times a second while scanning (code review §E, 2026-09-27).
  */
  const overlay = snapshot?.exoOrganicOverlay;
  const liveKey =
    overlay && overlay.visible === true && selected && overlay.trackingBodyKey === selected.state.key
      ? overlay.trackingBodyKey
      : null;
  const liveSpecies = liveKey ? overlay!.speciesDisplay : null;
  const liveCount = liveKey ? overlay!.sampleCount : null;
  const liveRun = useMemo(
    () => (liveKey ? { speciesDisplay: liveSpecies!, sampleCount: liveCount! } : null),
    [liveKey, liveSpecies, liveCount],
  );
  /*
    The selected body's trip line, the same way (audit 2026-10-22): `arrivalTripRanks` makes new objects for every
    body whenever any body in the system changes, so `memo(BodyPane)` redrew the selected body's candidates for each
    FSS hit or sibling DSS elsewhere.
  */
  const tripEntry = selected ? (tripRanks.get(selected.state.key) ?? null) : null;
  const tripKnown = tripEntry !== null;
  const tripLs = tripEntry?.distanceLs ?? null;
  const tripRank = tripEntry?.rank ?? null;
  const tripRanked = tripEntry?.ranked ?? 0;
  const trip = useMemo<ArrivalTrip | null>(
    () => (tripKnown ? { distanceLs: tripLs, rank: tripRank, ranked: tripRanked } : null),
    [tripKnown, tripLs, tripRank, tripRanked],
  );

  /** Memoized: a fresh object literal here would defeat <HeaderBar>'s memo on every render. */
  const encyclopediaSpawnCompare: EncyclopediaSpawnCompare | null = useMemo(
    () =>
      orderedBodies.length === 0 || !selected
        ? null
        : {
            bodyKey: selected.state.key,
            scan: selected.mergedScan ?? selected.state.scan,
            estimatedSurfaceTempK: selected.estimatedSurfaceTempK,
            speciesMatchContext: selected.speciesMatchContext,
            bodyTabLabel: selected.tabLabel,
          },
    [orderedBodies.length, selected],
  );

  const changeFilter = useCallback(
    (f: ExoFilter) => {
      // A new filter picks the body anew: one he opened by hand under the old one is not held. The ×5 tick hides nothing.
      if (JSON.stringify({ ...f, footfallPrices: exoFilter.footfallPrices }) !== JSON.stringify(exoFilter)) byHand.current = null;
      void sendOrToast("/api/settings/exo-filter", f, toast);
    },
    [toast, exoFilter],
  );

  const [compareLook, setCompareLook] = usePersistedState<CompareLook>("edexo.compareLook", "advanced", oneOf("advanced", "simple"));
  const lookKey = useWindowKey("compareLook", "Shift+L", () => setCompareLook(compareLook === "simple" ? "advanced" : "simple"));
  // Going to a body (the map, the header, My discoveries) shows it: from the Simple look that is the Advanced one
  // (review 2026-12-18: it only changed the hidden tab's choice).
  const focusBodyKey = useCallback(
    (bk: string) => {
      openByHand(bk);
      setCompareLook("advanced");
    },
    [openByHand, setCompareLook],
  );

  const openJump = useCallback(() => setJumpOpen(true), []);
  const closeJump = useCallback(() => setJumpOpen(false), []);

  const openSystemMap = useCallback(() => setSystemMapOpen(true), [setSystemMapOpen]);

  const closeSystemMap = useCallback(() => setSystemMapOpen(false), [setSystemMapOpen]);

  const goToBioBodyFromMap = useCallback(
    (bodyKey: string) => {
      focusBodyKey(bodyKey);
      // As a tab the map stays open behind Main, where the body now is; as a pop-up it closes.
      if (tabStore.get().on) tabStore.activate("main");
      else setSystemMapOpen(false);
    },
    [focusBodyKey, setSystemMapOpen],
  );

  const footCatalogNavigate = useCallback(
    (e: OwnFindEntry) => {
      void sendOrToast("/api/ui/view-system", { systemAddress: e.systemAddress }, toast, "Could not switch system view.");
      focusBodyKey(`${e.systemAddress}:${e.bodyId}`);
    },
    [focusBodyKey, toast],
  );

  /**
   * Jump the app to a system from "My discoveries".
   *
   * The same `view-system` call the foot catalog makes. A body row also opens that body's tab (its
   * key is the body key); system and star rows only switch the system — a star has no exobiology
   * panel to open.
   */
  const discoveriesNavigate = useCallback(
    (systemAddress: number, bodyKey?: string) => {
      void sendOrToast("/api/ui/view-system", { systemAddress }, toast, "Could not switch system view.");
      if (bodyKey) focusBodyKey(bodyKey);
    },
    [focusBodyKey, toast],
  );
  /*
    Simple look / Advanced look (plan-1.4.8 item 18; SimpleLook.tsx): Advanced is the default and today's page; the
    window key (Shift+L, Key binds) switches; a Simple card's name opens that body in Advanced.
  */
  const openInAdvanced = focusBodyKey;
  // The boot screen, held for the loaded tick (M6) once the journal is in.
  const bootScreen = useBootTick(snapshot?.journalBoot);

  if (!snapshot && cachedHeader && cachedHeaderDue) {
    // The same tree as below up to the header, so React keeps it when the live state comes.
    return (
      <TabHost>
        <div className="app-shell">
          <HeaderBar
            snap={cachedHeader}
            connected={false}
            connecting
            encyclopediaSpawnCompare={null}
            onOpenSystemMap={openSystemMap}
            onGoToBioBody={focusBodyKey}
            onFootCatalogNavigate={footCatalogNavigate}
            onDiscoveriesNavigate={discoveriesNavigate}
          />
          <div className="panel load">Connecting to journal service…</div>
          <AppLegalFooter />
        </div>
      </TabHost>
    );
  }

  if (!snapshot) {
    return (
      <div className="app-shell">
        <div className="panel load">Connecting to journal service…</div>
        <AppLegalFooter />
      </div>
    );
  }

  if (bootScreen) {
    return (
      <div className="app-shell">
        <JournalBootScreen boot={bootScreen.boot} connected={connected} done={bootScreen.done} />
        <AppLegalFooter />
      </div>
    );
  }

  return (
    <TabHost>
    <div className="app-shell">
      <HeaderBar
        snap={snapshot}
        connected={connected}
        encyclopediaSpawnCompare={encyclopediaSpawnCompare}
        onOpenSystemMap={openSystemMap}
        onGoToBioBody={focusBodyKey}
        onFootCatalogNavigate={footCatalogNavigate}
        onDiscoveriesNavigate={discoveriesNavigate}
      />
      {orderedBodies.length === 0 ? (
        <BioEmptyState snap={snapshot} />
      ) : compareLook === "simple" ? (
        <div className="body-stage body-stage--simple">
          <div className="look-row">
            <LookSwitch look={compareLook} onChange={setCompareLook} keyBind={lookKey} />
            <ExoFilterButton filter={exoFilter} onOpen={openFilter} />
          </div>
          <SimpleLook bodies={orderedBodies} filter={exoFilter} onOpenBody={openInAdvanced} />
        </div>
      ) : (
        <div className="body-stage">
          <LookSwitch look={compareLook} onChange={setCompareLook} keyBind={lookKey} />
          <BodyTabStrip
            sections={tabSections}
            selectedBodyKey={selectedBodyKey}
            filter={exoFilter}
            onSelect={openByHand}
            onOpenJump={openJump}
            bodyCount={orderedBodies.length}
            sortMode={bodySort}
            onSortChange={setBodySort}
            proximity={snapshot.shipProximity ?? null}
            notables={snapshot.notableBodies ?? []}
            notableTabs={notableTabs}
            onToggleNotableTabs={toggleNotableTabs}
            onNotableClick={openNotableQuick}
            onNotableHover={hoverNotableQuick}
            notableValue={notableValue}
            route={scanRoute.keys}
          />
          {selected ? (
            <BodyPane
              key={selected.state.key}
              body={selected}
              liveRun={liveRun}
              trip={trip}
              filter={exoFilter}
              onOpenFilter={openFilter}
              jumponium={snapshot.jumponium ?? null}
            />
          ) : null}
        </div>
      )}
      {filterOpen ? (
        <Suspense fallback={null}>
          <ExoFilterDialog filter={exoFilter} bodies={orderedBodies} onChange={changeFilter} onClose={closeFilter} />
        </Suspense>
      ) : null}
      {jumpOpen ? (
        <BodyJumpPalette
          items={jumpItems}
          selectedKey={selectedBodyKey}
          onPick={focusBodyKey}
          onClose={closeJump}
        />
      ) : null}
      {systemMapOpen ? (
        <TabSlot kind="systemMap">
          <Suspense fallback={<ModalLoading />}>
            <SystemMapModal snap={snapshot} onClose={closeSystemMap} onGoToBioBody={goToBioBodyFromMap} />
          </Suspense>
        </TabSlot>
      ) : null}

      <ContributePrompt snap={snapshot} />
      <AppLegalFooter />
    </div>
    </TabHost>
  );
}
