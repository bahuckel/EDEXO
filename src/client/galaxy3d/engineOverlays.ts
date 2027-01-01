/*
  The galaxy map's overlay objects — marker layers, lines and plane rings — built from game coordinates, and taken off
  their scene (1.4.4 class refactor: these were written out in GalaxyEngine.ts once per kind; it keeps the state).
  Game z is the scene's -z.
*/
import * as THREE from "three";
import { markerFragment, markerVertex } from "./shaders";
import { pinMaterial } from "./pointers";
import type { MarkerItem, MarkerLook } from "./engineTypes";

type GamePoint = { x: number; y: number; z: number };

/** Take an overlay object off its scene and free its GPU memory. */
export function removeOverlay(scene: THREE.Scene, obj: THREE.Points | THREE.Line | THREE.LineSegments): void {
  scene.remove(obj);
  obj.geometry.dispose();
  (obj.material as THREE.Material).dispose();
}

/** A polyline through game points, drawn over everything (no depth test). */
export function gamePolyline(pts: readonly GamePoint[], colour: number, opacity: number, renderOrder?: number): THREE.Line {
  const pos = new Float32Array(pts.length * 3);
  pts.forEach((p, i) => pos.set([p.x, p.y, -p.z], i * 3));
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  const line = new THREE.Line(geo, new THREE.LineBasicMaterial({ color: colour, transparent: true, opacity, depthTest: false }));
  line.frustumCulled = false;
  if (renderOrder !== undefined) line.renderOrder = renderOrder;
  return line;
}

/** Rings in the galactic plane, one per centre (radius in ly), 48 segments each. */
export function planeCircles(circles: readonly (GamePoint & { r: number })[], colour: number): THREE.LineSegments {
  const SEG = 48;
  const pos = new Float32Array(circles.length * SEG * 6);
  let o = 0;
  for (const c of circles) {
    for (let i = 0; i < SEG; i++) {
      const a0 = (i / SEG) * Math.PI * 2;
      const a1 = ((i + 1) / SEG) * Math.PI * 2;
      pos.set(
        [c.x + c.r * Math.cos(a0), c.y, -(c.z + c.r * Math.sin(a0)), c.x + c.r * Math.cos(a1), c.y, -(c.z + c.r * Math.sin(a1))],
        o,
      );
      o += 6;
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  const lines = new THREE.LineSegments(geo, new THREE.LineBasicMaterial({ color: colour, transparent: true, opacity: 0.55, depthTest: false }));
  lines.frustumCulled = false;
  lines.renderOrder = 3;
  return lines;
}

/** What a marker layer shares with the engine: the pixel ratio, its size by distance, whether it is stars, how far it goes. */
export type MarkerUniforms = Record<"uPixelRatio" | "uMarkerScale" | "uMarkerStars" | "uReach", THREE.IUniform>;

/** A marker layer's points: each item's place, colour and size. */
export function markerPoints(
  items: readonly MarkerItem[],
  uniforms: MarkerUniforms,
  priority: number,
  visible: boolean,
  look: MarkerLook = "dot",
): THREE.Points {
  const n = items.length;
  const pos = new Float32Array(n * 3);
  const col = new Float32Array(n * 3);
  const size = new Float32Array(n);
  items.forEach((m, i) => {
    pos[i * 3] = m.x;
    pos[i * 3 + 1] = m.y;
    pos[i * 3 + 2] = -m.z;
    col.set(m.color, i * 3);
    size[i] = m.size;
  });
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  geo.setAttribute("aColor", new THREE.BufferAttribute(col, 3));
  geo.setAttribute("aSize", new THREE.BufferAttribute(size, 1));
  const points = new THREE.Points(
    geo,
    look === "pin"
      ? pinMaterial(uniforms)
      : new THREE.ShaderMaterial({
          glslVersion: THREE.GLSL3,
          vertexShader: markerVertex,
          fragmentShader: markerFragment,
          uniforms,
          transparent: true,
          depthTest: false,
          depthWrite: false,
        }),
  );
  points.frustumCulled = false;
  points.visible = visible;
  // Pins stand over every dot and route, whoever answers the mouse first.
  points.renderOrder = look === "pin" ? 8 : priority;
  return points;
}
