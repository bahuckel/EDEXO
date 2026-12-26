/**
 * "Preview boxel" of the galaxy map's side panel: every known and predicted system of the picked
 * system's boxel on the map, in its cube, until the side panel closes. The boxel's look-up (EDEXO-API, else Spansh) is
 * asked for when nobody has, and the systems it finds are added as they come.
 */
import { useCallback, useEffect, useState } from "react";
import { parseBoxel } from "@shared/boxel";
import type { BoxelPreviewDTO, BoxelPreviewSystemDTO } from "@shared/dto/boxelPreview";
import type { EngineStats, Selection } from "../galaxy3d/GalaxyEngine";
import { jsonOrThrow } from "../http";
import { useKeptState } from "../useKeptState";
import type { EngineRef } from "./mapTypes";

const POLL_MS = 5_000;
export const BOXEL_COLOURS: Record<BoxelPreviewSystemDTO["state"], [number, number, number]> = {
  visited: [0.36, 0.9, 0.46],
  known: [0.45, 0.8, 1],
  predicted: [0.86, 0.56, 1],
};
const SIZE: Record<BoxelPreviewSystemDTO["state"], number> = { visited: 9, known: 7.5, predicted: 6 };

/** One line round all twelve edges of the cube (some walked twice). */
export function cubeEdges([x, y, z]: readonly [number, number, number], s: number): { x: number; y: number; z: number }[] {
  const at = (i: number, j: number, k: number) => ({ x: x + i * s, y: y + j * s, z: z + k * s });
  return [
    at(0, 0, 0), at(1, 0, 0), at(1, 0, 1), at(0, 0, 1), at(0, 0, 0),
    at(0, 1, 0), at(1, 1, 0), at(1, 0, 0), at(1, 1, 0),
    at(1, 1, 1), at(1, 0, 1), at(1, 1, 1),
    at(0, 1, 1), at(0, 0, 1), at(0, 1, 1), at(0, 1, 0),
  ];
}

/** The boxel the camera went to: once each, also when the map is drawn again after a while behind other tabs. */
let flownTo = "";

export interface BoxelPreviewState {
  /** The boxel asked for ("Eol Prou AB-C d1-"); null: none shown. */
  prefix: string | null;
  data: BoxelPreviewDTO | null;
  error: boolean;
  show: (system: string) => void;
  hide: () => void;
}

export function useBoxelPreview({
  engine,
  stats,
  selection,
}: {
  engine: EngineRef;
  stats: EngineStats | null;
  selection: Selection | null;
}): BoxelPreviewState {
  const [asked, setAsked] = useKeptState<{ prefix: string; name: string } | null>("galaxy.boxelPreview", null);
  const [data, setData] = useState<BoxelPreviewDTO | null>(null);
  const [error, setError] = useState(false);
  const hide = useCallback(() => setAsked(null), [setAsked]);
  const show = useCallback((system: string) => {
    const b = parseBoxel(system);
    if (b) setAsked({ prefix: b.prefix, name: system });
  }, [setAsked]);
  const open = selection != null;
  useEffect(() => {
    if (!open) setAsked(null);
  }, [open, setAsked]);

  useEffect(() => {
    setData(null);
    setError(false);
    if (!asked) return void (flownTo = "");
    const ac = new AbortController();
    let timer = 0;
    let lookedUp = false;
    const read = async (): Promise<void> => {
      const d = await fetch(`/api/boxel/preview?name=${encodeURIComponent(asked.name)}`, { signal: ac.signal }).then(jsonOrThrow<BoxelPreviewDTO>);
      if (ac.signal.aborted) return;
      // Asked for once: a look-up that could not be read is "none" again.
      const ask = d.lookup.state === "none" && !lookedUp;
      setData(ask ? { ...d, lookup: { state: "queued" } } : d);
      if (d.lookup.state === "done" || (d.lookup.state === "none" && !ask)) return;
      if (ask) {
        lookedUp = true;
        const ok = await fetch(`/api/expedition/lookup?name=${encodeURIComponent(d.name)}`, { method: "POST", signal: ac.signal }).then(
          (r) => r.ok,
          () => false,
        );
        if (ac.signal.aborted) return;
        if (!ok) return setData(d);
      }
      again();
    };
    // An answer that got lost is asked for again.
    const again = (): void => {
      timer = window.setTimeout(() => {
        read().catch(() => {
          if (!ac.signal.aborted) again();
        });
      }, POLL_MS);
    };
    read().catch(() => {
      if (!ac.signal.aborted) setError(true);
    });
    return () => {
      ac.abort();
      window.clearTimeout(timer);
    };
  }, [asked]);

  const drawn = data && data.prefix === asked?.prefix ? data : null;
  useEffect(() => {
    const e = engine.current;
    if (!e) return;
    e.setMarkers(
      "boxel",
      (drawn?.systems ?? []).map((s) => ({ id: String(s.n), x: s.x, y: s.y, z: s.z, color: BOXEL_COLOURS[s.state], size: SIZE[s.state] })),
      3,
    );
    e.setPathLine("boxel", drawn?.origin ? cubeEdges(drawn.origin, drawn.cubeLy) : [], 0x8f7bd6);
    // Later answers (its look-up came in) leave the camera to you.
    if (!drawn?.origin || flownTo === drawn.prefix) return;
    flownTo = drawn.prefix;
    const half = drawn.cubeLy / 2;
    e.flyTo({ x: drawn.origin[0] + half, y: drawn.origin[1] + half, z: drawn.origin[2] + half }, Math.max(40, drawn.cubeLy * 2));
  }, [drawn, stats?.phase, engine]);

  return { prefix: asked?.prefix ?? null, data: drawn, error, show, hide };
}
