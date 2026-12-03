/*
  The galaxy map's Codex mode: a click picks a region, the region list is read (again while the journals replay), and
  the picked region's systems are marked and framed (1.4.4 refactor: GalaxyMap3D.tsx's effects, moved as they were).
*/
import { useEffect, useMemo } from "react";
import type { MarkerItem } from "../galaxy3d/GalaxyEngine";
import { codexColour } from "../galaxy3d/mapConstants";
import { regionJoinKey } from "@shared/regionMap.js";
import type {
  CodexMapKind,
  CodexMapRegionDTO,
  CodexMapRegionsDTO,
  CodexMapSystemDTO,
} from "@shared/dto/codexMap.js";
import { jsonOrNull } from "../http";
import type { EngineRef, Setter, Track } from "./mapTypes";

/** The Codex mode's effects; returns the picked region's summary from the list. */
export function useCodexMode({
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
}: {
  engine: EngineRef;
  codexOn: boolean;
  codexRegions: CodexMapRegionsDTO | null;
  setCodexRegions: Setter<CodexMapRegionsDTO | null>;
  codexAsk: number;
  setCodexAsk: Setter<number>;
  codexRegion: string | null;
  codexKind: CodexMapKind;
  setCodexSystems: Setter<Map<string, CodexMapSystemDTO>>;
  track: Track;
}) {
  // ------------------------------------------------------------------------------ the Codex mode
  useEffect(() => {
    engine.current?.setPlaneClickMode(codexOn);
    if (!codexOn) {
      engine.current?.setMarkers("codex", []);
      setCodexSystems(new Map());
      return;
    }
    if (!codexRegions) {
      // Not ready while the journals replay: ask again in a moment rather than leave the list empty.
      let live = true;
      let retry: ReturnType<typeof setTimeout> | undefined;
      const later = () => {
        if (live) retry = setTimeout(() => setCodexAsk((n) => n + 1), 2000);
      };
      fetch("/api/codex/regions")
        .then(jsonOrNull<CodexMapRegionsDTO>)
        .then((d) => (d ? live && setCodexRegions(d) : later()))
        .catch(later);
      return () => {
        live = false;
        clearTimeout(retry);
      };
    }
  }, [codexOn, codexRegions, codexAsk, engine, setCodexAsk, setCodexRegions, setCodexSystems]);

  useEffect(() => {
    if (!codexOn || !codexRegion) return;
    let live = true;
    // The previous region's dots go at once, not when (or if) the new region's answer arrives (1.2.19 review).
    engine.current?.setMarkers("codex", [], 3);
    setCodexSystems(new Map());
    // The region map and EDSM spell a few regions differently; the join key settles it.
    const summary = codexRegions?.regions.find((r) => r.joinKey === regionJoinKey(codexRegion));
    const name = summary?.name ?? codexRegion;
    track(
      "codex",
      fetch(`/api/codex/region?name=${encodeURIComponent(name)}&kind=${codexKind}`).then((r) =>
        r.ok ? (r.json() as Promise<CodexMapRegionDTO>) : null,
      ),
    )
      .then((d) => {
        if (!live || !d) return;
        setCodexSystems(new Map(d.systems.map((s) => [s.systemAddress, s])));
        const items: MarkerItem[] = d.systems.map((s) => ({
          id: s.systemAddress,
          x: s.x,
          y: 0,
          z: s.z,
          color: codexColour[s.status],
          size: 6,
        }));
        engine.current?.setMarkers("codex", items, 3);
        engine.current?.fitTo(d.systems);
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [codexOn, codexRegion, codexKind, codexRegions, track, engine, setCodexSystems]);

  const codexSummary = useMemo(
    () =>
      codexRegion ? codexRegions?.regions.find((r) => r.joinKey === regionJoinKey(codexRegion)) : undefined,
    [codexRegion, codexRegions],
  );
  return codexSummary;
}
