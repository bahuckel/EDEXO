/*
  The galaxy map's camera moves: the fixed views, glides, framing, and the Elite-style keys and cross-hair (1.4.4 class
  refactor: moved out of GalaxyEngine.ts, which keeps the state and the public methods as one-line calls; the control
  maths itself is in eliteControls.ts).
*/
import * as THREE from "three";
import { accentColour, buildCrosshair, CORE, SOL } from "./engineGl";
import { applyControlMode, FLIGHT_KEYS, raiseTarget, stepHeldKeys, turnAround } from "./eliteControls";
import type { MapControls } from "three/examples/jsm/controls/MapControls.js";
import type { GalaxyEngine } from "./GalaxyEngine";

/** The map controls as the engine starts them: buttons, zoom to the cursor, damping and the limits (constructor). */
export function configureControls(c: MapControls): void {
  c.target.copy(CORE);
  c.mouseButtons = { LEFT: THREE.MOUSE.PAN, MIDDLE: THREE.MOUSE.DOLLY, RIGHT: THREE.MOUSE.ROTATE };
  c.touches = { ONE: THREE.TOUCH.PAN, TWO: THREE.TOUCH.DOLLY_ROTATE };
  c.zoomToCursor = true;
  c.screenSpacePanning = false;
  c.enableDamping = true;
  c.dampingFactor = 0.12;
  c.rotateSpeed = 0.6;
  c.minDistance = 20;
  c.maxDistance = 400_000;
  c.minPolarAngle = 0;
  c.maxPolarAngle = Math.PI * 0.47;
  c.update();
}

/** GalaxyEngine.view: one of the fixed views. */
export function view(eng: GalaxyEngine, kind: "top" | "tilted" | "core" | "sol"): void {
  eng.flight = null;
  const c = eng.controls;
  const target = kind === "sol" ? SOL : kind === "core" ? CORE : c.target.clone();
  if (kind === "core" || kind === "sol") {
    const d = kind === "sol" ? 6_000 : 30_000;
    c.target.copy(target);
    eng.camera.position.set(target.x, d, target.z + 1);
  } else if (kind === "top") {
    eng.camera.position.set(target.x, target.y + eng.camera.position.distanceTo(target), target.z + 1);
  } else {
    const d = Math.max(2_000, eng.camera.position.distanceTo(target));
    // From Sol's side (three +z), 60° off vertical.
    eng.camera.position.set(target.x, target.y + d * 0.5, target.z + d * 0.866);
  }
  c.update();
  eng.invalidate();
}

/** GalaxyEngine.flyTo: a glide to a point (game coordinates), keeping the viewing angle. */
export function flyTo(eng: GalaxyEngine, g: { x: number; y: number; z: number }, distance: number, ms: number): void {
  const to = new THREE.Vector3(g.x, g.y, -g.z);
  eng.flight = {
    from: eng.controls.target.clone(),
    to,
    fromDist: eng.camera.position.distanceTo(eng.controls.target),
    toDist: Math.max(eng.controls.minDistance, distance),
    t0: performance.now(),
    ms,
  };
  eng.invalidate();
}

export function stepFlight(eng: GalaxyEngine): boolean {
  const f = eng.flight;
  if (!f) return false;
  const t = Math.min(1, (performance.now() - f.t0) / f.ms);
  const e = t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
  const dir = eng.camera.position.clone().sub(eng.controls.target).normalize();
  const target = f.from.clone().lerp(f.to, e);
  // Distance eased on a log scale: a 30 k → 600 ly flight should not spend its time far out.
  const dist = Math.exp(Math.log(f.fromDist) + (Math.log(f.toDist) - Math.log(f.fromDist)) * e);
  eng.controls.target.copy(target);
  eng.camera.position.copy(target).addScaledVector(dir, dist);
  if (t >= 1) eng.flight = null;
  return true;
}

/** GalaxyEngine.fitTo: the camera framing a set of points from above. */
export function fitTo(eng: GalaxyEngine, points: { x: number; z: number }[], margin: number): void {
  if (!points.length) return;
  let x0 = Infinity,
    x1 = -Infinity,
    z0 = Infinity,
    z1 = -Infinity;
  for (const p of points) {
    x0 = Math.min(x0, p.x);
    x1 = Math.max(x1, p.x);
    z0 = Math.min(z0, p.z);
    z1 = Math.max(z1, p.z);
  }
  const span = Math.max(x1 - x0, (z1 - z0) * eng.camera.aspect, 400);
  const d = span / 2 / Math.tan(((eng.camera.fov / 2) * Math.PI) / 180) / eng.camera.aspect;
  eng.flyTo({ x: (x0 + x1) / 2, y: 0, z: (z0 + z1) / 2 }, d * margin);
}

/** GalaxyEngine.setEliteControls: the Elite-style controls on or off. */
export function setEliteControls(eng: GalaxyEngine, on: boolean): void {
  if (on === eng.elite) return;
  eng.elite = on;
  eng.keys.clear();
  eng.rightDrag = null;
  applyControlMode(eng.controls, eng.camera, on);
  if (!eng.crosshair) eng.crosshair = makeCrosshair(eng);
  eng.crosshair.visible = on;
  eng.invalidate();
}

/** A flight key held in Elite mode (GalaxyEngine.onKeyDown). */
export function onKeyDown(eng: GalaxyEngine, ev: KeyboardEvent): void {
  if (!eng.elite || ev.ctrlKey || ev.altKey || ev.metaKey) return;
  const t = ev.target as HTMLElement | null;
  if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
  const k = ev.code;
  if (!FLIGHT_KEYS.includes(k)) return;
  // Hidden (a tab behind another): the keys belong to whatever is in front.
  if (!eng.host.offsetParent && getComputedStyle(eng.host).position !== "fixed") return;
  eng.keys.add(k);
  eng.flight = null;
  ev.preventDefault();
  eng.invalidate();
}

/** Right drag in Elite mode: turn round the cross-hair (radians), then raise it (ly). eliteControls.ts. */
export function turn(eng: GalaxyEngine, angle: number): void {
  turnAround(eng.controls, eng.camera, angle);
  eng.invalidate();
}

export function raise(eng: GalaxyEngine, dy: number): void {
  raiseTarget(eng.controls, eng.camera, dy);
  eng.invalidate();
}

/** One frame of held keys (eliteControls.ts). */
export function stepKeys(eng: GalaxyEngine, now: number): void {
  const dt = eng.keyT ? Math.min(0.1, (now - eng.keyT) / 1000) : 1 / 60;
  eng.keyT = now;
  stepHeldKeys(eng.keys, eng.controls, eng.camera, dt);
  eng.needsRender = true;
}

/** The cross-hair (engineGl.ts), on the overlay. */
function makeCrosshair(eng: GalaxyEngine): THREE.Group {
  const g = buildCrosshair(accentColour());
  eng.overlay.add(g);
  return g;
}
