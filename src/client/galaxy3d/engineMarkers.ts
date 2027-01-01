/*
  The galaxy map's rings and overlay layers: the hover, selection and ship rings, the marker layers, the route, the
  plan, path lines and plane rings (1.4.4 class refactor: moved out of GalaxyEngine.ts, which keeps the state and its
  public set* methods as one-line calls).
*/
import * as THREE from "three";
import { ringFragment, ringVertex } from "./shaders";
import { gamePolyline, markerPoints, planeCircles, removeOverlay } from "./engineOverlays";
import { liftArrow, turnShip } from "./pointers";
import { reachUniforms } from "./engineReach";
import type { MarkerItem, MarkerLook, Selection } from "./engineTypes";
import type { GalaxyEngine } from "./GalaxyEngine";

/** This session's jumps, and the planned chain of Targets. */
export const ROUTE_COLOUR = 0x12cfff;
const PLAN_LINE_COLOUR = 0xd24dff;

export function ringMaterial(eng: GalaxyEngine, base = 0): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3,
    vertexShader: ringVertex,
    fragmentShader: ringFragment,
    uniforms: { uPixelRatio: eng.ringUniforms.uPixelRatio, uBase: { value: base } },
    transparent: true,
    depthTest: false,
    depthWrite: false,
  });
}

/** A one-point ring: the hover (thin) and selection (bright) markers. */
export function makeMarker(eng: GalaxyEngine, size: number, hot: number): THREE.Points {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(new Float32Array(3), 3));
  geo.setAttribute("aCount", new THREE.BufferAttribute(new Float32Array([1]), 1));
  geo.setAttribute("aTop", new THREE.BufferAttribute(new Float32Array([1000]), 1));
  geo.setAttribute("aHot", new THREE.BufferAttribute(new Float32Array([hot]), 1));
  const p = new THREE.Points(geo, ringMaterial(eng, size));
  p.frustumCulled = false;
  p.visible = false;
  return p;
}

/** Put a marker on a point (or hide it). True when that changed what is drawn. */
export function placeMarker(m: THREE.Points, g: { x: number; y: number; z: number } | null): boolean {
  const wasVisible = m.visible;
  m.visible = !!g;
  if (!g) return wasVisible;
  const a = m.geometry.getAttribute("position") as THREE.BufferAttribute;
  if (wasVisible && a.getX(0) === g.x && a.getY(0) === g.y && a.getZ(0) === -g.z) return false;
  a.setXYZ(0, g.x, g.y, -g.z);
  a.needsUpdate = true;
  return true;
}

/** The chosen system's mark put on it, or taken away. */
export function placeChosen(eng: GalaxyEngine, sel: Selection | null): void {
  placeMarker(eng.chosenMark, sel);
  if (sel) liftArrow(eng.chosenMark, pinAt(eng, sel) || eng.badges.some((b) => sameSystem(b, sel)));
}

/** Two places of one system: the index's are rounded to 0.02 ly, a bookmark's are the journal's. */
const sameSystem = (a: { x: number; y: number; z: number }, b: { x: number; y: number; z: number }) =>
  Math.abs(a.x - b.x) < 0.1 && Math.abs(a.y - b.y) < 0.1 && Math.abs(a.z - b.z) < 0.1;

/** Whether a pin stands on this place. */
export function pinAt(eng: GalaxyEngine, g: { x: number; y: number; z: number }): boolean {
  for (const l of eng.markerLayers.values())
    if (l.look === "pin" && l.points.visible && l.items.some((m) => sameSystem(m, g))) return true;
  return false;
}

/**
 * The layers that stand for thousands of systems all over the galaxy: past what the map draws (engineReach.ts) they are
 * scenery like the rest, faint and not to be clicked. A route, a pin or a search's hits are what someone asked for.
 */
export const isCrowd = (layer: string, look: MarkerLook): boolean => look !== "pin" && /^(you|plotted|x-)/.test(layer);

/** GalaxyEngine.setMarkers: a marker layer's points replaced, or removed when empty. */
export function setMarkers(eng: GalaxyEngine, layer: string, items: MarkerItem[], priority = 1, look: MarkerLook = "dot"): void {
  const old = eng.markerLayers.get(layer);
  const wasVisible = old ? old.points.visible : true;
  if (old) {
    removeOverlay(eng.overlay, old.points);
    eng.markerLayers.delete(layer);
  }
  if (items.length) {
    const n = items.length;
    const uniforms = {
      uPixelRatio: eng.ringUniforms.uPixelRatio,
      uMarkerScale: eng.markerScale,
      uMarkerStars: eng.markerStars,
      uReach: isCrowd(layer, look) ? eng.reach.uReach : reachUniforms().uReach,
    };
    const points = markerPoints(items, uniforms, priority, wasVisible, look);
    eng.overlay.add(points);
    eng.markerLayers.set(layer, {
      items,
      look,
      points,
      sx: new Float32Array(n),
      sy: new Float32Array(n),
      priority,
    });
  }
  // A pin put on the chosen system, or taken off it.
  if (look === "pin" || old?.look === "pin") placeChosen(eng, eng.selected);
  eng.invalidate();
}

/** GalaxyEngine.setRoute: this session's jumps as a line, and the ship marker at its end. */
export function setRoute(
  eng: GalaxyEngine,
  route: { x: number; y: number; z: number }[],
  ship: { x: number; y: number; z: number } | null,
): void {
  // Polled every 10 s: the same jumps and ship rebuilt the line's geometry each time (plan 2.5).
  const sig = JSON.stringify([route, ship]);
  if (sig === eng.routeSig) return;
  eng.routeSig = sig;
  if (eng.routeLine) eng.neon.remove(eng.routeLine);
  eng.routeLine = route.length > 1 ? eng.neon.add(route, ROUTE_COLOUR) : null;
  eng.shipPos = ship;
  placeMarker(eng.shipMarker, ship);
  turnShip(eng.shipMarker, route, ship);
  eng.invalidate();
}

/** GalaxyEngine.setPlan: the planned chain's line and stops. */
export function setPlan(
  eng: GalaxyEngine,
  stops: { x: number; y: number; z: number; label: string }[],
  from: { x: number; y: number; z: number } | null,
  loop: boolean,
): void {
  if (eng.planLine) eng.neon.remove(eng.planLine);
  eng.planStops = stops;
  const pts = from && stops.length ? [from, ...stops, ...(loop ? [from] : [])] : stops;
  eng.planLine = pts.length > 1 ? eng.neon.add(pts, PLAN_LINE_COLOUR) : null;
  eng.invalidate();
}

/** GalaxyEngine.setPathLine: a named route replaced, or removed under two points. */
export function setPathLine(
  eng: GalaxyEngine,
  name: string,
  pts: { x: number; y: number; z: number }[],
  colour: number,
): void {
  const old = eng.pathLines.get(name);
  if (old) {
    eng.neon.remove(old);
    eng.pathLines.delete(name);
  }
  if (pts.length > 1) eng.pathLines.set(name, eng.neon.add(pts, colour));
  eng.invalidate();
}

/** GalaxyEngine.setOutline: a named thin line (a boxel's edges) replaced, or removed under two points. */
export function setOutline(
  eng: GalaxyEngine,
  name: string,
  pts: { x: number; y: number; z: number }[],
  colour: number,
): void {
  const old = eng.outlines.get(name);
  if (old) {
    removeOverlay(eng.overlay, old);
    eng.outlines.delete(name);
  }
  if (pts.length > 1) {
    const line = gamePolyline(pts, colour, 0.9, 4);
    eng.overlay.add(line);
    eng.outlines.set(name, line);
  }
  eng.invalidate();
}

/** GalaxyEngine.setCircles: a named set of plane rings replaced, or removed when empty. */
export function setCircles(
  eng: GalaxyEngine,
  name: string,
  circles: { x: number; y: number; z: number; r: number }[],
  colour: number,
): void {
  const old = eng.circleSets.get(name);
  if (old) {
    removeOverlay(eng.overlay, old);
    eng.circleSets.delete(name);
  }
  if (circles.length) {
    const lines = planeCircles(circles, colour);
    eng.overlay.add(lines);
    eng.circleSets.set(name, lines);
  }
  eng.invalidate();
}
