/*
  The galaxy map's frames: the loop that only draws when something changed, the brightness and fade-in for the
  distance, the frame itself and the EDAstro easter egg (1.4.4 class refactor: moved out of GalaxyEngine.ts, which keeps
  the state, the loop arrow and renderFrame()).
*/
import * as THREE from "three";
import { compositeFragment, compositeVertex } from "./shaders";
import { CLOUDS_OVER_PLANE, PLANE_UNDER_CLOUDS } from "./engineGl";
import { eggFade, makeEgg } from "./easterEgg";
import { placeCrosshair } from "./eliteControls";
import { stepFlight, stepKeys } from "./engineControls";
import { updateLod } from "./engineData";
import { projectGroups, updateGroups } from "./engineGroups";
import { chooseSystemLabels, emitLabels } from "./engineLabels";
import { hoverAt } from "./enginePicking";
import { starView } from "./engineStars";
import { drawClouds } from "./engineBackdrop";
import { chooseDrawn } from "./engineReach";
import type { GalaxyEngine } from "./GalaxyEngine";

/** How long the systems and the Milky Way take to fade in once they arrive. */
const FADE_IN_MS = 900;
/** From about here the whole disc is in the picture. */
const FROM_OUTSIDE_LY = 70_000;

/** The pass that tone-maps the systems' half-float buffer and adds it on top (constructor). */
export function makeComposite(accum: THREE.WebGLRenderTarget): {
  scene: THREE.Scene;
  camera: THREE.OrthographicCamera;
  material: THREE.ShaderMaterial;
} {
  const material = new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3,
    vertexShader: compositeVertex,
    fragmentShader: compositeFragment,
    uniforms: { tAccum: { value: accum.texture }, uExposure: { value: 1.2 }, uLong: { value: 0 } },
    blending: THREE.AdditiveBlending,
    depthTest: false,
    depthWrite: false,
    transparent: true,
  });
  const scene = new THREE.Scene();
  scene.add(new THREE.Mesh(new THREE.PlaneGeometry(2, 2), material));
  return { scene, camera: new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1), material };
}

/** GalaxyEngine.resize: the buffers made for the host's size and the screen's scaling, when either changed. */
export function resize(eng: GalaxyEngine): void {
  if (!eng.shown()) return;
  eng.wake();
  const w = eng.host.clientWidth;
  const h = eng.host.clientHeight;
  const ratio = Math.min(window.devicePixelRatio, 2);
  const key = `${w}x${h}@${ratio}`;
  if (key === eng.sizedFor) return;
  eng.sizedFor = key;
  // The window may have moved to a screen at another scaling since the last resize (plan 2.5).
  eng.renderer.setPixelRatio(ratio);
  eng.renderer.setSize(w, h, true);
  eng.camera.aspect = w / h;
  eng.camera.updateProjectionMatrix();
  const size = eng.renderer.getDrawingBufferSize(new THREE.Vector2());
  eng.accum.setSize(size.x, size.y);
  eng.pointUniforms.uViewH.value = size.y;
  eng.pickUniforms.uViewH.value = h;
  eng.ringUniforms.uPixelRatio.value = eng.renderer.getPixelRatio();
  eng.invalidate();
}

/** One animation frame (GalaxyEngine.loop): flight, keys, damping, settling, and a render only when one is due. */
export function loop(eng: GalaxyEngine): void {
  if (eng.disposed) return;
  /*
    Hidden behind another tab: nothing to draw, and the loop stops (review 2026-11-07 §4.2): a hidden pane in the
    same window is not throttled like a hidden page, so it ran 60 empty frames a second. The host's
    ResizeObserver calls resize() when it is shown again, which wakes it; a frame asked for meanwhile waits.
  */
  if (!eng.shown()) {
    eng.raf = 0;
    return;
  }
  eng.raf = requestAnimationFrame(eng.loop);
  const now = performance.now();
  const flying = stepFlight(eng);
  if (eng.elite && eng.keys.size) stepKeys(eng, now);
  else eng.keyT = 0;
  // Damping keeps moving after the mouse lets go; update() says whether it did.
  if (eng.controls.update() || flying) eng.needsRender = true;
  // Did the camera move since the last frame? Names and rings wait until it has been still ~180 ms.
  // Compared as numbers to a tenth: this runs every animation frame, idle or not, and built a string
  // of five formatted numbers each time (plan 2.5, Opus 23 + Fable 9.3).
  const p = eng.camera.position;
  const t = eng.controls.target;
  const c = eng.camLast;
  const r = (v: number) => Math.round(v * 10);
  if (r(p.x) !== c[0] || r(p.y) !== c[1] || r(p.z) !== c[2] || r(t.x) !== c[3] || r(t.z) !== c[4]) {
    c[0] = r(p.x);
    c[1] = r(p.y);
    c[2] = r(p.z);
    c[3] = r(t.x);
    c[4] = r(t.z);
    eng.settleAt = now;
    eng.lodDirty = true;
    eng.needsRender = true;
  }
  if (eng.lodDirty && now - eng.lastLod >= 200) {
    eng.lodDirty = false;
    updateLod(eng);
    eng.needsRender = true;
  }
  if (eng.settleAt && now - eng.settleAt > 180) {
    eng.settleAt = 0;
    eng.groupsKey = "";
    updateGroups(eng);
    chooseSystemLabels(eng);
    eng.needsRender = true;
  }
  const hover = eng.hoverQueued;
  if (!eng.needsRender && !hover) return;
  // On a fast screen every second frame of a full galaxy will do: a graphics card has the game to draw as well.
  if (eng.stats.drawn > HEAVY && now - eng.paceAt < 9) return;
  const due = eng.needsRender;
  eng.needsRender = false;
  updateGroups(eng);
  let markerMoved = false;
  if (hover) {
    eng.hoverQueued = null;
    eng.lastMouse = hover;
    projectGroups(eng);
    markerMoved = hoverAt(eng, hover.x, hover.y);
  }
  // A mouse moving over empty space, or along one system, changes nothing on screen: no frame for
  // it (plan 2.5). The hover card itself is the page's, told through onHover.
  if (due || markerMoved) {
    pace(eng, now);
    eng.renderFrame();
  }
}
/** So many systems in a frame are work for a graphics card. */
const HEAVY = 400_000;

/**
 * While the camera moves: frames that come slower than some 50 a second thin the stars out, each left with the light of
 * those it stands for, and quicker ones bring them back. Standing still the map is drawn whole again.
 */
export function pace(eng: GalaxyEngine, now: number): void {
  const ms = now - eng.paceAt;
  eng.paceAt = now;
  // Nothing moves; or it is the first frame of a move, or the page was busy with something else.
  if (!eng.settleAt || ms > 1_000) return;
  eng.paceMs += (ms - eng.paceMs) * 0.25;
  if (eng.paceMs > 21) eng.ease = Math.max(0.1, eng.ease * 0.85);
  else if (eng.paceMs < 18) eng.ease = Math.min(1, eng.ease * 1.04);
}

/** A marker's size from `d` ly away: whole close in, under half from where the disc fills the picture, then less still. */
export function markerScale(d: number): number {
  const far = THREE.MathUtils.smoothstep(Math.log(d), Math.log(2_000), Math.log(30_000));
  return (1 - 0.55 * far) * Math.min(1, Math.sqrt(110_000 / d));
}

/**
 * What is left of the light from `d` ly away, of the systems' and of the Milky Way's under them. On the way out more and
 * more of both lies on each pixel; each alone stays within bounds, together they burned the middle of the galaxy to white.
 */
export function farLight(d: number): { stars: number; backdrop: number } {
  const out = THREE.MathUtils.smoothstep(Math.log(d), Math.log(5_000), Math.log(40_000));
  return { stars: 1 - 0.5 * out, backdrop: 1 - 0.5 * out };
}

/**
 * How bright one system is, from how far away the camera is. From afar thousands of systems land on
 * one pixel and a fixed brightness burns the Bubble and the core to white (G0, and the first G1
 * screenshots at every zoom); the number of systems per pixel grows with the distance, so brightness
 * falls with it. The photograph fades out close in, where it is only a brown blur behind the dots.
 */
function autoExpose(eng: GalaxyEngine): void {
  const d = Math.max(1, eng.camera.position.distanceTo(eng.controls.target));
  const now = performance.now();
  const pointsIn = fadeIn(eng.pointsFrom, now);
  const backdropIn = fadeIn(eng.backdropFrom, now);
  // From here on the galaxy only gets smaller: as many more systems on a pixel, each with as much less light.
  const shrinks = Math.min(1, Math.pow(FROM_OUTSIDE_LY / d, 1.45));
  const far = farLight(d);
  eng.pointUniforms.uIntensity.value =
    Math.min(0.8, 0.035 * Math.pow(110_000 / d, 0.55) * eng.floorBoost) * shrinks * far.stars * pointsIn;
  starView(eng, d);
  eng.markerScale.value = markerScale(d);
  if (eng.photo) {
    const m = eng.photo.material as THREE.MeshBasicMaterial;
    // Under the clouds it is a base, not the picture: faint, and gone close in like before.
    m.opacity =
      (eng.clouds.length ? PLANE_UNDER_CLOUDS : 0.5) *
      Math.min(1, Math.max(0, (d - 4_000) / 30_000)) *
      far.backdrop *
      backdropIn *
      eng.pictureGain;
  }
  if (eng.clouds.length) {
    eng.cloudUniforms.uFull.value = CLOUDS_OVER_PLANE * far.backdrop;
    // Close in the clouds thin out to a haze: the systems are what matters there.
    // Half strength under the systems' own light, as the flat picture was. Past 100 % the light grows and the
    // dust stays at full strength (cloudVertex caps it at uFull).
    eng.cloudUniforms.uOpacity.value =
      CLOUDS_OVER_PLANE * Math.min(1, Math.max(0.08, (d - 4_000) / 30_000)) * far.backdrop * backdropIn * eng.cloudGain;
  }
  // Still fading: the next frame is wanted too. Only while a fade runs: what never arrived (no galaxy index, a
  // picture that failed) must not keep the map drawing every frame (review R27).
  if ((eng.pointsFrom && pointsIn < 1) || (eng.backdropFrom && backdropIn < 1)) eng.invalidate();
}

/**
 * 0 → 1 over FADE_IN_MS from `from` (eased), 1 with Options › Look › Motion at Off. Before anything arrived (0)
 * it is 0, so the first frame with it starts dark.
 */
function fadeIn(from: number, now: number): number {
  if (!from) return 0;
  if (typeof document !== "undefined" && document.documentElement.dataset.motion === "off") return 1;
  const t = Math.min(1, Math.max(0, (now - from) / FADE_IN_MS));
  return t * t * (3 - 2 * t);
}

/** GalaxyEngine.renderFrame: one frame, now. */
export function renderFrame(eng: GalaxyEngine): void {
  const t0 = performance.now();
  const r = eng.renderer;
  autoExpose(eng);
  chooseDrawn(eng);
  drawClouds(eng);
  r.setRenderTarget(null);
  r.setClearColor(0x05040a, 1);
  r.clear();
  r.render(eng.backdrop, eng.camera);
  r.setRenderTarget(eng.accum);
  r.setClearColor(0x000000, 1);
  r.clear();
  r.render(eng.points, eng.camera);
  r.setRenderTarget(null);
  r.setClearColor(0x05040a, 1);
  r.render(eng.composite.scene, eng.composite.camera);
  updateEasterEgg(eng);
  if (eng.crosshair?.visible) placeCrosshair(eng.crosshair, eng.controls.target, eng.camera);
  eng.neon.render(r, eng.camera, 0.55 + 0.45 * eng.markerScale.value);
  r.render(eng.overlay, eng.camera);
  eng.stats.frames++;
  eng.stats.lastFrameMs = Math.round((performance.now() - t0) * 10) / 10;
  projectGroups(eng);
  emitLabels(eng);
}

/** "Powered by EDAstro" over the disc, seen only from near Sol towards the core (easterEgg.ts). */
function updateEasterEgg(eng: GalaxyEngine): void {
  const f = eggFade(eng.camera.position, eng.controls.target, eng.controls.getPolarAngle());
  if (f <= 0.01) {
    if (eng.egg) eng.egg.visible = false;
    return;
  }
  if (!eng.egg) {
    eng.egg = makeEgg();
    eng.overlay.add(eng.egg);
  }
  eng.egg.visible = true;
  (eng.egg.material as THREE.MeshBasicMaterial).opacity = 0.8 * f;
}
