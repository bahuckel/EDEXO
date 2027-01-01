/**
 * Any system as a stop of the neutron route (plan 1.3.4 S-4, owner 2026-10-31: "all systems should be a viable
 * drop-off not just systems with stations, even Spansh/EDSM found systems, and those from journal"). A stop that came
 * with a name and a place only (a station's system, the ship's own, a stop kept from an older build) gets its system
 * address here, so its worth shows in the drawer like any other: from the journals' systems and the game's visited
 * list, the plotted routes, the galaxy index, then Spansh's and EDSM's name search. A hit counts only within
 * {@link NEAR_LY} of the stop's place (another system with the same name is not it).
 *
 * The galaxy index has no names to look up by, and reading through it for one held the server's only thread for 0.35 s a
 * stop: a stop's place says which cube of it to read.
 */
import { edsmAllowed, lookupMode } from "./lookupPolicy.js";
import type { GameStateStore } from "./gameState.js";
import { packCell, type TileIndex } from "./galaxyTiles.js";
import { runSliced, SLICE } from "./sliced.js";
import { cellOf } from "../shared/galaxyGrid.js";
import { findPlottedSystems } from "./navRouteLog.js";
import { searchSpanshSystemsByName } from "./spanshSystemHydration.js";
import { searchEdsmSystemsByName } from "./edsmSystemHydration.js";

export const NEAR_LY = 1;
/** The most systems one route takes, the start among them. */
export const MAX_STOPS = 20;

export type StopPoint = { name: string; x: number; y: number; z: number; address?: number };
/** A system by its name: its address, and its place when the source gives one. */
export type NamedSystem = { name: string; addr: number; x?: number; y?: number; z?: number };

export interface StopLookups {
  /** What this PC knows. */
  local: (stop: StopPoint) => NamedSystem[] | Promise<NamedSystem[]>;
  /** Spansh and EDSM, asked only for the stops nothing here knows. */
  remote?: (name: string) => Promise<NamedSystem[]>;
}

const matches = (s: NamedSystem, w: StopPoint): boolean =>
  s.name.toLowerCase() === w.name.trim().toLowerCase() &&
  s.addr > 0 &&
  (s.x == null || s.y == null || s.z == null || Math.hypot(s.x - w.x, s.y - w.y, s.z - w.z) <= NEAR_LY);

/** The stops with an address wherever one is found; the others as they came. */
export async function withStopAddresses<T extends StopPoint>(stops: readonly T[], look: StopLookups): Promise<T[]> {
  return Promise.all(
    stops.map(async (w) => {
      if (w.address != null && w.address > 0) return w;
      let hit = (await look.local(w)).find((s) => matches(s, w));
      if (!hit && look.remote) hit = (await look.remote(w.name).catch(() => [])).find((s) => matches(s, w));
      return hit ? { ...w, address: hit.addr } : w;
    }),
  );
}

/** Within this of each other (ly, each way) two stops are one system: the index keeps places to 1/32 ly. */
const SAME_PLACE_LY = 0.1;

/**
 * The stops without one that is the system just before it: planning on from a destination still in the list, the route
 * began with a hop to where the ship already is.
 */
export function withoutRepeats<T extends StopPoint>(stops: readonly T[]): T[] {
  const same = (a: StopPoint, b: StopPoint) =>
    a.address && b.address
      ? a.address === b.address
      : Math.abs(a.x - b.x) < SAME_PLACE_LY && Math.abs(a.y - b.y) < SAME_PLACE_LY && Math.abs(a.z - b.z) < SAME_PLACE_LY;
  const out: T[] = [];
  for (const s of stops) if (!out.length || !same(out[out.length - 1]!, s)) out.push(s);
  return out;
}

/** The galaxy index's systems of this name at the stop's place. */
function* indexedAt(t: TileIndex, w: StopPoint, name: string): Generator<void, NamedSystem[]> {
  const out: NamedSystem[] = [];
  const a = cellOf(w.x - NEAR_LY, w.y - NEAR_LY, w.z - NEAR_LY);
  const b = cellOf(w.x + NEAR_LY, w.y + NEAR_LY, w.z + NEAR_LY);
  for (let cx = a.cx; cx <= b.cx; cx++)
    for (let cy = a.cy; cy <= b.cy; cy++)
      for (let cz = a.cz; cz <= b.cz; cz++) {
        const [from, to] = t.ranges.get(packCell(cx, cy, cz)) ?? [0, 0];
        for (let j = from; j < to; j++) {
          if (j % SLICE === SLICE - 1) yield;
          const i = t.order[j]!;
          const [x, y, z] = t.index.pointAt(i);
          if (Math.hypot(x - w.x, y - w.y, z - w.z) > NEAR_LY || t.index.nameOf(i).toLowerCase() !== name) continue;
          out.push({ name: t.index.nameOf(i), addr: Number(t.index.id64At ? t.index.id64At(i) : t.index.systemAt(i).id64), x, y, z });
        }
      }
  return out;
}

/** The journals' systems, the game's visited list and the plotted routes, then the galaxy index. */
export function localStopLookup(
  t: TileIndex | null,
  store: GameStateStore | null,
  imported: readonly { addr: number; name: string; x: number; y: number; z: number }[],
): StopLookups["local"] {
  return async (w) => {
    const k = w.name.trim().toLowerCase();
    const is = (name: string) => name.length === k.length && name.toLowerCase() === k;
    const known: NamedSystem[] = [];
    for (const [addr, name] of store?.visitedSystems ?? []) {
      const p = is(name) ? store!.systemPositions.get(addr) : undefined;
      if (p) known.push({ name, addr, x: p.x, y: p.y, z: p.z });
    }
    for (const s of imported) if (s.name && is(s.name)) known.push(s);
    for (const p of findPlottedSystems(w.name)) known.push({ name: p.name, addr: p.address, x: p.pos[0], y: p.pos[1], z: p.pos[2] });
    return !t || known.some((s) => matches(s, w)) ? known : runSliced(indexedAt(t, w, k));
  };
}

/*
  EDEXO-API / Spansh first (searchSpanshSystemsByName: EDEXO-API while it is online), EDSM when Spansh has nothing by
  that name (EDEXO-API's "nothing" is final). Remembered for the app's life: a kept stop is planned again and again,
  and a system's address never changes. A name nobody knew is asked for again once Options lets somebody else be asked.
*/
const remembered = new Map<string, NamedSystem[]>();
const REMEMBER = 200;

export async function remoteStopLookup(name: string): Promise<NamedSystem[]> {
  const k = name.trim().toLowerCase();
  const asked = `${k}|${lookupMode()}|${edsmAllowed()}`;
  const had = remembered.get(k) ?? remembered.get(asked);
  if (had) return had;
  const exact = (n: string) => n.toLowerCase() === k;
  const sp = await searchSpanshSystemsByName(name, 25);
  let answered = sp.ok;
  let out: NamedSystem[] = sp.ok
    ? sp.systems.filter((s) => exact(s.starSystem)).map((s) => ({ name: s.starSystem, addr: s.systemAddress, x: s.x, y: s.y, z: s.z }))
    : [];
  // EDSM is EDEXO-API's backup too while it is online (lookupPolicy.ts): only when it could not be
  // asked (its "no record" is the answer) and Options allows.
  const apiAnswered = sp.ok && sp.source === "edexo-api";
  if (!out.length && !apiAnswered && edsmAllowed()) {
    const ed = await searchEdsmSystemsByName(name, 30);
    answered &&= ed.ok;
    out = ed.ok
      ? ed.systems.filter((s) => exact(s.starSystem)).map((s) => ({ name: s.starSystem, addr: s.systemAddress, x: s.x, y: s.y, z: s.z }))
      : [];
  }
  // A failed search is asked again next time; a name neither knows is not.
  if (out.length || answered) {
    if (remembered.size >= REMEMBER) remembered.delete(remembered.keys().next().value!);
    remembered.set(out.length ? k : asked, out);
  }
  return out;
}
