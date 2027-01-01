/*
  The galaxy map's handles for tests and the benchmark, and dispose() (1.4.4 class refactor: moved out of
  GalaxyEngine.ts, which keeps the state and these as one-line methods).
*/
import * as THREE from "three";
import { groupAt } from "./engineGroups";
import { systemPosition } from "./enginePicking";
import type { GalaxyEngine } from "./GalaxyEngine";

/** GalaxyEngine.debugEgg. */
export function debugEgg(eng: GalaxyEngine): { visible: boolean; opacity: number } {
  const m = eng.egg;
  return {
    visible: !!m?.visible,
    opacity: m ? Math.round((m.material as THREE.MeshBasicMaterial).opacity * 100) / 100 : 0,
  };
}

/** GalaxyEngine.debugFilter. */
export function debugFilter(eng: GalaxyEngine): { mode: number; overviewMatched: number; tilesMatched: number } {
  // Read from the geometry's own attributes — what the GPU draws — not from the engine's arrays.
  const sum = (a: THREE.BufferAttribute | THREE.InterleavedBufferAttribute | undefined) => {
    let n = 0;
    for (let i = 0; i < (a?.count ?? 0); i++) n += a!.getX(i);
    return n;
  };
  let tiles = 0;
  for (const t of eng.tiles.values()) tiles += sum(t.points.geometry.getAttribute("aMatch"));
  return {
    mode: eng.pointUniforms.uFilter.value,
    overviewMatched: sum(eng.overview?.geometry.getAttribute("aMatch")),
    tilesMatched: tiles,
  };
}

/** GalaxyEngine.debugMarker. */
export function debugMarker(eng: GalaxyEngine, layer: string): { x: number; y: number; id: string } | null {
  const l = eng.markerLayers.get(layer);
  if (!l || !l.points.visible) return null;
  const w = eng.host.clientWidth;
  const h = eng.host.clientHeight;
  const v = new THREE.Vector3();
  for (const m of l.items) {
    v.set(m.x, m.y, -m.z).project(eng.camera);
    const sx = ((v.x + 1) / 2) * w;
    const sy = ((1 - v.y) / 2) * h;
    if (v.z < 1 && sx > 120 && sx < w - 420 && sy > 120 && sy < h - 120) return { x: sx, y: sy, id: m.id };
  }
  return null;
}

/** GalaxyEngine.debugTargets. */
export function debugTargets(eng: GalaxyEngine): {
  group: { x: number; y: number } | null;
  system: { x: number; y: number; ordinal: number } | null;
} {
  const w = eng.host.clientWidth;
  const h = eng.host.clientHeight;
  const g = [...eng.shownGroups]
    .filter((s) => s.sx > 60 && s.sx < w - 60 && s.sy > 80 && s.sy < h - 80)
    .sort((a, b) => b.count - a.count)[0];
  let system: { x: number; y: number; ordinal: number } | null = null;
  const v = new THREE.Vector3();
  for (const t of eng.tiles.values()) {
    if (!t.points.visible || system) continue;
    for (let i = 0; i < t.count && !system; i++) {
      const p = systemPosition(t, i);
      v.set(p.x, p.y, -p.z).project(eng.camera);
      const sx = ((v.x + 1) / 2) * w;
      const sy = ((1 - v.y) / 2) * h;
      if (v.z < 1 && sx > 200 && sx < w - 200 && sy > 150 && sy < h - 150 && !groupAt(eng, sx, sy)) {
        system = { x: sx, y: sy, ordinal: t.ordinals[i]! };
      }
    }
  }
  return { group: g ? { x: g.sx, y: g.sy } : null, system };
}

/** GalaxyEngine.bench: back-to-back frames with a GPU sync after each. */
export function bench(eng: GalaxyEngine, frames: number): { avgMs: number; p95Ms: number; canvas: string } {
  const gl = eng.renderer.getContext();
  const px = new Uint8Array(4);
  const times: number[] = [];
  for (let i = 0; i < frames; i++) {
    const t = performance.now();
    eng.renderFrame();
    gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
    times.push(performance.now() - t);
  }
  times.sort((a, b) => a - b);
  const size = eng.renderer.getDrawingBufferSize(new THREE.Vector2());
  return {
    avgMs: Math.round((times.reduce((a, b) => a + b, 0) / frames) * 100) / 100,
    p95Ms: Math.round(times[Math.floor(frames * 0.95)]! * 100) / 100,
    canvas: `${size.x}x${size.y}`,
  };
}

/** GalaxyEngine.dispose: the frame loop, the listeners, every GPU object and the galaxy-sized arrays let go. */
export function dispose(eng: GalaxyEngine): void {
  eng.disposed = true;
  eng.requests.abort();
  if (eng.egg) {
    const mat = eng.egg.material as THREE.MeshBasicMaterial;
    mat.map?.dispose();
    mat.dispose();
    eng.egg.geometry.dispose();
  }
  cancelAnimationFrame(eng.raf);
  const el = eng.renderer.domElement;
  el.removeEventListener("pointerdown", eng.onPointerDown);
  el.removeEventListener("pointerup", eng.onPointerUp);
  el.removeEventListener("pointermove", eng.onPointerMove);
  el.removeEventListener("pointerleave", eng.onPointerLeave);
  el.removeEventListener("webglcontextlost", eng.onContextLost);
  el.removeEventListener("webglcontextrestored", eng.onContextRestored);
  window.removeEventListener("keydown", eng.onKeyDown);
  window.removeEventListener("keyup", eng.onKeyUp);
  window.removeEventListener("blur", eng.onBlur);
  eng.controls.dispose();
  const dispose = (o: THREE.Object3D) => {
    const m = o as THREE.Mesh;
    m.geometry?.dispose();
    const mat = m.material as THREE.Material | THREE.Material[] | undefined;
    if (Array.isArray(mat)) mat.forEach((x) => x.dispose());
    else if (mat) {
      (mat as THREE.MeshBasicMaterial).map?.dispose();
      mat.dispose();
    }
  };
  eng.backdrop.traverse(dispose);
  eng.cloudSheet.scene.traverse(dispose);
  eng.cloudSheet.target.dispose();
  // Only the one on the plane is reached above.
  eng.photoFull?.dispose();
  eng.photoSmall?.dispose();
  eng.points.traverse(dispose);
  eng.pickScene.traverse(dispose);
  eng.neon.dispose();
  eng.overlay.traverse(dispose);
  eng.composite.scene.traverse(dispose);
  eng.mask?.dispose();
  eng.accum.dispose();
  eng.pickTarget.dispose();
  eng.tiles.clear();
  eng.slots.clear();
  /*
    The engine object can outlive its canvas (a debug handle, a late callback), and these hold the
    whole galaxy: the 5.3 M-system overview arrays, every system name met, the labels. Let them go
    with the GPU buffers (code review A17, 2026-10-14).
  */
  eng.overviewValues = null;
  eng.overviewMatch = null;
  eng.order = null;
  eng.want = null;
  eng.runs = null;
  eng.filterBits = null;
  eng.starClasses = null;
  eng.cellSystems = null;
  eng.sectorNames = null;
  eng.names.clear();
  eng.markerLayers.clear();
  eng.systemLabels = [];
  eng.allGroups = [];
  eng.shownGroups = [];
  eng.renderer.dispose();
  eng.renderer.forceContextLoss();
  eng.renderer.domElement.remove();
}
