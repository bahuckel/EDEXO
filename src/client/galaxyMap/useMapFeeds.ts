/*
  What the galaxy map reads from the server while it is open: the ship and this session's jumps, new station data,
  the extra layers, and the commander's own carrier and colonies (1.4.4 refactor: GalaxyMap3D.tsx's effects, moved as
  they were and called in the same order).
*/
import { useEffect, useRef, type RefObject } from "react";
import type { EngineStats } from "../galaxy3d/GalaxyEngine";
import type { Graphics } from "../galaxy3d/capabilities";
import { PIN_PX } from "../galaxy3d/pointers";
import { clearStationsAtCache } from "../galaxy3d/StationsAt";
import { SYSTEM_CHANGED_EVENT } from "../useLiveSnapshot";
import {
  GALAXY_LAYERS,
  layerPointText,
  UNCONFIRMED_COLOUR,
  type GalaxyLayerDTO,
  type GalaxyLayerKind,
  type GalaxyLayerPoint,
  type MapDataDTO,
} from "@shared/galaxyLayers.js";
import type { GalaxyRouteDTO } from "@shared/types";
import { onServerChange } from "../serverChanges";
import { jsonOrNull } from "../http";
import { keepChosen } from "./keepChosen";
import type { EngineRef, ExtraData, Setter, Track } from "./mapTypes";

/** The ship's position and jumps, read while the map is in front; the camera follows a jump when Follow is on. */
export function useRoutePoll({
  graphics,
  inFront,
  setRoute,
  engine,
  mineRev,
  loadMine,
  lastShip,
  followRef,
  readRouteNow,
}: {
  graphics: Graphics;
  inFront: boolean;
  setRoute: Setter<GalaxyRouteDTO | null>;
  engine: EngineRef;
  mineRev: RefObject<string | null>;
  loadMine: RefObject<(() => Promise<void>) | null>;
  lastShip: RefObject<{ x: number; y: number; z: number } | null>;
  followRef: RefObject<boolean>;
  readRouteNow: RefObject<(() => void) | null>;
}): void {
  /*
    Where the ship is and this session's jumps, while the map is in front: behind another tab it stays
    mounted with `document.hidden` false, and its polls kept the server's map memory from ever being let
    go (code review, 2026-10-14). Coming back to the front runs the effect again, which reads at once.
  */
  useEffect(() => {
    if (graphics.tier === "none" || !inFront) return;
    let live = true;
    // The reads, counted: an answer that comes in after a later read's would put the ship back where it was.
    let asked = 0;
    let answered = 0;
    const tick = () => {
      if (document.hidden) return;
      const mine = ++asked;
      fetch("/api/galaxy/route")
        .then(jsonOrNull<GalaxyRouteDTO>)
        .then((d) => {
          if (!live || !d || mine < answered) return;
          answered = mine;
          setRoute(d);
          engine.current?.setRoute(d.route, d.position);
          // A jump, a scan or a map changed your systems: draw them again without a reload.
          if (mineRev.current !== null && d.mineRev !== mineRev.current) void loadMine.current?.();
          mineRev.current = d.mineRev;
          // A jump moved the ship: the camera goes with it, at the distance it was viewing from.
          const p = d.position;
          const prev = lastShip.current;
          lastShip.current = p ?? null;
          if (p && prev && followRef.current && (p.x !== prev.x || p.y !== prev.y || p.z !== prev.z)) {
            const e = engine.current;
            if (e) e.flyTo(p, Math.max(200, e.getStats().distanceLy));
          }
        })
        .catch(() => {});
    };
    tick();
    readRouteNow.current = tick;
    /*
      A jump, read from the journal by the app on this page, moves the map at once (owner, 2026-10-07:
      "use the hyperspace jump ... I don't see a reason the galmap should poll"). What the jump does not carry - a
      scan or a mapping changing your systems, a plotted route - and the map in a window of its own (Tab view off),
      which has no live game data, follow the server's "galaxy-route" change (R2, 2026-10-24: was a check every
      15-30 s). Hidden, the tick skips; coming back reads once.
    */
    const onJump = () => tick();
    window.addEventListener(SYSTEM_CHANGED_EVENT, onJump);
    const stop = onServerChange("galaxy-route", tick);
    const onVisible = () => {
      if (!document.hidden) tick();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      live = false;
      stop();
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener(SYSTEM_CHANGED_EVENT, onJump);
      if (readRouteNow.current === tick) readRouteNow.current = null;
    };
  }, [graphics.tier, inFront, engine, followRef, lastShip, loadMine, mineRev, readRouteNow, setRoute]);
}

/** The layers each download feeds (the phenomena file has two of them). */
const FED_BY: Record<keyof MapDataDTO, readonly GalaxyLayerKind[]> = {
  stations: ["stations"],
  carriers: ["carriers"],
  poi: ["poi"],
  nsp: ["nsp", "ggg"],
};

/**
 * A download that finished, whichever screen or window started it: its layers are let go, and useExtraLayers reads the
 * ones that are switched on again; the station lists too. Told by the server, and looked at once on coming to the front.
 */
export function useMapDataChanged({ inFront, setExtraData }: { inFront: boolean; setExtraData: Setter<ExtraData> }): void {
  const seen = useRef<MapDataDTO | null>(null);
  useEffect(() => {
    if (!inFront) return;
    const read = () =>
      void fetch("/api/galaxy/map-data")
        .then(jsonOrNull<MapDataDTO>)
        .then((now) => {
          const before = seen.current;
          if (!now) return;
          seen.current = now;
          const kinds = (Object.keys(FED_BY) as (keyof MapDataDTO)[]).filter((k) => before && before[k] !== now[k]);
          if (!kinds.length) return;
          if (kinds.includes("stations")) clearStationsAtCache();
          setExtraData((prev) => {
            const next = { ...prev };
            for (const layer of kinds.flatMap((k) => FED_BY[k])) delete next[layer];
            return next;
          });
        })
        .catch(() => undefined);
    read();
    return onServerChange("map-data", read);
  }, [inFront, setExtraData]);
}

/** A bookmark set, changed or taken away, in any window: its pin comes or goes at once. */
export function useBookmarksChanged({
  engine,
  inFront,
  setExtraData,
}: {
  engine: EngineRef;
  inFront: boolean;
  setExtraData: Setter<ExtraData>;
}): void {
  const shown = useRef("");
  const wasBehind = useRef(false);
  useEffect(() => {
    if (!inFront) {
      wasBehind.current = true;
      return;
    }
    let asked = 0;
    const read = () => {
      const mine = ++asked;
      void fetch("/api/galaxy/layers?kind=bookmarks")
        .then(jsonOrNull<GalaxyLayerDTO>)
        .then((d) => {
          const e = engine.current;
          const now = JSON.stringify(d);
          // Two changes close together: only the newest answer counts.
          if (mine !== asked || !e || !d || now === shown.current) return;
          shown.current = now;
          // A point is known by its place in the list: the chosen pin is found again by where it stands.
          const s = e.selected;
          if (s?.kind === "marker" && s.layer === "x-bookmarks") {
            const same = (p: GalaxyLayerPoint | undefined) => !!p && p[0] === s.x && p[1] === s.y && p[2] === s.z;
            const i = same(d.points[Number(s.id)]) ? Number(s.id) : d.points.findIndex(same);
            if (String(i) !== s.id) e.select(i < 0 ? null : { ...s, id: String(i) });
          }
          e.setMarkers("x-bookmarks", []);
          setExtraData((prev) => ({ ...prev, bookmarks: d }));
        })
        .catch(() => undefined);
    };
    // One set on another screen meanwhile was not announced here (the first list is useExtraLayers').
    if (wasBehind.current) read();
    wasBehind.current = false;
    return onServerChange("bookmarks", read);
  }, [engine, inFront, setExtraData]);
}

/** The extra layers: each fetched when first switched on, then shown or hidden on the engine. */
export function useExtraLayers({
  extraOn,
  extraData,
  setExtraData,
  layerAsked,
  track,
  engine,
  stats,
}: {
  extraOn: Record<GalaxyLayerKind, boolean>;
  extraData: ExtraData;
  setExtraData: Setter<ExtraData>;
  layerAsked: RefObject<Set<GalaxyLayerKind>>;
  track: Track;
  engine: EngineRef;
  stats: EngineStats | null;
}): void {
  const {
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
  } = extraOn;
  // The extra layers: fetched the first time each is switched on, then only shown or hidden. One that had nothing to
  // show is asked for again when it is switched on again.
  const wasOn = useRef(extraOn);
  useEffect(() => {
    const before = wasOn.current;
    wasOn.current = extraOn;
    for (const l of GALAXY_LAYERS) {
      const have = extraData[l.kind] && (extraData[l.kind]!.available || before[l.kind]);
      if (!extraOn[l.kind] || have || layerAsked.current.has(l.kind)) continue;
      layerAsked.current.add(l.kind);
      void track(
        l.label,
        fetch(`/api/galaxy/layers?kind=${l.kind}`)
          .then(jsonOrNull<GalaxyLayerDTO>)
          .then((d: GalaxyLayerDTO | null) => {
            if (d) setExtraData((prev) => ({ ...prev, [l.kind]: d }));
          })
          .catch(() => {}),
      ).finally(() => layerAsked.current.delete(l.kind));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [poiOn, nspOn, carriersOn, bookmarksOn, gggOn, heliumOn, stationsOn, guardianOn, thargoidOn, planetaryOn, extraData]);
  const drawn = useRef<ExtraData>({});
  useEffect(() => {
    const e = engine.current;
    if (!e) return;
    for (const l of GALAXY_LAYERS) {
      const d = extraData[l.kind];
      if (!d) continue;
      const name = `x-${l.kind}`;
      const before = drawn.current[l.kind];
      if (!e.hasMarkerLayer(name) || before !== d) {
        drawn.current[l.kind] = d;
        const guess = new Set(d.unconfirmed ?? []);
        const at = (p: GalaxyLayerPoint, i: number) => ({ id: String(i), x: p[0], y: p[1], z: p[2] });
        if (before && before !== d) keepChosen(e, name, d.points.map(at));
        if (l.kind === "bookmarks")
          e.setMarkers(
            name,
            d.points.map((p, i) => ({ ...at(p, i), color: l.colour, size: PIN_PX, label: layerPointText(d, p).system })),
            3,
            "pin",
          );
        else
          e.setMarkers(
            name,
            d.points.map((p, i) => ({
              ...at(p, i),
              color: guess.has(i) ? UNCONFIRMED_COLOUR : l.colour,
              size: guess.has(i) ? l.size - 2 : l.size,
            })),
          );
      }
      e.setMarkerLayerVisible(name, extraOn[l.kind]);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [extraData, poiOn, nspOn, carriersOn, bookmarksOn, gggOn, heliumOn, stationsOn, guardianOn, thargoidOn, planetaryOn, stats?.phase]);
}

/** The commander's carrier and colonies as badges, read again when they change. */
export function useOwnBadges({
  engine,
  stats,
  inFront,
}: {
  engine: EngineRef;
  stats: EngineStats | null;
  inFront: boolean;
}): void {
  /*
    His own carrier's system and his colonies (owner, 2026-10-13: "a little icon"; server/routes/galaxyRoutes.ts
    /api/galaxy/own): an anchor and a house beside them, both on one label when they share a system. Read again
    when they change, so a carrier jump shows without reopening the map.
  */
  useEffect(() => {
    const e = engine.current;
    if (!e || stats?.phase !== "ready" || !inFront) return;
    type Own = { name: string; x: number; y: number; z: number };
    const read = () =>
      void fetch("/api/galaxy/own")
        .then(jsonOrNull<{ carrier: Own | null; colonies: Own[] }>)
        .then((j: { carrier: Own | null; colonies: Own[] } | null) => {
          if (!j || engine.current !== e) return;
          const by = new Map<string, Own & { carrier: boolean; colony: boolean }>();
          for (const c of j.colonies) by.set(c.name.toLowerCase(), { ...c, carrier: false, colony: true });
          if (j.carrier) {
            const k = j.carrier.name.toLowerCase();
            by.set(k, { ...(by.get(k) ?? { ...j.carrier, colony: false }), carrier: true });
          }
          e.setBadges(
            [...by.values()].map((b) => ({
              x: b.x,
              y: b.y,
              z: b.z,
              text: b.carrier && b.colony ? "Your carrier · colony" : b.carrier ? "Your carrier" : "Your colony",
            })),
          );
        })
        .catch(() => undefined);
    read();
    // A carrier jump or a new colony (R2, 2026-10-24: was asked every minute).
    return onServerChange("galaxy-own", read);
  }, [stats?.phase, inFront, engine]);
}
