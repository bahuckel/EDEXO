/*
  The galaxy map's names: system names fetched from the index, the systems chosen to be named, and every label (plan
  stops, badges, regions, groups, systems) placed on the screen for the page (1.4.4 class refactor: moved out of
  GalaxyEngine.ts, which keeps the state).
*/
import * as THREE from "three";
import { TILE_STEP_LY, cellMin } from "../../shared/galaxyGrid";
import { formatCount } from "./clusters";
import { NAMES_MAX, NAMES_RETRY_MS, SYSTEM_DISTANCE } from "./engineGl";
import { pinAt } from "./engineMarkers";
import { inReach } from "./engineReach";
import { edgeArrow, PIN_PX, pinScale } from "./pointers";
import type { EngineLabel } from "./engineTypes";
import type { GalaxyEngine } from "./GalaxyEngine";

/**
 * Whether the names come from the index the map was drawn from: one downloaded meanwhile has another number of systems
 * (with the same number it holds the same ones, only newer stars and planets).
 */
export function sameIndex(drawn: { overviewPoints: number; stride: number }, systems: string | null): boolean {
  const n = Number(systems);
  return !n || !drawn.overviewPoints || Math.ceil(n / drawn.stride) === drawn.overviewPoints;
}

export async function fetchNames(eng: GalaxyEngine, ordinals: number[]): Promise<void> {
  const want = ordinals.filter((o) => !eng.names.has(o) && !eng.namesMissing.has(o));
  if (!want.length || eng.namesInflight || Date.now() < eng.namesRetryAt) return;
  eng.namesInflight = true;
  let added = false;
  try {
    const asked = want.slice(0, 400);
    const r = await fetch(`${eng.api}/api/galaxy/names?i=${asked.join(",")}`, {
      signal: eng.requests.signal,
    });
    if (r.ok && !sameIndex(eng.stats, r.headers.get("x-galaxy-systems"))) {
      if (!eng.disposed) eng.opts.onIndexReplaced?.();
      return;
    }
    const got = r.ok ? ((await r.json()) as Record<string, string>) : null;
    if (!got) eng.namesRetryAt = Date.now() + NAMES_RETRY_MS;
    if (got && !eng.disposed) {
      for (const [k, v] of Object.entries(got)) {
        eng.names.set(Number(k), v);
        added = true;
      }
      for (const o of asked) if (!(String(o) in got)) eng.namesMissing.add(o);
      if (eng.namesMissing.size > NAMES_MAX) eng.namesMissing.clear();
      // A long session of flying about asks for tens of thousands; the oldest go (plan 2.5).
      if (eng.names.size > NAMES_MAX) {
        for (const k of eng.names.keys()) {
          eng.names.delete(k);
          if (eng.names.size <= NAMES_MAX * 0.8) break;
        }
      }
    }
  } catch {
    // Labels wait for the next try, a few seconds on.
    eng.namesRetryAt = Date.now() + NAMES_RETRY_MS;
  } finally {
    eng.namesInflight = false;
    // Only a new name redraws the tooltip: a failure redrawn at once asked again on the next frame.
    if (!eng.disposed && added) {
      eng.hovered = null; // let the tooltip pick up the name
      if (eng.hoverQueued === null && eng.lastMouse) eng.hoverQueued = eng.lastMouse;
      eng.invalidate();
    }
  }
}

/**
 * Which systems get their names on screen when close: the most valuable and most varied on screen,
 * up to 40, chosen when the camera settles (a full pass over the nearby tiles is ~10 ms).
 */
export function chooseSystemLabels(eng: GalaxyEngine): void {
  const dist = eng.camera.position.distanceTo(eng.controls.target);
  if (!eng.labelsOn || dist > SYSTEM_DISTANCE) {
    eng.systemLabels = [];
    return;
  }
  const vp = new THREE.Matrix4().multiplyMatrices(
    eng.camera.projectionMatrix,
    eng.camera.matrixWorldInverse,
  );
  const e = vp.elements;
  const t = eng.controls.target;
  const cands: {
    ordinal: number;
    x: number;
    y: number;
    z: number;
    value: number;
    species: number;
    score: number;
  }[] = [];
  for (const tile of eng.tiles.values()) {
    if (!tile.points.visible) continue;
    const m = cellMin(tile.cell);
    const cx = m.x + 640;
    const cz = m.z + 640;
    if (Math.hypot(cx - t.x, cz + t.z) > dist * 3 + 1280) continue;
    for (let i = 0; i < tile.count; i++) {
      const x = m.x + (tile.positions[i * 3]! + 32768) * TILE_STEP_LY;
      const y = m.y + (tile.positions[i * 3 + 1]! + 32768) * TILE_STEP_LY;
      const z = -(m.z + (tile.positions[i * 3 + 2]! + 32768) * TILE_STEP_LY);
      const cw = e[3]! * x + e[7]! * y + e[11]! * z + e[15]!;
      if (cw <= 0) continue;
      const sx = (e[0]! * x + e[4]! * y + e[8]! * z + e[12]!) / cw;
      const sy = (e[1]! * x + e[5]! * y + e[9]! * z + e[13]!) / cw;
      if (sx < -0.95 || sx > 0.95 || sy < -0.9 || sy > 0.9) continue;
      if (!inReach(eng, ((sx + 1) / 2) * eng.host.clientWidth, ((1 - sy) / 2) * eng.host.clientHeight, cw)) continue;
      const value = tile.values[i]!;
      if (value < eng.pointUniforms.uMinValue.value) continue;
      // With a filter on, only what has the thing is named.
      if (eng.filterBits && !tile.match[i]) continue;
      const species = tile.species[i]!;
      // Valuable first, then varied, then near the middle of the screen.
      const score = Math.log1p(value) * 3 + species - Math.hypot(sx, sy) * 2;
      cands.push({ ordinal: tile.ordinals[i]!, x, y, z: -z, value, species, score });
    }
  }
  cands.sort((a, b) => b.score - a.score);
  eng.systemLabels = cands.slice(0, 40);
  void fetchNames(eng, eng.systemLabels.map((c) => c.ordinal));
}

/** Inside this distance the bookmarks' names stand under their pins. */
const BOOKMARK_NAMES_LY = 12_000;

/** The chosen system's name under its mark; out of view, an arrow at the map's edge that points to it. */
function chosenLabel(eng: GalaxyEngine, w: number, h: number, out: EngineLabel[]): void {
  const s = eng.selected;
  if (!s) return;
  const v = new THREE.Vector3(s.x, s.y, -s.z).applyMatrix4(eng.camera.matrixWorldInverse);
  const behind = v.z > -eng.camera.near;
  // Behind the camera the picture shows it the wrong way round: the way to it is sideways and up as it lies.
  const way = behind ? { x: w / 2 + v.x * 1e3, y: h / 2 - v.y * 1e3 } : null;
  v.applyMatrix4(eng.camera.projectionMatrix);
  const at = way ?? { x: ((v.x + 1) / 2) * w, y: ((1 - v.y) / 2) * h };
  const room = eng.opts.room?.() ?? { left: 0, top: 0, right: w, bottom: h };
  const text = eng.selectedName ?? "";
  const edge = edgeArrow({ ...at, behind }, room, { width: w, height: h });
  if (edge) out.push({ id: "edge", kind: "edge", text: text || "Selected", x: edge.x, y: edge.y, turn: edge.turn, priority: 4e9 });
  else {
    if (text) out.push({ id: "chosen", kind: "chosen", text, x: at.x, y: at.y + 32, priority: 3e9 });
    // The mark and its arrow: no system's or bookmark's name over them, a badge or a stop's number may be.
    out.push({ id: "mark", kind: "mark", text: "", x: at.x, y: at.y - 12, box: { w: 46, h: 56 }, priority: 1.6e9 });
  }
}

function bookmarkNames(eng: GalaxyEngine, w: number, h: number, out: EngineLabel[]): void {
  const v = new THREE.Vector3();
  for (const [name, l] of eng.markerLayers) {
    if (l.look !== "pin" || !l.points.visible) continue;
    for (const m of l.items) {
      if (!m.label || m.label === eng.selectedName) continue;
      v.set(m.x, m.y, -m.z).project(eng.camera);
      if (v.z > 1 || v.z < -1 || Math.abs(v.x) > 1 || Math.abs(v.y) > 1) continue;
      out.push({
        id: `${name}:${m.id}`,
        kind: "bookmark",
        text: m.label,
        x: ((v.x + 1) / 2) * w,
        y: ((1 - v.y) / 2) * h + 14,
        priority: 1.5e9,
      });
    }
  }
}

export function emitLabels(eng: GalaxyEngine): void {
  if (!eng.opts.onLabels) return;
  const w = eng.host.clientWidth;
  const h = eng.host.clientHeight;
  const v = new THREE.Vector3();
  const out: EngineLabel[] = [];
  const onScreen = (sx: number, sy: number) => sx > -50 && sx < w + 50 && sy > -20 && sy < h + 20;
  chosenLabel(eng, w, h, out);
  // The plan's stop numbers: always, and before anything else (the Names toggle hides the rest).
  eng.planStops.forEach((p, i) => {
    v.set(p.x, p.y, -p.z).project(eng.camera);
    if (v.z > 1 || v.z < -1) return;
    const sx = ((v.x + 1) / 2) * w;
    const sy = ((1 - v.y) / 2) * h;
    if (onScreen(sx, sy))
      out.push({ id: `p${i}`, kind: "plan", text: p.label, x: sx + 7, y: sy - 12, priority: 2e9 - i });
  });
  eng.badges.forEach((b, i) => {
    v.set(b.x, b.y, -b.z).project(eng.camera);
    if (v.z > 1 || v.z < -1) return;
    const sx = ((v.x + 1) / 2) * w;
    const sy = ((1 - v.y) / 2) * h;
    /*
      The anchor is the bubble's centre, a bubble's half height plus its tail above the dot: placement keeps its box
      where it is drawn (review 1.2.16), and CSS centres it there. Over a bookmark's pin it stands on the pin.
    */
    const up = 17 + (pinAt(eng, b) ? PIN_PX * pinScale(eng.markerScale.value) : 0);
    if (onScreen(sx, sy))
      out.push({ id: `b${i}`, kind: "badge", text: b.text, x: sx, y: sy - up, priority: 1.9e9 - i });
  });
  if (!eng.labelsOn) {
    eng.opts.onLabels(out);
    return;
  }
  const dist = eng.camera.position.distanceTo(eng.controls.target);
  const level = eng.stats.level;

  // Regions: always from afar; close in only the one you are in stays useful, and the groups speak.
  if (dist > 6_000) {
    for (const a of eng.anchors) {
      v.set(a.x, 0, -a.z).project(eng.camera);
      if (v.z > 1 || v.z < -1) continue;
      if (a.pixels < 3000 && dist > 60_000) continue;
      const sx = ((v.x + 1) / 2) * w;
      const sy = ((1 - v.y) / 2) * h;
      if (onScreen(sx, sy))
        out.push({
          id: `r${a.index}`,
          kind: "region",
          text: a.name,
          x: sx,
          y: sy,
          priority: 1e9 + a.pixels,
        });
    }
  }
  if (dist <= BOOKMARK_NAMES_LY) bookmarkNames(eng, w, h, out);
  // Groups: sector names (with counts) at the sector grid, counts at the finer grids.
  const byCount = [...eng.shownGroups]
    .filter((g) => onScreen(g.sx, g.sy))
    .sort((a, b) => b.count - a.count);
  for (const g of byCount.slice(0, level === 1280 ? 80 : 40)) {
    const text = level === 1280 && g.name ? `${g.name} · ${formatCount(g.count)}` : formatCount(g.count);
    out.push({
      id: `g${g.key}`,
      kind: level === 1280 && g.name ? "sector" : "count",
      text,
      x: g.sx,
      y: g.sy + g.radius + 9,
      priority: 1e6 + g.count,
    });
  }
  // Systems, when close.
  if (dist <= SYSTEM_DISTANCE) {
    for (const s of eng.systemLabels) {
      const name = eng.names.get(s.ordinal);
      if (!name || name === eng.selectedName) continue; // the chosen one has its name under its mark
      v.set(s.x, s.y, -s.z).project(eng.camera);
      if (v.z > 1 || v.z < -1) continue;
      const sx = ((v.x + 1) / 2) * w;
      const sy = ((1 - v.y) / 2) * h;
      if (onScreen(sx, sy) && inReach(eng, sx, sy, 0)) {
        out.push({
          id: `s${s.ordinal}`,
          kind: "system",
          text: name,
          x: sx + 6,
          y: sy - 11,
          priority: 1e3 + s.value,
        });
      }
    }
  }
  eng.opts.onLabels(out);
}
