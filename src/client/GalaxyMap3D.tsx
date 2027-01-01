/**
 * `?screen=galaxy` — the 3D galaxy map (G1–G4, galaxy-plan-28092026). Its own window, loaded
 * fresh every time it opens and freed when it closes (owner, 2026-09-28). Since G4 it is what the
 * top bar opens; the Classic sector map (`?screen=map`) stays as the fallback where WebGL cannot run.
 *
 * The heavy lifting is in galaxy3d/GalaxyEngine.ts; this is the shell: the toolbar and Find box, the
 * names over the canvas, the hover card, the panels, the commander's own layer and route, the Search
 * and Codex drawers, and what to say when the machine cannot draw it.
 */
import { useInTab, useTabInFront } from "./tabs/TabHost";
import { GALAXY_DRAWER_EVENT, peekGalaxyDrawer, takeGalaxyDrawer } from "./galaxyDrawerRequest";
import { withTransition } from "./motion";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { EngineStats, GalaxyEngine, Selection } from "./galaxy3d/GalaxyEngine";
import { detectGraphics, type Graphics } from "./galaxy3d/capabilities";
import type { GalaxySearchApplied } from "./GalaxySearchPanel";
import { GalaxyIndexDownload } from "./GalaxyIndexDownload";
import { EMPTY_GALAXY_FILTER, galaxyFilterTicks, isGalaxyFilterState } from "./GalaxyFilterPanel";
import type { JumpRow } from "./galaxy3d/jumpRow";
import type { FinderHit, FinderResult } from "@shared/finder";
import { useCarriersStationsTab } from "./carriersStationsTab";
import { preloadGalaxyDrawers } from "./galaxy3d/lazyDrawers";
import { keptNeutronMarks, type NeutronMark } from "./galaxy3d/neutronMarks";
import type { ExpeditionFieldDTO, ExpeditionPlanDTO } from "@shared/dto/expedition";
import type { RegionOutlines } from "@shared/regionBorders.js";
import type { RegionMapData } from "@shared/regionMap.js";
import type { GalaxyFindDTO, GalaxyNextDTO, GalaxyRouteDTO } from "@shared/types";
import type { CodexMapKind, CodexMapRegionsDTO, CodexMapSystemDTO } from "@shared/dto/codexMap.js";
import type { GalaxyLayerDTO, GalaxyLayerKind } from "@shared/galaxyLayers.js";
import { isBool, usePersistedState } from "./usePersistedState";
import { forgetKept, useKeptState } from "./useKeptState";
import { MapTabs } from "./galaxy3d/G3dMenu";
import {
  drawerFromUrl,
  firstColour,
  PICTURE_DETAIL_PX,
  PLAN_MARGIN,
  type Colour,
  type Drawer,
  type MineRow,
} from "./galaxy3d/mapConstants";
import { usePickedSystem, type PickLookups } from "./galaxy3d/pickedSystem";
import { SystemMore } from "./galaxy3d/SystemMore";
import { createHoverStore, HoverTip } from "./galaxy3d/hoverTip";
import { selectionPanel } from "./galaxy3d/selectionPanel";
import { ViewMenu } from "./galaxy3d/ViewMenu";
import { DEFAULT_LEVEL, MAP_LEVELS } from "./galaxy3d/engineReach";
import { TargetsMenu } from "./galaxy3d/TargetsMenu";
import { LayersMenu } from "./galaxy3d/LayersMenu";
import { StatusBar } from "./galaxy3d/StatusBar";
import { FindBox } from "./galaxy3d/FindBox";
import { useGalaxyEngine } from "./galaxyMap/useGalaxyEngine";
import { useBookmarksChanged, useExtraLayers, useMapDataChanged, useOwnBadges, useRoutePoll } from "./galaxyMap/useMapFeeds";
import { useFlownRoute } from "./galaxyMap/useFlownRoute";
import {
  useDrawerMarkers,
  useExpeditionOverlays,
  useFinderAround,
  useNeutronOverlay,
} from "./galaxyMap/useDrawerOverlays";
import {
  useEngineSettings,
  useFilterAnswer,
  useRouteMarkers,
  useSearchLayer,
  useSelectedName,
  useYouLayer,
} from "./galaxyMap/useMapLayers";
import { useCodexMode } from "./galaxyMap/useCodexMode";
import { useTargets } from "./galaxyMap/useTargets";
import { useFindBox } from "./galaxyMap/useFindBox";
import { useBoxelPreview } from "./galaxyMap/useBoxelPreview";
import { GalaxyFallback } from "./galaxyMap/GalaxyFallback";
import { SelectionAside } from "./galaxyMap/SelectionAside";
import { GalaxyDrawers } from "./galaxyMap/GalaxyDrawers";

/** The base layers (View menu); a stored copy missing a key, or with a non-boolean, is not used. */
const BASE_LAYERS = { photo: true, borders: true, labels: true, groups: true, you: true };
const isBaseLayers = (v: unknown): v is typeof BASE_LAYERS =>
  !!v && typeof v === "object" && Object.keys(BASE_LAYERS).every((k) => typeof (v as Record<string, unknown>)[k] === "boolean");
const isColour = (v: unknown): v is Colour => v === 0 || v === 1 || v === 2 || v === 3;
/** The Brightness slider's range. */
const isExposure = (v: unknown): v is number => typeof v === "number" && v >= 0.2 && v <= 4;
const isMapLevel = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v) && v >= 0 && v < MAP_LEVELS.length;
const isWaitMinM = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && v >= 0;
/** Layers › Clouds (0 – 3) and Picture (0 – 2): shares of the Milky Way layers' usual strength. */
const isCloudGain = (v: unknown): v is number => typeof v === "number" && v >= 0 && v <= 3;
const isPictureGain = (v: unknown): v is number => typeof v === "number" && v >= 0 && v <= 2;
const isPictureDetail = (v: unknown): v is number => typeof v === "number" && (PICTURE_DETAIL_PX as readonly number[]).includes(v);

/*
  The constants, the hover card, the side panel's records, why a dot is lit, and the View, Layers and
  Codex drawers and the status bar live in galaxy3d/ since the audit of 2026-10-22 (phase 1: no hook
  moved; every hook is still here, above the early return).

  The 1.4.4 refactor moved the effects into hooks in galaxyMap/ (useGalaxyEngine, useMapFeeds, useDrawerOverlays,
  useMapLayers, useCodexMode, useTargets, useFindBox), each called where its effects stood, so the hooks run in the
  order they always did; the state stays here. The drawers, the side panel and the fallback screen are components
  there too (GalaxyDrawers, SelectionAside, GalaxyFallback).
*/
/** The map, drawn afresh when its index was replaced under it: every dot is known by its place in that file. */
export function GalaxyMap3D() {
  const [drawing, setDrawing] = useState(0);
  const onIndexReplaced = useCallback(() => {
    // Places in the old file: in the new one they are other systems.
    for (const key of ["galaxy.selection", "galaxy.target", "galaxy.skipped"]) forgetKept(key);
    setDrawing((n) => n + 1);
  }, []);
  return <GalaxyMap key={drawing} onIndexReplaced={onIndexReplaced} />;
}

function GalaxyMap({ onIndexReplaced }: { onIndexReplaced: () => void }) {
  // Its polls run only while it is in front (a tab behind others stays mounted).
  const inFront = useTabInFront();
  const host = useRef<HTMLDivElement | null>(null);
  const labelLayer = useRef<HTMLDivElement | null>(null);
  const engine = useRef<GalaxyEngine | null>(null);
  /** Names never go under the side panel: while it is open the labels' viewport stops short of it. */
  const panelOpen = useRef(false);
  const regionData = useRef<RegionMapData | null>(null);
  const outlines = useRef<RegionOutlines | null>(null);
  const [graphics] = useState<Graphics>(() => detectGraphics());
  const [stats, setStats] = useState<EngineStats | null>(null);
  // The View menu and the base layers, remembered between opens like the extra layers below (owner, 2026-10-23:
  // "activated or deactivated layers and other options in the galaxy map should be remembered on close"). Drawers and
  // the plan list start closed in a new window; the map drawn again in the same one finds them as it left them
  // (useKeptState: the selection, the open drawer, the search, the plans, the Codex region).
  const [colour, setColour] = usePersistedState<Colour>("galaxy.view.colourBy", firstColour, isColour);
  const [exposure, setExposure] = usePersistedState("galaxy.view.exposure", 1.2, isExposure);
  const [level, setLevel] = usePersistedState("galaxy.view.performance", DEFAULT_LEVEL, isMapLevel);
  const [layers, setLayers] = usePersistedState("galaxy.layer.base", BASE_LAYERS, isBaseLayers);
  const hoverStore = useMemo(createHoverStore, []);
  const [selection, setSelection] = useKeptState<Selection | null>("galaxy.selection", null);
  /*
    Carriers & Stations measures from the picked system, else the ship (R4, owner 2026-10-23). A row picked in the
    drawer selects its own system, and that pick must not re-sort the list under the cursor: the drawer's own picks
    are remembered and leave the point where it was. A group ring is not a system: it leaves the point too.
  */
  const [csTab, setCsTab] = useCarriersStationsTab();
  const [csFrom, setCsFrom] = useState<{ x: number; y: number; z: number } | null>(null);
  const csOwnPick = useRef("");
  useEffect(() => {
    if (!selection) return setCsFrom(null);
    if (selection.kind === "sector") return;
    const key = `${selection.x.toFixed(1)},${selection.y.toFixed(1)},${selection.z.toFixed(1)}`;
    if (key === csOwnPick.current) return;
    setCsFrom({ x: selection.x, y: selection.y, z: selection.z });
  }, [selection]);
  // The expedition planner (plan 2.5): its scored boxels, the plan's stops and the ordered plan.
  const [expField, setExpField] = useKeptState<ExpeditionFieldDTO | null>("galaxy.expField", null);
  const [expPlanKeys, setExpPlanKeys] = useKeptState<string[]>("galaxy.expPlanKeys", []);
  const [expPlan, setExpPlan] = useKeptState<ExpeditionPlanDTO | null>("galaxy.expPlan", null);
  // The neutron route (plan 8): its line and stops, drawn whichever drawer is open (owner, 2026-10-28).
  const [neutronHops, setNeutronHops] = useState<NeutronMark[]>(keptNeutronMarks);
  // The Laboratory body picked in the Engineering tab (1.4.7; the map's own Laboratory drawer before), kept so its
  // card stays (review 1.2.16).
  const [jumpPicked, setJumpPicked] = useKeptState<JumpRow | null>("galaxy.jumpPicked", null);
  const jumpById = useMemo(() => new Map(jumpPicked ? [[jumpPicked.id, jumpPicked]] : []), [jumpPicked]);
  // The colonisation candidate search's hits (renamed from Find systems, owner 2026-10-19) and the references they
  // were measured from (plan-finder-1.2.20), drawn while open;
  // the picked hit kept apart like the Laboratory's, so its card outlives the list.
  const [finderHits, setFinderHits] = useState<FinderHit[]>([]);
  const [finderRefs, setFinderRefs] = useState<FinderResult["references"]>([]);
  const [finderPicked, setFinderPicked] = useKeptState<FinderHit | null>("galaxy.finderPicked", null);
  const finderById = useMemo(() => new Map(finderHits.map((h) => [h.id64, h])), [finderHits]);
  /** A finder marker's hit: from the list, else the picked one when it is that marker. */
  const finderHitFor = useCallback(
    (id: string) => finderById.get(id) ?? (finderPicked?.id64 === id ? finderPicked : null),
    [finderById, finderPicked],
  );
  const onFinderHits = useCallback((hits: FinderHit[], refs: FinderResult["references"]) => {
    setFinderHits(hits);
    setFinderRefs(refs);
  }, []);
  // "A system" in the finder: the one selected on the map, named when the map can name it.
  const [finderAround, setFinderAround] = useState<{ name: string; x: number; y: number; z: number } | null>(null);
  const expByKey = useMemo(() => new Map((expField?.boxels ?? []).map((b) => [b.key, b])), [expField]);
  const [mine, setMine] = useState<Map<string, MineRow>>(new Map());
  const [route, setRoute] = useState<GalaxyRouteDTO | null>(null);
  // Peeked, not taken: this render may be thrown away (galaxyDrawerRequest.ts); taken below once the map is on screen.
  const [drawer, setDrawer] = useKeptState<Drawer>("galaxy.drawer", (kept) => peekGalaxyDrawer() ?? kept ?? drawerFromUrl());
  // A drawer asked for from another screen while the map is open (Colonize's "Find colony sites", in the Galaxy tab).
  useEffect(() => {
    takeGalaxyDrawer();
    const take = () => {
      const d = takeGalaxyDrawer();
      if (d) setDrawer(d);
    };
    window.addEventListener(GALAXY_DRAWER_EVENT, take);
    return () => window.removeEventListener(GALAXY_DRAWER_EVENT, take);
  }, [setDrawer]);
  const codexOn = drawer === "codex";
  const [codexKind, setCodexKind] = useKeptState<CodexMapKind>("galaxy.codexKind", "bio");
  const [codexRegions, setCodexRegions] = useState<CodexMapRegionsDTO | null>(null);
  const [codexAsk, setCodexAsk] = useState(0);
  /** The region names Find offers, once the outlines have arrived. */
  const [regionAnchors, setRegionAnchors] = useState<RegionOutlines["anchors"]>([]);
  const [codexRegion, setCodexRegion] = useKeptState<string | null>("galaxy.codexRegion", null);
  const [codexSystems, setCodexSystems] = useState<Map<string, CodexMapSystemDTO>>(new Map());
  const [search, setSearch] = useKeptState<GalaxySearchApplied | null>("galaxy.search", null);
  const [waitMinM, setWaitMinM] = usePersistedState("galaxy.layer.waitMinM", 0, isWaitMinM);
  // 200 % by default: the clouds over the 4096 px picture (owner, 2026-11-23).
  const [cloudGain, setCloudGain] = usePersistedState("galaxy.layer.clouds", 2, isCloudGain);
  const [pictureGain, setPictureGain] = usePersistedState("galaxy.layer.picture", 1, isPictureGain);
  const [pictureDetail, setPictureDetail] = usePersistedState("galaxy.layer.pictureDetail", 4096, isPictureDetail);
  const [findText, setFindText] = useKeptState("galaxy.findText", "");
  const [find, setFind] = useKeptState<GalaxyFindDTO | null>("galaxy.find", null);
  const [findOpen, setFindOpen] = useState(false);
  // Follow the ship as it jumps (owner, 2026-10-04): the camera keeps its distance and moves with you.
  const [follow, setFollow] = usePersistedState("galaxy.follow", true, isBool);
  // Elite-style controls (owner, 2026-10-06): W/A/S/D, Q/E, R/F, a cross-hair over the plane. Remembered.
  const [elite, setElite] = usePersistedState("galaxy.eliteControls", false, isBool);
  // The plan list inside the Targets menu (it was a drawer of its own).
  const [planOn, setPlanOn] = useKeptState("galaxy.planOn", false);
  /*
    The extra layers (D10): points of interest, phenomena, carriers and bookmarks, each from a list
    already on this PC, fetched when switched on. Remembered between opens of the map.
  */
  const [poiOn, setPoiOn] = usePersistedState("galaxy.layer.poi", false, isBool);
  const [nspOn, setNspOn] = usePersistedState("galaxy.layer.nsp", false, isBool);
  const [carriersOn, setCarriersOn] = usePersistedState("galaxy.layer.carriers", false, isBool);
  // Pins on your own bookmarks: shown unless switched off.
  const [bookmarksOn, setBookmarksOn] = usePersistedState("galaxy.layer.bookmarkPins", true, isBool);
  const [gggOn, setGggOn] = usePersistedState("galaxy.layer.ggg", false, isBool);
  const [heliumOn, setHeliumOn] = usePersistedState("galaxy.layer.helium", false, isBool);
  const [stationsOn, setStationsOn] = usePersistedState("galaxy.layer.stations", false, isBool);
  const [guardianOn, setGuardianOn] = usePersistedState("galaxy.layer.guardian", false, isBool);
  const [thargoidOn, setThargoidOn] = usePersistedState("galaxy.layer.thargoid", false, isBool);
  const [planetaryOn, setPlanetaryOn] = usePersistedState("galaxy.layer.planetary", false, isBool);
  // The plotted route's systems you have not been to (owner, 2026-10-04): placed from NavRoute.json.
  const [navUnvisitedOn, setNavUnvisitedOn] = usePersistedState("galaxy.layer.navUnvisited", true, isBool);
  // Every plotted route's systems not visited (plan 1.3.3 R-2): on unless switched off.
  const [plottedOn, setPlottedOn] = usePersistedState("galaxy.layer.plotted", true, isBool);
  /* The status bar's legend folds away (owner, 2026-10-04, plan 3.7), remembered. */
  const [legendOn, setLegendOn] = usePersistedState("galaxy.legendOpen", true, isBool);
  /* The Filter drawer (owner, 2026-10-04): remembered between opens, so the button says when one is on. */
  const [filter, setFilter] = usePersistedState("galaxy.filter", EMPTY_GALAXY_FILTER, isGalaxyFilterState);
  const [filterMatched, setFilterMatched] = useState<number | null>(null);
  const [filterBusy, setFilterBusy] = useState(false);
  const filterAnswer = useRef<{ query: string; bits: Uint8Array; matched: number } | null>(null);
  const filterTicks = galaxyFilterTicks(filter);
  /*
    What is on its way besides the systems (owner, 2026-10-09: a visual indicator for everything that
    loads): the region outlines, your systems, a layer just switched on, a codex region's markers. Named
    in the turning-circle pill at the top; a layer's own row says "Loading…".
  */
  const [pending, setPending] = useState<string[]>([]);
  const track = useCallback(<T,>(label: string, p: Promise<T>): Promise<T> => {
    setPending((x) => [...x, label]);
    return p.finally(() =>
      setPending((x) => {
        const i = x.indexOf(label);
        return i < 0 ? x : [...x.slice(0, i), ...x.slice(i + 1)];
      }),
    );
  }, []);
  // Layers asked for and not answered yet: one request each, however often the effect below runs.
  const layerAsked = useRef(new Set<GalaxyLayerKind>());
  const extraOn: Record<GalaxyLayerKind, boolean> = {
    poi: poiOn,
    nsp: nspOn,
    carriers: carriersOn,
    bookmarks: bookmarksOn,
    ggg: gggOn,
    helium: heliumOn,
    stations: stationsOn,
    guardian: guardianOn,
    thargoid: thargoidOn,
    planetary: planetaryOn,
  };
  const extraSet: Record<GalaxyLayerKind, (v: boolean) => void> = {
    poi: setPoiOn,
    nsp: setNspOn,
    carriers: setCarriersOn,
    bookmarks: setBookmarksOn,
    ggg: setGggOn,
    helium: setHeliumOn,
    stations: setStationsOn,
    guardian: setGuardianOn,
    thargoid: setThargoidOn,
    planetary: setPlanetaryOn,
  };
  const [extraData, setExtraData] = useState<Partial<Record<GalaxyLayerKind, GalaxyLayerDTO>>>({});
  const [worthStep, setWorthStep] = useKeptState("galaxy.worthStep", 0);
  const [worthCount, setWorthCount] = useState<number | null>(null);
  const [target, setTarget] = useKeptState<GalaxyNextDTO | null>("galaxy.target", null);
  const [targetBusy, setTargetBusy] = useState(false);
  const [skipped, setSkipped] = useKeptState<number[]>("galaxy.skipped", []);
  const [skipVisited, setSkipVisited] = useKeptState("galaxy.skipVisited", false);
  const [copied, setCopied] = useState(false);
  const [planSize, setPlanSize] = useKeptState("galaxy.planSize", 5);
  // Back to where the ship is (plan 5.8): a carrier, a station to sell at. Remembered.
  const [planLoop, setPlanLoop] = usePersistedState("galaxy.planLoop", false, isBool);
  const [planCopied, setPlanCopied] = useState(false);
  const screenRef = useRef<HTMLDivElement | null>(null);
  const lastShip = useRef<{ x: number; y: number; z: number } | null>(null);
  // The route poll's read, for NavRoute → Next to ask for the plotted route at once (stable for the panel's effect).
  const readRouteNow = useRef<(() => void) | null>(null);
  const readRoute = useCallback(() => readRouteNow.current?.(), []);
  const loadMine = useRef<(() => Promise<void>) | null>(null);
  const mineRev = useRef<string | null>(null);
  const followRef = useRef(follow);
  followRef.current = follow;
  const eliteRef = useRef(elite);
  eliteRef.current = elite;
  const barRef = useRef<HTMLElement | null>(null);

  // Drawers, the panel and the banner sit under the toolbar whatever its height (it wraps when narrow).
  useEffect(() => {
    const bar = barRef.current;
    const root = screenRef.current;
    if (!bar || !root) return;
    const set = () => root.style.setProperty("--g3d-top", `${bar.offsetTop + bar.offsetHeight + 8}px`);
    set();
    const ro = new ResizeObserver(set);
    ro.observe(bar);
    return () => ro.disconnect();
  }, [graphics.tier]);

  // Its own window names itself; as a tab (Tab view) the app window keeps its title.
  const inTab = useInTab() != null;
  useEffect(() => {
    if (!inTab) document.title = "Galaxy map — EDEXO";
  }, [inTab]);

  useGalaxyEngine({
    host,
    labelLayer,
    engine,
    panelOpen,
    regionData,
    outlines,
    graphics,
    setStats,
    hoverStore,
    setSelection,
    setCodexRegion,
    track,
    setRegionAnchors,
    loadMine,
    setMine,
    eliteRef,
    onIndexReplaced,
  });
  useRoutePoll({ graphics, inFront, setRoute, engine, mineRev, loadMine, lastShip, followRef, readRouteNow });

  // Elite controls on the engine.
  useEffect(() => {
    engine.current?.setEliteControls(elite);
  }, [elite, stats?.phase]);

  useMapDataChanged({ inFront, setExtraData });
  useBookmarksChanged({ engine, inFront, setExtraData });
  useExtraLayers({ extraOn, extraData, setExtraData, layerAsked, track, engine, stats });
  useOwnBadges({ engine, stats, inFront });
  useExpeditionOverlays({ engine, expField, drawer, setDrawer, stats, expByKey, expPlan, route });
  useFlownRoute({ inFront, setNeutronHops });
  useNeutronOverlay({ engine, neutronHops, stats });
  useDrawerMarkers({ engine, jumpPicked, setJumpPicked, finderHits, finderRefs, drawer, stats });
  useFinderAround({ drawer, selection, finderHitFor, setFinderAround });
  const nearest = useYouLayer({ waitMinM, engine, mine, layers, route });
  useFilterAnswer({ filter, engine, filterAnswer, setFilterMatched, setFilterBusy });
  useEngineSettings({
    engine,
    colour,
    level,
    exposure,
    cloudGain,
    pictureGain,
    pictureDetail,
    layers,
    codexOn,
    selection,
    panelOpen,
  });
  const { plottedLeft, navShown, setNavShown } = useRouteMarkers({ navUnvisitedOn, plottedOn, route, drawer, engine });
  const { onApply, searchHits, commanderRegionId } = useSearchLayer({ search, setSearch, engine, route, regionData });
  const codexSummary = useCodexMode({
    engine,
    codexOn,
    codexRegions,
    setCodexRegions,
    codexAsk,
    setCodexAsk,
    codexRegion,
    codexKind,
    setCodexSystems,
    track,
  });

  // Defined before useTargets, which flies with it (it stood after the Find box's hooks; it is no hook).
  const go = (g: { x: number; y: number; z: number }, distance: number, sel?: Selection) => {
    setFindOpen(false);
    engine.current?.flyTo(g, distance);
    if (sel) engine.current?.select(sel);
  };
  const { worthM, nextTarget, skipTarget, plan, openPlan, skipStop, planStops } = useTargets({
    engine,
    stats,
    worthStep,
    setWorthCount,
    planOn,
    setPlanOn,
    planSize,
    planLoop,
    skipVisited,
    target,
    setTarget,
    setTargetBusy,
    skipped,
    setSkipped,
    setCopied,
    setPlanCopied,
    go,
  });
  const { findRegions, spanshFind, spanshPicked, setSpanshPicked, findLayerHits } = useFindBox({
    findText,
    setFind,
    regionAnchors,
    extraData,
    setExtraData,
    layerAsked,
    engine,
  });

  const boxel = useBoxelPreview({ engine, stats, selection });
  const lookups: PickLookups = {
    extraData,
    route,
    navShown,
    mine,
    planStops,
    jumpById,
    jumpPicked,
    finderHitFor,
    expByKey,
    expField,
    spanshPicked,
    searchHits,
    codexSystems,
    neutronHops,
    boxel: boxel.data,
  };
  const picked = usePickedSystem(selection, lookups);
  useSelectedName({ engine, selection, name: picked?.name ?? null, stats });

  // The drawers load in the background once the map has drawn (lazyDrawers.tsx), so opening one is instant.
  useEffect(() => {
    if (stats?.phase === "ready") preloadGalaxyDrawers();
  }, [stats?.phase]);

  if (graphics.tier === "none") {
    return <GalaxyFallback graphics={graphics} inTab={inTab} />;
  }

  const toggle = (k: keyof typeof layers) => setLayers((l) => ({ ...l, [k]: !l[k] }));
  const view = (k: "top" | "tilted" | "core" | "sol") => engine.current?.view(k);
  const toShip = () => {
    const ship = engine.current?.getShip();
    if (ship) engine.current?.flyTo(ship, 2_500);
  };
  // A drawer closing or giving way to another fades out (motion.ts); opening slides in (layout.css).
  const openDrawer = (d: Drawer) => {
    withTransition(() => setDrawer((cur) => (cur === d ? "none" : d)));
    engine.current?.select(null);
  };

  const panel = selectionPanel(selection, {
    ...lookups,
    filter,
    filterAnswer,
    extraOn,
    go,
    expPlanKeys,
    setExpPlanKeys,
    codexSummary,
    codexRegion,
    more: picked ? <SystemMore system={picked} ship={route?.position ?? null} /> : null,
  });

  const ship = route?.position;

  return (
    <div className="g3d-screen" ref={screenRef}>
      {/* Systems on their way (owner, 2026-10-06): a small turning circle at the top. */}
      {(stats && (stats.phase === "loading" || stats.tilesLoaded < stats.tilesWanted)) || pending.length ? (
        <div className="g3d-loading" role="status">
          <span className="g3d-loading__spin" aria-hidden="true" /> Loading
          {pending.length ? ` ${[...new Set(pending)].join(", ").toLowerCase()}` : null}
        </div>
      ) : null}
      <div ref={host} className="g3d-canvas" />
      <div ref={labelLayer} className="g3d-labels" aria-hidden="true" />

      <HoverTip store={hoverStore} lookups={lookups} />

      {selection ? <SelectionAside selection={selection} system={picked} panel={panel} engine={engine} boxel={boxel} /> : null}

      {drawer === "view" ? (
        <ViewMenu
          view={view}
          route={route}
          toShip={toShip}
          ship={ship}
          follow={follow}
          setFollow={setFollow}
          elite={elite}
          setElite={setElite}
          colour={colour}
          setColour={setColour}
          exposure={exposure}
          setExposure={setExposure}
          level={level}
          setLevel={setLevel}
        />
      ) : null}

      {drawer === "layers" ? (
        <LayersMenu
          layers={layers}
          toggle={toggle}
          extraData={extraData}
          extraOn={extraOn}
          extraSet={extraSet}
          navUnvisitedOn={navUnvisitedOn}
          setNavUnvisitedOn={setNavUnvisitedOn}
          plottedOn={plottedOn}
          setPlottedOn={setPlottedOn}
          plottedCount={plottedLeft.length}
          waitMinM={waitMinM}
          setWaitMinM={setWaitMinM}
          cloudGain={cloudGain}
          setCloudGain={setCloudGain}
          pictureGain={pictureGain}
          setPictureGain={setPictureGain}
          pictureDetail={pictureDetail}
          setPictureDetail={setPictureDetail}
        />
      ) : null}

      {drawer === "targets" ? (
        <TargetsMenu
          waitMinM={waitMinM}
          nearest={nearest}
          go={go}
          worthStep={worthStep}
          setWorthStep={setWorthStep}
          worthM={worthM}
          worthCount={worthCount}
          skipVisited={skipVisited}
          setSkipVisited={setSkipVisited}
          nextTarget={nextTarget}
          skipped={skipped}
          targetBusy={targetBusy}
          target={target}
          copied={copied}
          skipTarget={skipTarget}
          planOn={planOn}
          setPlanOn={setPlanOn}
          openPlan={openPlan}
          planSize={planSize}
          setPlanSize={setPlanSize}
          planLoop={planLoop}
          setPlanLoop={setPlanLoop}
          plan={plan}
          skipStop={skipStop}
          planCopied={planCopied}
          setPlanCopied={setPlanCopied}
          fitTo={(points) => engine.current?.fitTo(points, PLAN_MARGIN)}
        />
      ) : null}

      <GalaxyDrawers
        drawer={drawer}
        setDrawer={setDrawer}
        engine={engine}
        route={route}
        selection={selection}
        go={go}
        expField={expField}
        setExpField={setExpField}
        expPlanKeys={expPlanKeys}
        setExpPlanKeys={setExpPlanKeys}
        expPlan={expPlan}
        setExpPlan={setExpPlan}
        csTab={csTab}
        setCsTab={setCsTab}
        csFrom={csFrom}
        csOwnPick={csOwnPick}
        extraSet={extraSet}
        finderAround={finderAround}
        onFinderHits={onFinderHits}
        setFinderPicked={setFinderPicked}
        setNeutronHops={setNeutronHops}
        readRoute={readRoute}
        setNavShown={setNavShown}
        filter={filter}
        setFilter={setFilter}
        filterMatched={filterMatched}
        filterBusy={filterBusy}
        onApply={onApply}
        commanderRegionId={commanderRegionId}
        search={search}
        codexOn={codexOn}
        codexKind={codexKind}
        setCodexKind={setCodexKind}
        codexRegion={codexRegion}
        setCodexRegion={setCodexRegion}
        codexRegions={codexRegions}
        codexSummary={codexSummary}
        codexSystems={codexSystems}
      />

      <header className="g3d-bar" ref={barRef}>
        <MapTabs drawer={drawer} filterTicks={filterTicks} onOpen={openDrawer} />
        <FindBox
          findText={findText}
          setFindText={setFindText}
          findOpen={findOpen}
          setFindOpen={setFindOpen}
          find={find}
          findRegions={findRegions}
          findLayerHits={findLayerHits}
          spanshFind={spanshFind}
          setSpanshPicked={setSpanshPicked}
          extraSet={extraSet}
          go={go}
        />
        <span className="g3d-title">Galaxy map</span>
      </header>

      {/* Builds leave the index out: the map offers it (plan 4.2, 2026-10-04). */}
      {stats?.phase === "failed" ? <GalaxyIndexDownload /> : null}

      <StatusBar
        graphics={graphics}
        stats={stats}
        legendOn={legendOn}
        setLegendOn={setLegendOn}
        codexOn={codexOn}
        colour={colour}
        layers={layers}
        mine={mine}
        gggOn={gggOn}
        heliumOn={heliumOn}
        search={search}
        elite={elite}
      />
    </div>
  );
}
