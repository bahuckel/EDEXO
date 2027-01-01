/*
  The galaxy map's own layers and settings on the engine: the commander's systems and the nearest one waiting, the
  Filter drawer's answer, the View and Layers settings, the plotted routes, the NavRoute finder's systems and the
  Search drawer's hits (1.4.4 refactor: GalaxyMap3D.tsx's effects, moved as they were and called in the same order).
*/
import { useCallback, useEffect, useMemo, useState, type RefObject } from "react";
import type { EngineStats, MarkerItem, Selection } from "../galaxy3d/GalaxyEngine";
import { usePlotted } from "../galaxy3d/plottedSystems";
import type { GalaxySearchApplied } from "../GalaxySearchPanel";
import type { NavRouteSystemDTO } from "../GalaxyNavRoutePanel";
import { galaxyFilterQuery, type GalaxyFilterState } from "../GalaxyFilterPanel";
import { regionIndexForCoords, type RegionMapData } from "@shared/regionMap.js";
import type { GalaxyRouteDTO } from "@shared/types";
import {
  dist,
  MINE_UNFINISHED,
  mineColour,
  NAV_UNVISITED_COLOUR,
  NAVROUTE_COLOUR,
  SEARCH_COLOUR,
  type Colour,
  type Drawer,
  type MineRow,
} from "../galaxy3d/mapConstants";
import type { EngineRef, Setter } from "./mapTypes";

/** Plotted systems marked at most, the most recently plotted (the engine's marker layers take thousands, not 10^5). */
const PLOTTED_MARKERS = 20_000;

/** The base layers' switches (the View menu); GalaxyMap3D's BASE_LAYERS. */
type BaseLayers = { photo: boolean; borders: boolean; labels: boolean; groups: boolean; you: boolean };

/** The commander's systems, grey below the "waiting at least" threshold; returns the nearest one waiting above it. */
export function useYouLayer({
  waitMinM,
  engine,
  mine,
  layers,
  route,
}: {
  waitMinM: number;
  engine: EngineRef;
  mine: Map<string, MineRow>;
  layers: BaseLayers;
  route: GalaxyRouteDTO | null;
}): { row: MineRow; ly: number } | null {
  // The commander's layer, with the "waiting at least" threshold: below it a waiting system is grey.
  const waitMinCr = waitMinM * 1_000_000;
  useEffect(() => {
    const e = engine.current;
    if (!e) return;
    e.setMarkers(
      "you",
      [...mine.values()].map((s) => ({
        id: String(s.addr),
        x: s.x,
        y: s.y,
        z: s.z,
        color: mineColour(s.flags, (s.unfinishedFloorCr ?? 0) >= waitMinCr),
        size: s.flags & 32 ? 8 : 6,
      })),
      2,
    );
    e.setMarkerLayerVisible("you", layers.you);
  }, [mine, waitMinCr, layers.you, engine]);

  /** The nearest waiting system at or above the threshold (the Classic map's "nearest that qualifies"). */
  const nearest = useMemo(() => {
    const ship = route?.position;
    if (!ship) return null;
    let best: { row: MineRow; ly: number } | null = null;
    for (const r of mine.values()) {
      if (!(r.flags & MINE_UNFINISHED) || (r.unfinishedFloorCr ?? 0) < waitMinCr) continue;
      const ly = dist(ship, r);
      if (!best || ly < best.ly) best = { row: r, ly };
    }
    return best;
  }, [mine, route, waitMinCr]);
  return nearest;
}

/** The Filter drawer's answer, fetched a quarter second after the ticks change, on the engine. */
export function useFilterAnswer({
  filter,
  engine,
  filterAnswer,
  setFilterMatched,
  setFilterBusy,
}: {
  filter: GalaxyFilterState;
  engine: EngineRef;
  filterAnswer: RefObject<{ query: string; bits: Uint8Array; matched: number } | null>;
  setFilterMatched: Setter<number | null>;
  setFilterBusy: Setter<boolean>;
}): void {
  /*
    The filter's answer: bits over the map's ordinals, asked again only when the ticks change (hide
    on or off is the engine's alone). A quarter second of quiet first, for quick ticking.
  */
  const filterQuery = galaxyFilterQuery(filter);
  useEffect(() => {
    const e = engine.current;
    if (!e) return;
    if (!filterQuery) {
      filterAnswer.current = null;
      e.setFilter(null, false, 0);
      setFilterMatched(null);
      setFilterBusy(false);
      return;
    }
    const have = filterAnswer.current;
    if (have && have.query === filterQuery) {
      e.setFilter(have.bits, filter.hide, have.matched);
      setFilterBusy(false); // another tick's request was let go
      return;
    }
    let live = true;
    setFilterBusy(true);
    const t = window.setTimeout(() => {
      void fetch(`/api/galaxy/filter?${filterQuery}`)
        .then(async (r) => {
          if (!r.ok) throw new Error(`HTTP ${r.status}`);
          const buf = await r.arrayBuffer();
          const head = new TextDecoder().decode(new Uint8Array(buf, 0, 8));
          if (head !== "EDXFLT01") throw new Error("not a filter answer");
          const dv = new DataView(buf);
          const matched = dv.getUint32(12, true);
          return { bits: new Uint8Array(buf, 16), matched };
        })
        .then(({ bits, matched }) => {
          if (!live) return;
          filterAnswer.current = { query: filterQuery, bits, matched };
          engine.current?.setFilter(bits, filter.hide, matched);
          setFilterMatched(matched);
        })
        .catch(() => {
          if (live) setFilterMatched(null);
        })
        .finally(() => {
          if (live) setFilterBusy(false);
        });
    }, 250);
    return () => {
      live = false;
      window.clearTimeout(t);
    };
  }, [filterQuery, filter.hide, engine, filterAnswer, setFilterBusy, setFilterMatched]);
}

/** The View and Layers settings on the engine, and the labels' room beside the side panel. */
export function useEngineSettings({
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
}: {
  engine: EngineRef;
  colour: Colour;
  level: number;
  exposure: number;
  cloudGain: number;
  pictureGain: number;
  pictureDetail: number;
  layers: BaseLayers;
  codexOn: boolean;
  selection: Selection | null;
  panelOpen: RefObject<boolean>;
}): void {
  useEffect(() => engine.current?.setPerformance(level), [level, engine]);
  useEffect(() => engine.current?.setColourMode(colour), [colour, engine]);
  useEffect(() => engine.current?.setExposure(exposure), [exposure, engine]);
  useEffect(() => engine.current?.setMilkyWay(cloudGain, pictureGain), [cloudGain, pictureGain, engine]);
  useEffect(() => engine.current?.setPhotoDetail(pictureDetail), [pictureDetail, engine]);
  useEffect(() => {
    const e = engine.current;
    if (!e) return;
    e.setLayer("photo", layers.photo);
    e.setLayer("borders", layers.borders);
    e.setLayer("labels", layers.labels);
    // The Codex mode has dots of its own; rings over them were clutter (G3).
    e.setLayer("groups", layers.groups && !codexOn);
  }, [layers, codexOn, engine]);

  useEffect(() => {
    panelOpen.current = !!selection;
    engine.current?.invalidate();
  }, [selection, engine, panelOpen]);
}

/** The chosen system's name on its mark. A pick clears the one the engine has, so every pick tells it anew. */
export function useSelectedName({
  engine,
  selection,
  name,
  stats,
}: {
  engine: EngineRef;
  selection: Selection | null;
  name: string | null;
  stats: EngineStats | null;
}): void {
  useEffect(() => engine.current?.setSelectedName(name), [engine, selection, name, stats?.phase]);
}

/** The plotted route's unvisited systems, every plotted route's, and the NavRoute finder's (its state is here). */
export function useRouteMarkers({
  navUnvisitedOn,
  plottedOn,
  route,
  drawer,
  engine,
}: {
  navUnvisitedOn: boolean;
  plottedOn: boolean;
  route: GalaxyRouteDTO | null;
  drawer: Drawer;
  engine: EngineRef;
}) {
  // ------------------------------------------------------------- the plotted route, unvisited
  useEffect(() => {
    const items: MarkerItem[] = navUnvisitedOn
      ? (route?.navRoute ?? [])
          .filter((s) => !s.visited)
          .map((s) => ({
            id: String(s.address),
            x: s.x,
            y: s.y,
            z: s.z,
            color: NAV_UNVISITED_COLOUR,
            size: 6,
          }))
      : [];
    engine.current?.setMarkers("navUnvisited", items, 2);
  }, [route?.navRoute, navUnvisitedOn, engine]);

  // ------------------------------------------------------------- every plotted route's systems, not visited
  // Read again on a new route or a jump (visited moves), not on every scan: the list runs to 200,000 systems.
  const plotted = usePlotted(`${route?.navRoute?.length ?? 0}|${route?.navRoute?.[0]?.address ?? ""}|${route?.system ?? ""}`);
  const plottedLeft = useMemo(() => plotted.filter((s) => !s.visited), [plotted]);
  useEffect(() => {
    const items: MarkerItem[] = plottedOn
      ? plottedLeft.slice(-PLOTTED_MARKERS).map((s) => ({
          id: String(s.address),
          x: s.x,
          y: s.y,
          z: s.z,
          // The finder's green where EDSM does not know it: a system nobody has reported.
          color: s.edsm === false ? [0.36, 0.9, 0.46] : [0.55, 0.45, 0.95],
          size: 4,
        }))
      : [];
    engine.current?.setMarkers("plotted", items, 1);
  }, [plottedLeft, plottedOn, engine]);

  // -------------------------------------------------------------------------- the NavRoute finder
  /* The systems its filters leave, marked on the map (owner, 2026-10-04); none while it is closed. */
  const [navShown, setNavShown] = useState<NavRouteSystemDTO[]>([]);
  useEffect(() => {
    const items: MarkerItem[] =
      drawer === "navroute"
        ? navShown.slice(0, 5000).map((s) => ({
            id: String(s.address),
            x: s.pos[0],
            y: s.pos[1],
            z: s.pos[2],
            color: s.edsm === false ? [0.36, 0.9, 0.46] : s.visited ? [0.62, 0.66, 0.74] : NAVROUTE_COLOUR,
            size: 7,
          }))
        : [];
    engine.current?.setMarkers("navroute", items, 3);
  }, [navShown, drawer, engine]);
  return { plottedLeft, navShown, setNavShown };
}

/** The Search drawer's hits on the map, by system, and the region the commander is in (for its region filter). */
export function useSearchLayer({
  search,
  setSearch,
  engine,
  route,
  regionData,
}: {
  search: GalaxySearchApplied | null;
  setSearch: Setter<GalaxySearchApplied | null>;
  engine: EngineRef;
  route: GalaxyRouteDTO | null;
  regionData: RefObject<RegionMapData | null>;
}) {
  // ------------------------------------------------------------------------------ the Search drawer
  const onApply = useCallback((applied: GalaxySearchApplied | null) => setSearch(applied), [setSearch]);
  useEffect(() => {
    const items: MarkerItem[] = (search?.hits ?? []).map((h) => ({
      id: String(h.systemAddress),
      x: h.x,
      y: h.y,
      z: h.z,
      color: SEARCH_COLOUR,
      size: 8,
    }));
    engine.current?.setMarkers("search", items, 4);
  }, [search, engine]);
  const searchHits = useMemo(
    () => new Map((search?.hits ?? []).map((h) => [String(h.systemAddress), h])),
    [search],
  );
  const commanderRegionId = useMemo(() => {
    const p = route?.position;
    const data = regionData.current;
    return p && data ? regionIndexForCoords(data, p.x, p.z) || null : null;
  }, [route, regionData]);
  return { onApply, searchHits, commanderRegionId };
}
