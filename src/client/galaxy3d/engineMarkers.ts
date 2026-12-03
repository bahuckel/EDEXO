/*
  The galaxy map's rings and overlay layers: the hover, selection and ship rings, the marker layers, the route, the
  plan, path lines and plane rings (1.4.4 class refactor: moved out of GalaxyEngine.ts, which keeps the state and its
  public set* methods as one-line calls).
*/
import * as THREE from "three";
import { ringFragment, ringVertex } from "./shaders";
import { gamePolyline, markerPoints, planeCircles, removeOverlay } from "./engineOverlays";
import type { MarkerItem } from "./engineTypes";
import type { GalaxyEngine } from "./GalaxyEngine";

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

/** GalaxyEngine.setMarkers: a marker layer's points replaced, or removed when empty. */
export function setMarkers(eng: GalaxyEngine, layer: string, items: MarkerItem[], priority = 1): void {
  const old = eng.markerLayers.get(layer);
  const wasVisible = old ? old.points.visible : true;
  if (old) {
    removeOverlay(eng.overlay, old.points);
    eng.markerLayers.delete(layer);
  }
  if (items.length) {
    const n = items.length;
    const uniforms = { uPixelRatio: eng.ringUniforms.uPixelRatio, uMarkerScale: eng.markerScale };
    const points = markerPoints(items, uniforms, priority, wasVisible);
    eng.overlay.add(points);
    eng.markerLayers.set(layer, {
      items,
      points,
      sx: new Float32Array(n),
      sy: new Float32Array(n),
      priority,
    });
  }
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
  if (eng.routeLine) {
    removeOverlay(eng.overlay, eng.routeLine);
    eng.routeLine = null;
  }
  if (route.length > 1) {
    eng.routeLine = gamePolyline(route, 0x5fe6ff, 0.8);
    eng.overlay.add(eng.routeLine);
  }
  eng.shipPos = ship;
  placeMarker(eng.shipMarker, ship);
  eng.invalidate();
}

/** GalaxyEngine.setPlan: the planned chain's line and stops. */
export function setPlan(
  eng: GalaxyEngine,
  stops: { x: number; y: number; z: number; label: string }[],
  from: { x: number; y: number; z: number } | null,
  loop: boolean,
): void {
  if (eng.planLine) {
    removeOverlay(eng.overlay, eng.planLine);
    eng.planLine = null;
  }
  eng.planStops = stops;
  const pts = from && stops.length ? [from, ...stops, ...(loop ? [from] : [])] : stops;
  if (pts.length > 1) {
    eng.planLine = gamePolyline(pts, 0xc9a2ff, 0.9, 4);
    eng.overlay.add(eng.planLine);
  }
  eng.invalidate();
}

/** GalaxyEngine.setPathLine: a named polyline replaced, or removed under two points. */
export function setPathLine(
  eng: GalaxyEngine,
  name: string,
  pts: { x: number; y: number; z: number }[],
  colour: number,
): void {
  const old = eng.pathLines.get(name);
  if (old) {
    removeOverlay(eng.overlay, old);
    eng.pathLines.delete(name);
  }
  if (pts.length > 1) {
    const line = gamePolyline(pts, colour, 0.9, 4);
    eng.overlay.add(line);
    eng.pathLines.set(name, line);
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
