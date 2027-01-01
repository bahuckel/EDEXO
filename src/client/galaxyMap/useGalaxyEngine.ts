/*
  The galaxy map's engine for the component's lifetime: made on the canvas host, its names written into the label
  layer, the backdrop and the commander's systems loaded, a debug handle for tests, and all of it let go on unmount
  (1.4.4 refactor: GalaxyMap3D.tsx's engine effect, moved as it was).
*/
import { useEffect, type RefObject } from "react";
import { GalaxyEngine, type EngineStats, type Selection } from "../galaxy3d/GalaxyEngine";
import type { Graphics } from "../galaxy3d/capabilities";
import { placeLabels } from "../galaxy3d/labelPlacement";
import { LABEL_H, LABEL_POOL_MAX, labelWidth, type MineRow } from "../galaxy3d/mapConstants";
import type { LabelKind, MapRoom } from "../galaxy3d/engineTypes";
import type { HoverStore } from "../galaxy3d/hoverTip";
import {
  galaxyPictureSprites,
  galaxyImageRect,
  REGION_MAP_SIZE,
  xForRegionPx,
  zForRegionPz,
} from "../regionBackdrop";
import { CLOUD_SPRITE_STRIDE } from "@shared/galaxySprites";
import { regionOutlines, type RegionOutlines } from "@shared/regionBorders.js";
import { regionIndexForCoords, regionJoinKey, type RegionMapData } from "@shared/regionMap.js";
import type { GalaxyMineDTO } from "@shared/types";
import { keptValue } from "../useKeptState";
import { jsonOrNull } from "../http";
import type { EngineRef, Setter, Track } from "./mapTypes";

/*
  Where the camera was when the map last closed: a map started again opens there, for as long as the window. Behind
  other tabs for ten minutes the map gives its memory back (TabSlot), and it came back zoomed out over the core
  (a tester, 2026-10-29: "zoomed in in an area … comes back … he has to zoom in again").
*/
let keptCamera: { target: number[]; position: number[] } | null = null;

/** Labels the page centres on their anchor by their width as drawn, instead of the width reckoned for placing them. */
const CENTRED = new Set<LabelKind>(["badge", "chosen", "bookmark", "edge"]);

/**
 * The map's part that the top bar, an open drawer, the side panel and the status bar leave free, with room for a label;
 * and where the drawer and the panel lie over it (none of it in a narrow window, where they cover everything).
 */
export function mapRoom(el: HTMLElement, panel: boolean): MapRoom {
  const screen = el.parentElement;
  const drawer = screen?.querySelector<HTMLElement>(".g3d-drawer");
  const top = Number.parseFloat(screen?.style.getPropertyValue("--g3d-top") ?? "") || 64;
  const left = drawer ? drawer.offsetLeft + drawer.offsetWidth : 0;
  const right = el.clientWidth - (panel ? 380 : 0);
  // A narrow window, where the panels leave nothing: the whole width.
  const narrow = right - left < 260;
  const covers: MapRoom["covers"] = [];
  if (!narrow && drawer) {
    covers.push({ left: 0, top: drawer.offsetTop, right: left, bottom: drawer.offsetTop + drawer.offsetHeight });
  }
  if (!narrow && panel) covers.push({ left: right, top: 0, right: el.clientWidth, bottom: el.clientHeight });
  return {
    left: (narrow ? 0 : left) + 110,
    right: (narrow ? el.clientWidth : right) - 110,
    top: top + 16,
    bottom: el.clientHeight - 76,
    covers,
  };
}

/** Makes the engine on `host` once the graphics tier is known, and lets it go on unmount. */
export function useGalaxyEngine({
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
}: {
  host: RefObject<HTMLDivElement | null>;
  labelLayer: RefObject<HTMLDivElement | null>;
  engine: EngineRef;
  panelOpen: RefObject<boolean>;
  regionData: RefObject<RegionMapData | null>;
  outlines: RefObject<RegionOutlines | null>;
  graphics: Graphics;
  setStats: Setter<EngineStats | null>;
  hoverStore: HoverStore;
  setSelection: Setter<Selection | null>;
  setCodexRegion: Setter<string | null>;
  track: Track;
  setRegionAnchors: Setter<RegionOutlines["anchors"]>;
  loadMine: RefObject<(() => Promise<void>) | null>;
  setMine: Setter<Map<string, MineRow>>;
  eliteRef: RefObject<boolean>;
  onIndexReplaced: () => void;
}): void {
  useEffect(() => {
    const el = host.current;
    if (!el || graphics.tier === "none") return;
    const pool = new Map<string, HTMLDivElement>();
    const e = new GalaxyEngine(el, {
      tier: graphics.tier,
      onStats: setStats,
      onHover: hoverStore.set,
      onSelect: setSelection,
      onIndexReplaced,
      onPlaneClick: (g) => {
        // The Codex mode: a click on the map picks the region under it.
        const data = regionData.current;
        if (!data) return;
        const name = data.regions[regionIndexForCoords(data, g.x, g.z)];
        // Same region, other spelling ("The Formidine Rift" from the list, "Formidine Rift" from the
        // map): keep the current one, or a missed marker refetched and re-framed the region (tester
        // report, 2026-09-30: "if you miss a dot everything resets").
        if (name) setCodexRegion((cur) => (cur && regionJoinKey(cur) === regionJoinKey(name) ? cur : name));
      },
      room: () => mapRoom(el, panelOpen.current),
      // Names: placed without overlaps, written straight into the DOM (every rendered frame).
      onLabels: (labels) => {
        const layer = labelLayer.current;
        if (!layer) return;
        const placed = placeLabels(
          labels.map((l) => ({ ...l, w: l.box?.w ?? labelWidth(l), h: l.box?.h ?? LABEL_H })),
          { width: el.clientWidth - (panelOpen.current ? 380 : 0), height: el.clientHeight },
        );
        const byId = new Map(labels.map((l) => [l.id, l]));
        const seen = new Set<string>();
        for (const p of placed) {
          const l = byId.get(p.id)!;
          if (l.box) continue;
          seen.add(p.id);
          let div = pool.get(p.id);
          if (!div) {
            div = document.createElement("div");
            layer.appendChild(div);
            pool.set(p.id, div);
          }
          if (div.textContent !== l.text) div.textContent = l.text;
          const cls = `g3d-label g3d-label--${l.kind}`;
          if (div.className !== cls) div.className = cls;
          // These are centred on their anchor by their own width (CSS): a badge's tail points at the dot below it.
          const own = CENTRED.has(l.kind);
          const left = own ? l.x : p.left;
          const top = own ? l.y : p.top;
          if (l.kind === "edge") {
            div.style.setProperty("--turn", `${l.turn ?? 0}deg`);
            div.onclick ??= () => e.showSelected();
            div.title = "Fly to it";
          }
          div.style.transform = `translate(${Math.round(left)}px, ${Math.round(top)}px)`;
          div.style.display = "";
        }
        // Hidden, kept for the next frame — but a system's label is one div per system ever named, so
        // past a screenful the hidden ones go rather than pile up for the session (plan 2.5, Opus 23).
        for (const [id, div] of pool) {
          if (seen.has(id)) continue;
          if (pool.size > LABEL_POOL_MAX) {
            div.remove();
            pool.delete(id);
          } else div.style.display = "none";
        }
      },
    });
    engine.current = e;
    // Before the camera: the other controls do not go below the plane, and would turn a view from there.
    e.setEliteControls(eliteRef.current);
    if (keptCamera) {
      e.controls.target.fromArray(keptCamera.target);
      e.camera.position.fromArray(keptCamera.position);
      e.controls.update();
      e.invalidate();
    }
    // The system picked before the map was let go: its marker and card again.
    const keptSelection = keptValue<Selection | null>("galaxy.selection");
    if (keptSelection) e.select(keptSelection);
    const debugHandle = {
      stats: () => e.getStats(),
      bench: (n?: number) => e.bench(n),
      camera: () => ({
        target: e.controls.target.toArray().map(Math.round),
        distance: Math.round(e.controls.getDistance()),
        tiltDeg: Math.round((e.controls.getPolarAngle() * 180) / Math.PI),
      }),
      view: (k: "top" | "tilted" | "core" | "sol") => e.view(k),
      targets: () => e.debugTargets(),
      marker: (layer: string) => e.debugMarker(layer),
      filter: () => e.debugFilter(),
      /** For tests: move the camera to a target (game coordinates) at a distance, top-down. */
      lookAt: (x: number, y: number, z: number, distance: number) => {
        e.cancelFlight();
        e.controls.target.set(x, y, -z);
        e.camera.position.set(x, y + distance, -z + 1);
        e.controls.update();
        e.invalidate();
      },
      /** For tests: the camera at one point looking at another (game coordinates). */
      pose: (cam: [number, number, number], target: [number, number, number]) => {
        e.cancelFlight();
        e.controls.target.set(target[0], target[1], -target[2]);
        e.camera.position.set(cam[0], cam[1], -cam[2]);
        e.controls.update();
        e.invalidate();
      },
      /** For tests: whether the EDAstro easter egg is showing, and how strongly. */
      egg: () => e.debugEgg(),
    };
    const win = window as unknown as { __galaxy?: unknown };
    win.__galaxy = debugHandle;

    void e.load();
    // Backdrop: the region outlines, and the game's picture of the Milky Way (placed by the same pin as the 2D map).
    // Each as soon as it is ready: Find's region names must not wait for the picture.
    void track(
      "regions",
      fetch("/api/region-map")
        .then(jsonOrNull<RegionMapData>)
        .catch(() => null),
    ).then((regions) => {
      if (engine.current !== e) return;
      regionData.current = regions;
      outlines.current = regions ? regionOutlines(regions) : null;
      e.setBackdrop(null, outlines.current);
      setRegionAnchors(outlines.current?.anchors ?? []);
    });
    // The Milky Way as clouds in 3D, made from the picture (owner, 2026-10-04 / 2026-11-12), fewer on the light tier.
    const light = graphics.tier === "light";
    void galaxyPictureSprites(light ? { emission: 40_000, dust: 12_000 } : { emission: 140_000, dust: 40_000 })
      .catch(() => null)
      .then((got) => {
        if (engine.current !== e || !got) return;
        // the rect from the picture itself; the clouds' frame is the smaller copy they were worked out on
        const f = got.frame;
        const r = galaxyImageRect(got.image.width, got.image.height);
        const rect = {
          x0: xForRegionPx(r.x),
          x1: xForRegionPx(r.x + r.width),
          zTop: zForRegionPz(REGION_MAP_SIZE - 1 - r.y),
          zBottom: zForRegionPz(REGION_MAP_SIZE - 1 - (r.y + r.height)),
        };
        // The picture, faint on the plane, fills the gaps between the clouds seen from above; edge-on
        // the plane is a line and the clouds carry it (owner, 2026-10-04: "less patchiness").
        e.setBackdrop({ url: got.image.url, ...rect }, null);
        e.setClouds(got.sprites, { ...rect, width: f.width, height: f.height }, CLOUD_SPRITE_STRIDE);
      });

    // The commander's own systems (again whenever the route poll says they changed).
    loadMine.current = () =>
      fetch("/api/galaxy/mine")
        .then(jsonOrNull<GalaxyMineDTO>)
        .then((d) => {
          if (d && engine.current === e) setMine(new Map(d.systems.map((s) => [String(s.addr), s])));
        })
        .catch(() => {});
    // The first read only: later ones (after a jump) refresh markers already there.
    void track("your systems", loadMine.current());

    const onResize = () => e.resize();
    const onKey = (ev: KeyboardEvent) => {
      /*
        Only while the map is in front, and not an Escape that closes something else first (a menu, a dialog, the Find
        list): it dropped the selection from behind other tabs too (review 2026-11-10 F6).
      */
      if (ev.key !== "Escape" || ev.defaultPrevented || el.clientWidth === 0) return;
      if (ev.target instanceof Element && ev.target.closest("input, textarea, select, [role='dialog'], [role='menu']")) return;
      e.select(null);
    };
    window.addEventListener("resize", onResize);
    window.addEventListener("keydown", onKey);
    const ro = new ResizeObserver(onResize);
    ro.observe(el);
    return () => {
      window.removeEventListener("resize", onResize);
      window.removeEventListener("keydown", onKey);
      ro.disconnect();
      engine.current = null;
      keptCamera = { target: e.controls.target.toArray(), position: e.camera.position.toArray() };
      // The handle closes over the engine: left on window it kept the whole galaxy alive after the tab closed.
      if (win.__galaxy === debugHandle) delete win.__galaxy;
      e.dispose();
      pool.forEach((d) => d.remove());
    };
  }, [
    graphics.tier,
    track,
    setSelection,
    setCodexRegion,
    hoverStore,
    engine,
    host,
    labelLayer,
    loadMine,
    onIndexReplaced,
    outlines,
    panelOpen,
    regionData,
    setMine,
    setRegionAnchors,
    setStats,
    eliteRef,
  ]);
}
