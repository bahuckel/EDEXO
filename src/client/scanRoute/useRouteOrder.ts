/**
 * The body tabs' "Scan route" order: the bodies of a system in the order the Scan route flies them. The server plans it
 * as it does for the Scan route itself; asked again when a scan, a map, a sample or a landing can have changed it, or a
 * setting of the route did.
 */
import { useEffect, useMemo, useReducer, useState } from "react";
import type { AppSnapshot, BodyComputed } from "@shared/types";
import type { ScanRouteDTO } from "@shared/dto/routeSystem.js";
import { bodyExpectedCredits } from "../bodySort";
import { jsonOrThrow } from "../http";
import { keptRouteUrl, onRouteSettings } from "./routeAsk";

/** Scans come in bursts: the route is asked for again once they have settled. */
const SETTLE_MS = 400;
/** The tabs open without the route when it takes longer (a system looked up elsewhere first). */
const WAIT_MS = 1500;
const NONE: readonly string[] = [];

/** Everything here that moves a stop: where the ship is, the bodies scanned and mapped, what is left to sample. */
function routeRev(snap: AppSnapshot | null, bodies: readonly BodyComputed[]): string {
  const map = snap?.systemMap;
  return [
    snap?.shipProximity?.originBodyKey ?? "",
    map ? `${Object.keys(map.detailsByBodyId).length}:${Math.round(map.journalExplorationSaleCreditsFocused)}` : "",
    ...bodies.map((b) => `${b.state.key}=${Math.round(bodyExpectedCredits(b))}:${b.matches.filter((m) => m.organicAnalysisComplete).length}`),
  ].join("|");
}

/**
 * The bodies' keys in the route's order (only its stops), and whether the first answer for this system is still out.
 * Asks for nothing unless `on`.
 */
export function useRouteOrder(on: boolean, snap: AppSnapshot | null, bodies: readonly BodyComputed[]): { keys: readonly string[]; waiting: boolean } {
  const addr = on ? (snap?.viewingSystemAddress ?? snap?.currentSystemAddress ?? null) : null;
  const name = (snap?.viewingSystemAddress != null ? snap.viewingSystemName : snap?.currentSystem) ?? null;
  const [got, setGot] = useState<{ addr: number; keys: readonly string[] } | null>(null);
  const [settings, settingsMoved] = useReducer((n: number) => n + 1, 0);
  useEffect(() => (on ? onRouteSettings(settingsMoved) : undefined), [on]);

  const map = snap?.systemMap;
  const origin = snap?.shipProximity?.originBodyKey;
  // eslint-disable-next-line react-hooks/exhaustive-deps -- the parts of the snapshot it reads, not every push
  const rev = useMemo(() => (on ? routeRev(snap, bodies) : ""), [on, bodies, map, origin]);
  const known = got?.addr === addr;

  useEffect(() => {
    if (addr == null) return;
    const off = new AbortController();
    const ask = () =>
      fetch(keptRouteUrl(addr, name), { signal: off.signal })
        .then(jsonOrThrow<ScanRouteDTO>)
        .then((d) => setGot({ addr, keys: d.route.order.map((id) => `${addr}:${id}`) }))
        // The order there was stays; with none the tabs are in system order.
        .catch(() => off.signal.aborted || setGot((was) => (was?.addr === addr ? was : { addr, keys: NONE })));
    const t = setTimeout(() => void ask(), known ? SETTLE_MS : 0);
    return () => {
      clearTimeout(t);
      off.abort();
    };
    // `known` only says how soon.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [addr, name, rev, settings]);

  useEffect(() => {
    if (addr == null || known) return;
    const t = setTimeout(() => setGot((was) => (was?.addr === addr ? was : { addr, keys: NONE })), WAIT_MS);
    return () => clearTimeout(t);
  }, [addr, known]);

  return { keys: known ? got!.keys : NONE, waiting: addr != null && !known };
}
