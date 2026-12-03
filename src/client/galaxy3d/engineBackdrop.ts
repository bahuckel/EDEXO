/*
  The galaxy map's backdrop: the Milky Way as clouds, its picture on the plane and the region outlines (1.4.4 class
  refactor: moved out of GalaxyEngine.ts, which keeps the state and setClouds / setBackdrop as one-line methods).
*/
import * as THREE from "three";
import type { RegionOutlines } from "../../shared/regionBorders";
import { cloudFragment, cloudVertex } from "./shaders";
import { accentColour, makePicturePlane, pictureCopy } from "./engineGl";
import { removeOverlay } from "./engineOverlays";
import type { GalaxyEngine } from "./GalaxyEngine";

/** GalaxyEngine.setClouds: the Milky Way's light and dust sprites, placed by the picture's rectangle. */
export function setClouds(
  eng: GalaxyEngine,
  sprites: Float32Array,
  rect: { x0: number; x1: number; zBottom: number; zTop: number; width: number; height: number },
  stride: number,
): void {
  for (const c of eng.clouds) removeOverlay(eng.backdrop, c);
  eng.clouds = [];
  const n = Math.floor(sprites.length / stride);
  // Where the light ends and the dust begins: dust sprites carry an opacity under 1 and a fixed colour.
  let split = n;
  for (let i = 0; i < n; i++) {
    if (sprites[i * stride + 7]! < 1) {
      split = i;
      break;
    }
  }
  // The sprites' falloff holds about half the light the generator assumed (π/8 · D²): make it up.
  const GAIN = 1.93;
  const sx = (rect.x1 - rect.x0) / rect.width;
  const sz = (rect.zTop - rect.zBottom) / rect.height;
  const build = (from: number, to: number, dust: boolean) => {
    const m = to - from;
    if (m <= 0) return;
    const pos = new Float32Array(m * 3);
    const tint = new Float32Array(m * 4);
    const ss = new Float32Array(m * 2);
    for (let k = 0; k < m; k++) {
      const b = (from + k) * stride;
      pos[k * 3] = rect.x0 + sprites[b]! * sx;
      pos[k * 3 + 1] = sprites[b + 2]!;
      pos[k * 3 + 2] = -(rect.zTop - sprites[b + 1]! * sz);
      ss[k * 2] = sprites[b + 3]!;
      ss[k * 2 + 1] = sprites[b + 8]!;
      const g = dust ? 1 : GAIN;
      tint[k * 4] = sprites[b + 4]! * g;
      tint[k * 4 + 1] = sprites[b + 5]! * g;
      tint[k * 4 + 2] = sprites[b + 6]! * g;
      tint[k * 4 + 3] = dust ? Math.min(1, sprites[b + 7]! * GAIN) : 1;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    geo.setAttribute("tint", new THREE.BufferAttribute(tint, 4));
    geo.setAttribute("sizeSeed", new THREE.BufferAttribute(ss, 2));
    const mat = new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3,
      vertexShader: cloudVertex,
      fragmentShader: cloudFragment,
      uniforms: { ...eng.cloudUniforms, uDust: { value: dust ? 1 : 0 } },
      blending: dust ? THREE.NormalBlending : THREE.AdditiveBlending,
      transparent: true,
      depthTest: false,
      depthWrite: false,
    });
    const pts = new THREE.Points(geo, mat);
    pts.frustumCulled = false;
    pts.renderOrder = dust ? -1 : -2;
    pts.visible = eng.photoOn;
    eng.backdrop.add(pts);
    eng.clouds.push(pts);
  };
  build(0, split, false);
  build(split, n, true);
  if (!eng.backdropFrom) eng.backdropFrom = performance.now();
  eng.invalidate();
}

/** GalaxyEngine.setBackdrop: the picture's plane and the region outlines. */
export function setBackdrop(
  eng: GalaxyEngine,
  photo: { url: string; x0: number; x1: number; zBottom: number; zTop: number } | null,
  outlines: RegionOutlines | null,
): void {
  if (photo) {
    const { plane, tex } = makePicturePlane(photo, () => {
      if (!eng.backdropFrom) eng.backdropFrom = performance.now();
      applyPhotoDetail(eng);
      eng.invalidate();
    });
    eng.photoFull = tex;
    plane.visible = eng.photoOn;
    eng.backdrop.add(plane);
    eng.photo = plane;
  }
  if (outlines) {
    const s = outlines.segments;
    const pos = new Float32Array((s.length / 4) * 6);
    for (let i = 0, j = 0; i < s.length; i += 4, j += 6) {
      pos[j] = s[i]!;
      pos[j + 2] = -s[i + 1]!;
      pos[j + 3] = s[i + 2]!;
      pos[j + 5] = -s[i + 3]!;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    eng.borders = new THREE.LineSegments(
      geo,
      // The scheme's accent, not a fixed orange (review O-26): read once when the borders are built.
      new THREE.LineBasicMaterial({
        color: accentColour(),
        transparent: true,
        opacity: 0.22,
        depthTest: false,
      }),
    );
    eng.borders.visible = eng.bordersOn;
    eng.backdrop.add(eng.borders);
    eng.anchors = outlines.anchors;
  }
  eng.invalidate();
}

/** Puts the copy setPhotoDetail asked for on the plane; before the picture has loaded, its load does it. */
export function applyPhotoDetail(eng: GalaxyEngine): void {
  const full = eng.photoFull;
  const img = full?.image as HTMLImageElement | undefined;
  if (!eng.photo || !full || !img?.width) return;
  eng.photoSmall?.dispose();
  eng.photoSmall = eng.photoPx < img.width ? pictureCopy(img, eng.photoPx) : null;
  (eng.photo.material as THREE.MeshBasicMaterial).map = eng.photoSmall ?? full;
}
