/*
  What the galaxy map's drawers draw on it: the expedition's boxels, rule rings, plan and route (and the header's
  "Next boxel" focus), the neutron route, the Jumponium and finder markers, and the finder's "A system" (1.4.4
  refactor: GalaxyMap3D.tsx's effects, moved as they were and called in the same order).
*/
import { GALAXY_FLY_EVENT, takeGalaxyFly } from "../galaxyFlyRequest";
import { useEffect, useRef, useState } from "react";
import type { EngineStats, Selection } from "../galaxy3d/GalaxyEngine";
import { EXPEDITION_FOCUS_EVENT, expeditionColours, expeditionSize, takeExpeditionFocus } from "../ExpeditionDrawer";
import type { JumpRow } from "../galaxy3d/jumpRow";
import type { FinderHit, FinderResult } from "@shared/finder";
import { neutronMarkers, NEUTRON_LINE_COLOUR, type NeutronMark } from "../galaxy3d/neutronMarks";
import type { ExpeditionFieldDTO, ExpeditionPlanDTO } from "@shared/dto/expedition";
import type { GalaxyRouteDTO } from "@shared/types";
import type { Drawer } from "../galaxy3d/mapConstants";
import { jsonOrNull } from "../http";
import type { EngineRef, Setter } from "./mapTypes";

/** The expedition's boxels, the "Next boxel" focus, the species rule's rings, and the plan's and route's lines. */
export function useExpeditionOverlays({
  engine,
  expField,
  drawer,
  setDrawer,
  stats,
  expByKey,
  expPlan,
  route,
}: {
  engine: EngineRef;
  expField: ExpeditionFieldDTO | null;
  drawer: Drawer;
  setDrawer: Setter<Drawer>;
  stats: EngineStats | null;
  expByKey: Map<string, ExpeditionFieldDTO["boxels"][number]>;
  expPlan: ExpeditionPlanDTO | null;
  route: GalaxyRouteDTO | null;
}): void {
  // The expedition field and plan: drawn while the Expedition drawer has scored something.
  useEffect(() => {
    const e = engine.current;
    if (!e) return;
    if (!expField) {
      e.setMarkers("expedition", []);
      return;
    }
    const colour = expeditionColours(expField);
    e.setMarkers(
      "expedition",
      expField.boxels.map((b) => ({
        id: b.key,
        x: b.center.x,
        y: b.center.y,
        z: b.center.z,
        color: colour.get(b.key)!,
        size: expeditionSize(b),
      })),
      2,
    );
    e.setMarkerLayerVisible("expedition", drawer === "expedition");
  }, [expField, drawer, stats?.phase, engine]);
  // Opened from the header's "Next boxel" (plan 2.7): the Expedition drawer, the camera on it, selected once scored.
  const [expFocus, setExpFocus] = useState<{
    key: string;
    center: { x: number; y: number; z: number };
    cubeLy: number;
  } | null>(null);
  useEffect(() => {
    const take = () => {
      const f = takeExpeditionFocus();
      if (f) setExpFocus(f);
    };
    take();
    window.addEventListener(EXPEDITION_FOCUS_EVENT, take);
    return () => window.removeEventListener(EXPEDITION_FOCUS_EVENT, take);
  }, []);
  const expFlown = useRef<string | null>(null);
  useEffect(() => {
    const phase = stats?.phase;
    if (!expFocus || !engine.current || !phase || phase === "loading") return;
    if (expFlown.current !== expFocus.key) {
      expFlown.current = expFocus.key;
      setDrawer("expedition");
      engine.current.flyTo(expFocus.center, Math.max(300, expFocus.cubeLy * 6));
    }
    if (expByKey.has(expFocus.key)) {
      engine.current.select({ kind: "marker", layer: "expedition", id: expFocus.key, ...expFocus.center });
      expFlown.current = null;
      setExpFocus(null);
    }
  }, [expFocus, expByKey, stats?.phase, setDrawer, engine]);

  // A picked species' position rule: a ring round every point it is measured from, while the drawer is open.
  useEffect(() => {
    const e = engine.current;
    if (!e) return;
    const rule = drawer === "expedition" ? expField?.rule : null;
    e.setCircles(
      "expedition-rule",
      rule ? rule.points.map((p) => ({ x: p.x, y: p.y, z: p.z, r: p.radiusLy })) : [],
      0x5fd8ff,
    );
  }, [expField, drawer, stats?.phase, engine]);
  useEffect(() => {
    const e = engine.current;
    if (!e) return;
    const ship = route?.position ?? null;
    e.setPathLine(
      "expedition-plan",
      expPlan && ship ? [ship, ...expPlan.stops.map((s) => s.center)] : [],
      0xffc23a,
    );
  }, [expPlan, route?.position, stats?.phase, engine]);
  // An expedition route (plan 5.2): the line from where it was scored to its end, blue beside the amber plan.
  useEffect(() => {
    const e = engine.current;
    if (!e) return;
    const to = drawer === "expedition" ? expField?.to : null;
    e.setPathLine("expedition-route", to && expField ? [expField.from, to] : [], 0x4fd0ff);
  }, [expField, drawer, stats?.phase, engine]);
}

/** The neutron route's line and stops, whichever drawer is open. */
export function useNeutronOverlay({
  engine,
  neutronHops,
  stats,
}: {
  engine: EngineRef;
  neutronHops: NeutronMark[];
  stats: EngineStats | null;
}): void {
  useEffect(() => {
    const e = engine.current;
    if (!e) return;
    e.setPathLine("neutron-route", neutronHops, NEUTRON_LINE_COLOUR);
    e.setMarkers("neutron", neutronMarkers(neutronHops), 4);
  }, [neutronHops, stats?.phase, engine]);
}

/** The Laboratory's picked body, and the finder's hits and references while its drawer is open. */
export function useDrawerMarkers({
  engine,
  jumpPicked,
  setJumpPicked,
  finderHits,
  finderRefs,
  drawer,
  stats,
}: {
  engine: EngineRef;
  jumpPicked: JumpRow | null;
  setJumpPicked: (r: JumpRow | null) => void;
  finderHits: FinderHit[];
  finderRefs: FinderResult["references"];
  drawer: Drawer;
  stats: EngineStats | null;
}): void {
  // The Laboratory lives in the Engineering tab since 1.4.7 (owner 2026-12-13: "Fold into Engineering"): a body picked
  // there is one violet-pink marker here (the commander's own scan brighter), selected and flown to once
  // (galaxyFlyRequest.ts).
  const flyTo = useRef<JumpRow | null>(null);
  useEffect(() => {
    const take = () => {
      const r = takeGalaxyFly();
      if (!r) return;
      flyTo.current = r;
      setJumpPicked(r);
    };
    take();
    window.addEventListener(GALAXY_FLY_EVENT, take);
    return () => window.removeEventListener(GALAXY_FLY_EVENT, take);
  }, [setJumpPicked]);
  useEffect(() => {
    const e = engine.current;
    if (!e) return;
    const p = jumpPicked;
    const color: [number, number, number] = p?.own ? [1, 0.55, 0.95] : [0.85, 0.4, 0.8];
    e.setMarkers("jumponium", p ? [{ id: p.id, x: p.x, y: p.y, z: p.z, color, size: 9 }] : [], 2);
    e.setMarkerLayerVisible("jumponium", p != null);
    const phase = stats?.phase;
    const f = flyTo.current;
    if (f && p && f.id === p.id && phase && phase !== "loading") {
      flyTo.current = null;
      const at = { x: p.x, y: p.y, z: p.z };
      e.flyTo(at, 300);
      e.select({ kind: "marker", layer: "jumponium", id: p.id, ...at });
    }
  }, [jumpPicked, stats?.phase, engine]);

  // The colonisation candidate search: hits in teal (fully scanned brighter), the references they are measured from in gold.
  useEffect(() => {
    const e = engine.current;
    if (!e) return;
    const on = drawer === "finder";
    e.setMarkers(
      "finder",
      on
        ? finderHits.map((h) => ({
            id: h.id64,
            x: h.x,
            y: h.y,
            z: h.z,
            color: h.fullyScanned ? [0.35, 1, 0.85] : [0.25, 0.8, 0.7],
            size: 7,
          }))
        : [],
      2,
    );
    e.setMarkers(
      "finder-ref",
      on ? finderRefs.slice(0, 2000).map((r, i) => ({ id: `ref${i}`, x: r.x, y: r.y, z: r.z, color: [1, 0.78, 0.3], size: 5 })) : [],
      1,
    );
    e.setMarkerLayerVisible("finder", on);
    e.setMarkerLayerVisible("finder-ref", on);
  }, [finderHits, finderRefs, drawer, stats?.phase, engine]);
}

/** The finder's "A system": the selection, named when the map can name it. */
export function useFinderAround({
  drawer,
  selection,
  finderHitFor,
  setFinderAround,
}: {
  drawer: Drawer;
  selection: Selection | null;
  finderHitFor: (id: string) => FinderHit | null;
  setFinderAround: Setter<{ name: string; x: number; y: number; z: number } | null>;
}): void {
  // What "A system" in the finder searches round: the selection, named by the map when it can.
  useEffect(() => {
    if (drawer !== "finder" || !selection || selection.kind === "sector") return;
    const at = { x: selection.x, y: selection.y, z: selection.z };
    if (selection.kind === "marker" && selection.layer === "finder") {
      const h = finderHitFor(selection.id);
      if (h) setFinderAround({ name: h.name, ...at });
      return;
    }
    if (selection.kind !== "index") {
      setFinderAround({ name: "Selected point", ...at });
      return;
    }
    let alive = true;
    void fetch(`/api/galaxy/system?i=${selection.ordinal}`)
      .then(jsonOrNull<{ name?: string }>)
      .then((d) => {
        if (alive) setFinderAround({ name: d?.name || "Selected system", ...at });
      })
      .catch(() => {
        if (alive) setFinderAround({ name: "Selected system", ...at });
      });
    return () => {
      alive = false;
    };
  }, [selection, drawer, finderHitFor, setFinderAround]);
}
