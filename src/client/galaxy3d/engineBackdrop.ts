/*
  The galaxy map's backdrop: the Milky Way as clouds, its picture on the plane and the region outlines (1.4.4 class
  refactor: moved out of GalaxyEngine.ts, which keeps the state and setClouds / setBackdrop as one-line methods).
*/
import * as THREE from "three";
import type { RegionOutlines } from "../../shared/regionBorders";
import { cloudFragment, cloudSheetFragment, cloudVertex, compositeVertex } from "./shaders";
import { accentColour, makePicturePlane, pictureCopy } from "./engineGl";
import { removeOverlay } from "./engineOverlays";
import type { GalaxyEngine } from "./GalaxyEngine";

/**
 * The clouds are drawn on a sheet of their own, smaller than the picture on most levels of View > Performance, and laid
 * over it in one go. They are wide and soft, so nobody sees the size, and they cost more than all the systems did. The
 * sheet stays as it is until the camera moves or the clouds change: a pointer over the map draws none of them.
 */
export interface CloudSheet {
  scene: THREE.Scene;
  target: THREE.WebGLRenderTarget;
  over: THREE.Mesh;
  /** What the sheet shows: the camera, the strength and the size it was drawn for. */
  drawnFor: string;
}

export function makeCloudSheet(): CloudSheet {
  const target = new THREE.WebGLRenderTarget(1, 1, { depthBuffer: false, magFilter: THREE.LinearFilter });
  const over = new THREE.Mesh(
    new THREE.PlaneGeometry(2, 2),
    new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3,
      vertexShader: compositeVertex,
      fragmentShader: cloudSheetFragment,
      uniforms: { tSheet: { value: target.texture } },
      blending: THREE.CustomBlending,
      blendSrc: THREE.OneFactor,
      blendDst: THREE.SrcAlphaFactor,
      blendSrcAlpha: THREE.ZeroFactor,
      blendDstAlpha: THREE.OneFactor,
      transparent: true,
      depthTest: false,
      depthWrite: false,
    }),
  );
  over.frustumCulled = false;
  over.renderOrder = -1; // after the picture's plane, before the outlines
  return { scene: new THREE.Scene(), target, over, drawnFor: "" };
}

/** Draws the sheet anew if it would come out different. */
export function drawClouds(eng: GalaxyEngine): void {
  const s = eng.cloudSheet;
  const u = eng.cloudUniforms;
  s.over.visible = eng.clouds.length > 0 && eng.photoOn && u.uOpacity.value > 0;
  if (!s.over.visible) return;
  const r = eng.renderer;
  const size = r.getDrawingBufferSize(eng.tmpSize);
  const w = Math.max(1, Math.round(size.x * eng.level.clouds));
  const h = Math.max(1, Math.round(size.y * eng.level.clouds));
  eng.camera.updateMatrixWorld();
  const key = [w, h, u.uOpacity.value, ...eng.camera.matrixWorld.elements, ...eng.camera.projectionMatrix.elements].join();
  if (key === s.drawnFor) return;
  s.drawnFor = key;
  s.target.setSize(w, h);
  u.uPart.value = h / size.y;
  // Pixels per light year at unit distance, so a sprite is as big on screen as it is in space.
  u.uScale.value = h / (2 * Math.tan(((eng.camera.fov / 2) * Math.PI) / 180));
  u.uMaxPx.value = Math.min(eng.maxPointPx, Math.max(96 * u.uPart.value, h * 0.35));
  r.setRenderTarget(s.target);
  r.setClearColor(0x000000, 1);
  r.clear();
  r.render(s.scene, eng.camera);
}

/** GalaxyEngine.setClouds: the Milky Way's light and dust sprites, placed by the picture's rectangle. */
export function setClouds(
  eng: GalaxyEngine,
  sprites: Float32Array,
  rect: { x0: number; x1: number; zBottom: number; zTop: number; width: number; height: number },
  stride: number,
): void {
  const sheet = eng.cloudSheet;
  for (const c of eng.clouds) removeOverlay(sheet.scene, c);
  eng.clouds = [];
  sheet.drawnFor = "";
  eng.backdrop.add(sheet.over);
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
      // The light adds up; the dust dims it, and in the sheet's alpha what is behind the sheet.
      blending: THREE.CustomBlending,
      blendSrc: THREE.SrcAlphaFactor,
      blendDst: dust ? THREE.OneMinusSrcAlphaFactor : THREE.OneFactor,
      blendSrcAlpha: THREE.ZeroFactor,
      blendDstAlpha: dust ? THREE.OneMinusSrcAlphaFactor : THREE.OneFactor,
      transparent: true,
      depthTest: false,
      depthWrite: false,
    });
    const pts = new THREE.Points(geo, mat);
    pts.frustumCulled = false;
    pts.renderOrder = dust ? 1 : 0;
    sheet.scene.add(pts);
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
