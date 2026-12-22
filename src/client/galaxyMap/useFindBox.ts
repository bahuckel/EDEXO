/*
  The galaxy map's Find box: systems from the galaxy index, region names, the layers' own points and Spansh's answer
  for a name the map has no point for, with the picked Spansh systems marked (1.4.4 refactor: moved out of
  GalaxyMap3D.tsx as it was; the box's text and open state stay in the component).
*/
import { useEffect, useMemo, useState, type RefObject } from "react";
import type { FindLayerHit } from "../galaxy3d/FindBox";
import { SEARCH_COLOUR, type SpanshFindHit } from "../galaxy3d/mapConstants";
import { GALAXY_LAYERS, layerPointText, type GalaxyLayerDTO, type GalaxyLayerKind } from "@shared/galaxyLayers.js";
import type { RegionOutlines } from "@shared/regionBorders.js";
import type { GalaxyFindDTO } from "@shared/types";
import { useKeptState } from "../useKeptState";
import { jsonOrNull } from "../http";
import type { EngineRef, ExtraData, Setter } from "./mapTypes";

/** The Find box's searches and what they found; the Spansh state is here. */
export function useFindBox({
  findText,
  setFind,
  regionAnchors,
  extraData,
  setExtraData,
  layerAsked,
  engine,
}: {
  findText: string;
  setFind: Setter<GalaxyFindDTO | null>;
  regionAnchors: RegionOutlines["anchors"];
  extraData: ExtraData;
  setExtraData: Setter<ExtraData>;
  /** The layer lists on their way, shared with useExtraLayers: each is asked for once. */
  layerAsked: RefObject<Set<GalaxyLayerKind>>;
  engine: EngineRef;
}) {
  // ------------------------------------------------------------------------------ the Find box
  useEffect(() => {
    const q = findText.trim();
    if (q.length < 2) {
      setFind(null);
      return;
    }
    let live = true;
    const t = setTimeout(() => {
      fetch(`/api/galaxy/find?q=${encodeURIComponent(q)}`)
        .then(jsonOrNull<GalaxyFindDTO>)
        .then((d) => live && setFind(d))
        .catch(() => {});
    }, 250);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [findText, setFind]);
  const findRegions = useMemo(() => {
    const q = findText.trim().toLowerCase();
    if (q.length < 2) return [];
    return regionAnchors.filter((a) => a.name.toLowerCase().includes(q)).slice(0, 5);
  }, [findText, regionAnchors]);
  /*
    The layers' own points (owner, 2026-10-05: "Blaa Eork EH-S d5-4" was on the map but Find did not know
    it): the galaxy index holds biology systems only, so a green gas giant, a POI or an NSP elsewhere is
    found here, by its label or its system. The small lists are fetched for the search even while their
    layer is off; the big ones are searched once they have been switched on.
  */
  useEffect(() => {
    if (findText.trim().length < 2) return;
    for (const kind of ["ggg", "helium", "bookmarks", "guardian", "thargoid", "planetary"] as const) {
      if (extraData[kind] || layerAsked.current.has(kind)) continue;
      layerAsked.current.add(kind);
      void fetch(`/api/galaxy/layers?kind=${kind}`)
        .then(jsonOrNull<GalaxyLayerDTO>)
        .then((d: GalaxyLayerDTO | null) => {
          if (d) setExtraData((prev) => (prev[kind] ? prev : { ...prev, [kind]: d }));
        })
        .catch(() => {})
        .finally(() => layerAsked.current.delete(kind));
    }
  }, [findText, extraData, setExtraData, layerAsked]);
  /*
    Spansh (owner, 2026-10-06: "add a spansh or EDSM API query to the search there similar to the main
    UI, the user searches for a system, it gets fetched and placed where it should be"): a system the map
    has no point for is asked of Spansh by name; picking it puts a marker at its coordinates.
  */
  const [spanshFind, setSpanshFind] = useState<{ q: string; hits: SpanshFindHit[]; busy: boolean }>({
    q: "",
    hits: [],
    busy: false,
  });
  const [spanshPicked, setSpanshPicked] = useKeptState<Map<string, SpanshFindHit>>("galaxy.spanshPicked", (kept) => kept ?? new Map());
  useEffect(() => {
    const q = findText.trim();
    if (q.length < 3) {
      setSpanshFind((f) => (f.q === "" ? f : { q: "", hits: [], busy: false }));
      return;
    }
    let live = true;
    setSpanshFind({ q, hits: [], busy: true });
    const t = setTimeout(() => {
      fetch(`/api/system/spansh-search?q=${encodeURIComponent(q)}`)
        .then(jsonOrNull<{ systems?: SpanshFindHit[]; source?: "edexo-api" | "spansh" }>)
        .then((d) => {
          const from = d?.source === "edexo-api" ? { from: "EDEXO-API" as const } : {};
          if (live) setSpanshFind({ q, hits: (d?.systems ?? []).filter((h) => h.x != null).map((h) => ({ ...h, ...from })), busy: false });
        })
        .catch(() => live && setSpanshFind({ q, hits: [], busy: false }));
    }, 600);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [findText]);
  useEffect(() => {
    engine.current?.setMarkers(
      "spansh",
      [...spanshPicked.values()].map((h) => ({
        id: String(h.systemAddress),
        x: h.x!,
        y: h.y!,
        z: h.z!,
        color: SEARCH_COLOUR,
        size: 10,
      })),
      4,
    );
  }, [spanshPicked, engine]);
  const findLayerHits = useMemo(() => {
    const q = findText.trim().toLowerCase();
    if (q.length < 2) return [];
    const hits: FindLayerHit[] = [];
    for (const l of GALAXY_LAYERS) {
      const d = extraData[l.kind];
      if (!d) continue;
      d.points.forEach((p, i) => {
        if (hits.length >= 8) return;
        const system = layerPointText(d, p).system;
        if (!p[3].toLowerCase().includes(q) && !system.toLowerCase().includes(q)) return;
        const where = { x: p[0], y: p[1], z: p[2] };
        hits.push({
          kind: l.kind,
          id: String(i),
          label: p[3],
          system: system || p[3],
          what: l.label,
          ...where,
        });
      });
    }
    return hits;
  }, [findText, extraData]);
  return { findRegions, spanshFind, spanshPicked, setSpanshPicked, findLayerHits };
}
