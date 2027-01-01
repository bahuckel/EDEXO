/*
  The galaxy map's mouse: GPU picking of close-up systems, the marker and ring under the pointer, hover and click
  (1.4.4 class refactor: moved out of GalaxyEngine.ts, which keeps the state and the pointer listeners as one-line
  arrow fields).
*/
import * as THREE from "three";
import { TILE_STEP_LY, cellMin } from "../../shared/galaxyGrid";
import { distanceToOpen } from "./clusters";
import { isCrowd, placeMarker } from "./engineMarkers";
import { groupAt } from "./engineGroups";
import { fetchNames } from "./engineLabels";
import { raise, turn } from "./engineControls";
import { PIN_HEAD_R, PIN_HEAD_UP, pinScale } from "./pointers";
import { pointAt } from "./engineReach";
import type { HoverInfo, MarkerItem, TileEntry } from "./engineTypes";
import type { GalaxyEngine } from "./GalaxyEngine";

/** The marker under a screen point: highest-priority layer first, nearest inside its dot. */
function markerAt(
  eng: GalaxyEngine,
  x: number,
  y: number,
): { layer: string; item: MarkerItem; sx: number; sy: number; d: number } | null {
  const w = eng.host.clientWidth;
  const h = eng.host.clientHeight;
  const v = new THREE.Vector3();
  const layers = [...eng.markerLayers.entries()]
    .filter(([, l]) => l.points.visible)
    .sort((a, b) => b[1].priority - a[1].priority);
  for (const [name, l] of layers) {
    let best = -1;
    let bestD = Infinity;
    const farthest = isCrowd(name, l.look) ? eng.reach.uReach.value : Infinity;
    for (let i = 0; i < l.items.length; i++) {
      const m = l.items[i]!;
      v.set(m.x, m.y, -m.z);
      if (v.distanceTo(eng.camera.position) > farthest) continue;
      v.project(eng.camera);
      if (v.z > 1 || v.z < -1) continue;
      const sx = ((v.x + 1) / 2) * w;
      const sy = ((1 - v.y) / 2) * h;
      l.sx[i] = sx;
      l.sy[i] = sy;
      // At least 8 px from the centre: a small dot is still something a hand has to hit.
      let d = Math.hypot(sx - x, sy - y);
      let reach = Math.max(8, m.size / 2 + 4);
      if (l.look === "pin") {
        // Its tip, or its head over it.
        const tall = m.size * pinScale(eng.markerScale.value);
        const head = Math.hypot(sx - x, sy - tall * PIN_HEAD_UP - y);
        reach = Math.max(8, tall * PIN_HEAD_R + 3);
        d = Math.min(d, head);
      }
      if (d <= reach && d < bestD) {
        best = i;
        bestD = d;
      }
    }
    if (best >= 0) return { layer: name, item: l.items[best]!, sx: l.sx[best]!, sy: l.sy[best]!, d: bestD };
  }
  return null;
}

/** GalaxyEngine.pickSystem: the tile system under a screen point, from a 9 × 9 window of ids. */
export function pickSystem(eng: GalaxyEngine, x: number, y: number): { tile: TileEntry; index: number } | null {
  if (!eng.slots.size) return null;
  const w = eng.host.clientWidth;
  const h = eng.host.clientHeight;
  const cam = eng.pickCamera;
  cam.copy(eng.camera);
  cam.setViewOffset(w, h, Math.round(x) - 4, Math.round(y) - 4, 9, 9);
  cam.updateProjectionMatrix();
  cam.updateMatrixWorld(true);
  /*
    Only the tiles the 9 x 9 px cone under the cursor passes through (owner, 2026-10-06: "will making
    systems only around the mouse clickable improve performance?"). The pass drew every shown tile —
    up to six million points — on each mouse move to read 81 pixels; the cone crosses a handful. The
    map itself is drawn as before.
  */
  eng.pickFrustum.setFromProjectionMatrix(
    eng.tmpMat.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse),
  );
  const skipped: THREE.Points[] = [];
  for (const t of eng.tiles.values()) {
    if (t.pick.visible && !eng.pickFrustum.intersectsBox(t.box)) {
      t.pick.visible = false;
      skipped.push(t.pick);
    }
  }
  const r = eng.renderer;
  r.setRenderTarget(eng.pickTarget);
  r.setClearColor(0x000000, 0);
  r.clear(true, true, false);
  r.render(eng.pickScene, cam);
  for (const p of skipped) p.visible = true;
  r.setRenderTarget(null);
  r.setClearColor(0x05040a, 1);
  const px = new Uint8Array(9 * 9 * 4);
  r.readRenderTargetPixels(eng.pickTarget, 0, 0, 9, 9, px);
  let best: { tile: TileEntry; index: number } | null = null;
  let bestD = Infinity;
  for (let row = 0; row < 9; row++) {
    for (let col = 0; col < 9; col++) {
      const o = (row * 9 + col) * 4;
      const id = ((px[o]! << 24) | (px[o + 1]! << 16) | (px[o + 2]! << 8) | px[o + 3]!) >>> 0;
      if (!id) continue;
      const tile = eng.slots.get(id >>> 20);
      const index = id & 0xfffff;
      if (!tile || index >= tile.count) continue;
      const d = (row - 4) ** 2 + (col - 4) ** 2;
      if (d < bestD) {
        best = { tile, index };
        bestD = d;
      }
    }
  }
  return best;
}

export function systemPosition(t: TileEntry, i: number): { x: number; y: number; z: number } {
  const m = cellMin(t.cell);
  return {
    x: m.x + (t.positions[i * 3]! + 32768) * TILE_STEP_LY,
    y: m.y + (t.positions[i * 3 + 1]! + 32768) * TILE_STEP_LY,
    z: m.z + (t.positions[i * 3 + 2]! + 32768) * TILE_STEP_LY,
  };
}

export function setHover(eng: GalaxyEngine, h: HoverInfo | null): void {
  const same =
    (h === null && eng.hovered === null) ||
    (h &&
      eng.hovered &&
      h.kind === eng.hovered.kind &&
      h.x === eng.hovered.x &&
      h.y === eng.hovered.y &&
      (h.kind !== "system" || (eng.hovered.kind === "system" && h.name === eng.hovered.name)));
  if (same) return;
  eng.hovered = h;
  eng.opts.onHover?.(h);
}

export function onPointerDown(eng: GalaxyEngine, ev: PointerEvent): void {
  eng.down = { x: ev.offsetX, y: ev.offsetY, t: performance.now(), button: ev.button };
  if (eng.elite && ev.button === 2) {
    eng.rightDrag = { x: ev.clientX, y: ev.clientY };
    eng.flight = null;
    eng.renderer.domElement.setPointerCapture?.(ev.pointerId);
  }
}

export function onPointerUp(eng: GalaxyEngine, ev: PointerEvent): void {
  if (ev.button === 2) eng.rightDrag = null;
  const d = eng.down;
  eng.down = null;
  if (!d || d.button !== 0 || ev.button !== 0) return;
  if (Math.hypot(ev.offsetX - d.x, ev.offsetY - d.y) > 5 || performance.now() - d.t > 500) return;
  click(eng, ev.offsetX, ev.offsetY);
}

export function onPointerMove(eng: GalaxyEngine, ev: PointerEvent): void {
  // Elite controls: right drag turns (left-right) and raises / lowers the cross-hair (up-down).
  if (eng.elite && eng.rightDrag && ev.buttons & 2) {
    const dx = ev.clientX - eng.rightDrag.x;
    const dy = ev.clientY - eng.rightDrag.y;
    eng.rightDrag = { x: ev.clientX, y: ev.clientY };
    turn(eng, -dx * 0.006);
    raise(eng, dy * eng.camera.position.distanceTo(eng.controls.target) * 0.003);
    return;
  }
  // A finger has no place over the map between two touches: the circle stays in the middle for it.
  if (ev.pointerType !== "touch") pointAt(eng, ev.offsetX, ev.offsetY);
  if (ev.buttons) return;
  // The loop takes it on its next frame; whether anything is drawn is up to the hover (hoverAt).
  eng.hoverQueued = { x: ev.offsetX, y: ev.offsetY };
}

export function onPointerLeave(eng: GalaxyEngine): void {
  eng.hoverQueued = null;
  setHover(eng, null);
  placeMarker(eng.hoverMarker, null);
  eng.invalidate();
}

/**
 * A marker dot and a group ring can both be under the cursor (the commander's thousands of dots sit
 * under the Bubble's rings); the one whose centre is nearer wins, so aiming at a ring opens the ring.
 */
function nearerOf(eng: GalaxyEngine, x: number, y: number) {
  const mk = markerAt(eng, x, y);
  const g = groupAt(eng, x, y);
  if (mk && g)
    return mk.d <= Math.hypot(g.sx - x, g.sy - y)
      ? { mk, g: null }
      : { mk: null, g };
  return { mk, g };
}

/**
 * What is under the mouse: a group ring first, else a system (only when close enough to tell).
 * What is under the mouse, told to the page; true when the hover marker moved (a frame is due).
 */
export function hoverAt(eng: GalaxyEngine, x: number, y: number): boolean {
  const { mk, g } = nearerOf(eng, x, y);
  if (mk) {
    const moved = placeMarker(eng.hoverMarker, mk.item);
    setHover(eng, { kind: "marker", layer: mk.layer, id: mk.item.id, x: mk.sx, y: mk.sy });
    return moved;
  }
  if (g) {
    const moved = placeMarker(eng.hoverMarker, null);
    setHover(eng, {
      kind: "group",
      level: eng.stats.level,
      count: g.count,
      top: g.top,
      name: g.name,
      x: g.sx,
      y: g.sy,
    });
    return moved;
  }
  const dist = eng.camera.position.distanceTo(eng.controls.target);
  const hit = dist <= eng.fineDistance ? eng.pickSystem(x, y) : null;
  if (!hit) {
    const moved = placeMarker(eng.hoverMarker, null);
    setHover(eng, null);
    return moved;
  }
  const ordinal = hit.tile.ordinals[hit.index]!;
  const p = systemPosition(hit.tile, hit.index);
  const moved = placeMarker(eng.hoverMarker, p);
  const name = eng.names.get(ordinal) ?? null;
  if (name === null) void fetchNames(eng, [ordinal]);
  const v = new THREE.Vector3(p.x, p.y, -p.z).project(eng.camera);
  setHover(eng, {
    kind: "system",
    ordinal,
    name,
    species: hit.tile.species[hit.index]!,
    value: hit.tile.values[hit.index]!,
    x: ((v.x + 1) / 2) * eng.host.clientWidth,
    y: ((1 - v.y) / 2) * eng.host.clientHeight,
  });
  return moved;
}

function click(eng: GalaxyEngine, x: number, y: number): void {
  const { mk, g } = nearerOf(eng, x, y);
  if (mk) {
    const m = mk.item;
    eng.select({ kind: "marker", layer: mk.layer, id: m.id, x: m.x, y: m.y, z: m.z });
    return;
  }
  if (g) {
    // A sector ring also opens its panel (its most valuable systems) while the camera flies in.
    if (eng.stats.level === 1280) eng.select({ kind: "sector", key: g.key, x: g.x, y: g.y, z: g.z });
    eng.flyTo(g, distanceToOpen(eng.stats.level));
    return;
  }
  const dist = eng.camera.position.distanceTo(eng.controls.target);
  const hit = dist <= eng.fineDistance ? eng.pickSystem(x, y) : null;
  if (hit) {
    const p = systemPosition(hit.tile, hit.index);
    eng.select({ kind: "index", ordinal: hit.tile.ordinals[hit.index]!, ...p });
    return;
  }
  if (eng.planeClickMode && eng.opts.onPlaneClick) {
    const at = planePoint(eng, x, y);
    if (at) eng.opts.onPlaneClick({ x: at.x, z: -at.z });
    return;
  }
  // Empty space from afar: a click is a way in — glide toward that point on the galactic plane.
  if (dist > eng.fineDistance) {
    const at = planePoint(eng, x, y);
    if (at) eng.flyTo({ x: at.x, y: 0, z: -at.z }, Math.max(3_000, dist * 0.35));
  } else if (eng.selected) {
    eng.select(null);
  }
}

/** Where a screen point meets the galactic plane, in three's space. */
function planePoint(eng: GalaxyEngine, x: number, y: number): THREE.Vector3 | null {
  const ndc = new THREE.Vector2((x / eng.host.clientWidth) * 2 - 1, -(y / eng.host.clientHeight) * 2 + 1);
  const ray = new THREE.Raycaster();
  ray.setFromCamera(ndc, eng.camera);
  return ray.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), 0), new THREE.Vector3());
}
