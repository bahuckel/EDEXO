/**
 * The marks between Status.json writes (owner, 2026-11-04: "the circles on-screen are getting updated every 3
 * seconds"). The heading and pitch are the HUD's, live; the position is Status.json's, which the game writes only every
 * few seconds while the ship moves (the HUD's own latitude has 4 decimals, about 16 m a step on his planet: too coarse
 * to place a plant by). Between writes the marks move by the ship's own motion, its speed taken from the last two
 * writes, for no longer than the gap between them, so a ship that stopped (and so wrote nothing new) drifts on for one
 * gap at most and then stays.
 *
 * With the HUD read through EDEXO's DLL the place comes from its latitude and longitude too, in those steps of 16 m or
 * more, several a second. Between two steps come maps with a new heading alone: the motion goes on through them, and the
 * speed is taken over more than one step.
 */
import type { ExoMinimapDTO } from "@shared/types";

type Map = ExoMinimapDTO;

export interface GlideState {
  map: Map;
  atMs: number;
  /** Metres a second the ship moves east and north, and climbs; 0 until two writes are seen. */
  vE: number;
  vN: number;
  vUp: number;
  /** How long the motion is carried on: the gap between the last two writes. */
  holdMs: number;
  /** Where the ship was lately, in metres from some place, the last one at `atMs`. */
  way: { atMs: number; e: number; n: number; up: number | null }[];
}

/** Gaps longer than this are not one movement (a pause, a reconnect): no speed from them. */
const MAX_GAP_MS = 6000;
/** Faster than this is a jump of the reference (another body, a teleport of the fix), not flight near the ground. */
const MAX_SPEED_MS = 400;
/** The speed is taken over this long where more than one step falls into it. */
const WAY_MS = 1500;
/** With steps closer together than this the motion is carried on a little longer than one: they do not come evenly. */
const STEPS_MS = 1000;
const STEP_HOLD_MS = 500;

/** The ship's shift between two maps: the move of a mark both hold, the other way round. */
function shift(prev: Map, next: Map): { e: number; n: number } | null {
  for (const m of next.marks) {
    const p = prev.marks.find((x) => x.kind === m.kind && x.name === m.name && x.label === m.label && Math.abs(x.eastM - m.eastM) + Math.abs(x.northM - m.northM) < 200);
    if (p) return { e: p.eastM - m.eastM, n: p.northM - m.northM };
  }
  return null;
}

/** A new map from the server: the speed from the last one. */
export function nextGlide(prev: GlideState | null, map: Map, nowMs: number): GlideState {
  const up = map.altitudeM ?? null;
  const still = { map, atMs: nowMs, vE: 0, vN: 0, vUp: 0, holdMs: 0, way: [{ atMs: nowMs, e: 0, n: 0, up }] };
  if (!prev) return still;
  const gap = nowMs - prev.atMs;
  if (!(gap > 0) || gap > MAX_GAP_MS) return still;
  const d = shift(prev.map, map);
  if (!d) return still;
  const last = prev.way[prev.way.length - 1]!;
  // The same place, soon after: between two steps of the HUD's. Written anew by Status.json, it is a ship that stands.
  if (d.e === 0 && d.n === 0 && up === last.up && gap < Math.min(STEPS_MS, 2 * prev.holdMs)) return { ...prev, map };
  const here = { atMs: nowMs, e: last.e + d.e, n: last.n + d.n, up };
  const way = [...prev.way.filter((p) => p === last || nowMs - p.atMs <= WAY_MS), here];
  const from = way[0]!;
  const dt = nowMs - from.atMs;
  const vE = ((here.e - from.e) * 1000) / dt;
  const vN = ((here.n - from.n) * 1000) / dt;
  if (Math.hypot(vE, vN) > MAX_SPEED_MS) return still;
  const vUp = from.up != null && up != null ? ((up - from.up) * 1000) / dt : 0;
  return { map, atMs: nowMs, vE, vN, vUp, holdMs: gap < STEPS_MS ? Math.max(gap, STEP_HOLD_MS) : gap, way };
}

/** The map as it stands now: every mark moved back by the ship's travel since the last write. */
export function glidedMap(g: GlideState | null, nowMs: number): Map | null {
  if (!g) return null;
  const t = Math.max(0, Math.min(nowMs - g.atMs, g.holdMs)) / 1000;
  if (t === 0 || (g.vE === 0 && g.vN === 0 && g.vUp === 0)) return g.map;
  const de = g.vE * t;
  const dn = g.vN * t;
  return {
    ...g.map,
    ...(g.map.altitudeM != null ? { altitudeM: Math.max(0, g.map.altitudeM + g.vUp * t) } : {}),
    marks: g.map.marks.map((m) => {
      const eastM = m.eastM - de;
      const northM = m.northM - dn;
      return { ...m, eastM, northM, distanceM: Math.hypot(eastM, northM) };
    }),
  };
}
