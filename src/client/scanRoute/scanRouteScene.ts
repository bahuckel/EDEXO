/**
 * The scan view's 3D scene (plan 1.3.3 R-4): the system from above — each body at its place, its orbit as a ring round
 * what it orbits, the route as a line with numbered stops, and the bodies the honk counted but nobody scanned as grey
 * "?" on an outer ring. three.js; drag to pan, right drag to tilt.
 *
 * Two scales (owner, 2026-10-30: "the system map has those squares … 1 ls, 10 ls, 100 ls … depending on the zoom-out
 * level. The further back you are zoomed out, the faster it zooms in to your mouse"):
 * - **true**: light-seconds as they are, under a grid of squares whose size follows the zoom (1 ls to 100,000 ls, every
 *   tenth line brighter, the size in the corner); the wheel zooms to the mouse, by more a notch the further out; the
 *   bodies keep a size on screen (growing a little as the room round them does), so a moon a light-second out is
 *   there next to a companion 100,000 ls away, and
 *   a name shows once its orbit is big enough on screen to tell it apart (route stops always);
 * - **compact**: each orbit on a log scale per level (orbitPositions.ts `systemViewPositions`), everything at once.
 */
import * as THREE from "three";
import { MapControls } from "three/examples/jsm/controls/MapControls.js";
import { CSS2DObject, CSS2DRenderer } from "three/examples/jsm/renderers/CSS2DRenderer.js";
import { SHIP_NEAR_LS, type ScanRouteBodyDTO, type ScanRouteDTO } from "@shared/dto/routeSystem.js";
import {
  type ScanScale,
  type ScanNames,
  starColour,
  planetColour,
  bodySize,
  bodyPx,
  starRadiusLs,
  LABEL_MIN_PX,
  GRID_MIN,
  GRID_MAX,
  TARGET_COLOUR,
  type ShipMark,
  type ShipSpot,
  type ShipLeg,
  legSpot,
  nextLeg,
  type ScanRouteScene,
  type Drawn,
} from "./scanRouteSceneParts";
import { bodyIcon } from "./scanRouteIcons";
import { drawBelt, type DrawnBelt } from "./scanRouteBelts";
import { beltTitle } from "../systemMapBelts";
export type { ScanNames, ScanRouteScene, ScanScale } from "./scanRouteSceneParts";

export function createScanRouteScene(
  host: HTMLElement,
  onPick: (id: number) => void,
  onGrid?: (lsPerSquare: number | null) => void,
  /** The body under the pointer, or null when it left them all (plan 1.3.4 S-8: its facts while hovered). */
  onHover?: (id: number | null) => void,
): ScanRouteScene {
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false, logarithmicDepthBuffer: true });
  renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
  renderer.setClearColor(0x05070c);
  host.appendChild(renderer.domElement);
  const labels = new CSS2DRenderer();
  labels.domElement.className = "scan-route-labels";
  host.appendChild(labels.domElement);

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(45, 1, 0.01, 1e7);
  camera.up.set(0, 0, 1);
  camera.position.set(0, 0, 120);
  const controls = new MapControls(camera, renderer.domElement);
  controls.screenSpacePanning = true;
  controls.maxPolarAngle = Math.PI / 2.2;
  controls.enableDamping = false;
  // The wheel is ours: to the mouse, faster the further out (below).
  controls.enableZoom = false;

  const group = new THREE.Group();
  const grid = new THREE.Group();
  // The ship: its own group, drawn again when it moves without drawing the system again.
  const shipGroup = new THREE.Group();
  scene.add(grid, group, shipGroup);
  let ship: ShipMark | null = null;
  /** The way the ship is flying to the target (nextLeg). */
  let leg: ShipLeg | null = null;
  /** The ship's arrow and the line it travels, to turn the arrow towards the target as the view turns. */
  let shipArrow: { el: HTMLElement; from: THREE.Vector3; to: THREE.Vector3 } | null = null;
  let mode: ScanScale = "true";
  let bounds = 40;
  let shownKey = "";
  let drawn: Drawn[] = [];
  let belts: DrawnBelt[] = [];
  let shownData: ScanRouteDTO | null = null;

  const camDist = () => camera.position.distanceTo(controls.target);
  /** Scene units per pixel at the target's depth. */
  const unitsPerPx = () => (2 * camDist() * Math.tan((camera.fov * Math.PI) / 360)) / Math.max(1, host.clientHeight);

  /** The grid of squares round the target, its size chosen for about eight to eighty squares across the view. */
  let gridSize = 0;
  let gridAt = new THREE.Vector2(NaN, NaN);
  function drawGrid(): void {
    if (mode !== "true") {
      if (grid.children.length) clearGroup(grid);
      onGrid?.(null);
      return;
    }
    const across = unitsPerPx() * Math.max(host.clientWidth, host.clientHeight);
    const step = Math.min(GRID_MAX, Math.max(GRID_MIN, 10 ** Math.floor(Math.log10(Math.max(1e-9, across / 8)))));
    const t = controls.target;
    // Redrawn when the size changes or the view has moved a fair way.
    if (step === gridSize && Math.hypot(t.x - gridAt.x, t.y - gridAt.y) < across / 4) return;
    gridSize = step;
    gridAt = new THREE.Vector2(t.x, t.y);
    clearGroup(grid);
    const half = across * 1.5;
    const minor: number[] = [];
    const major: number[] = [];
    const x0 = Math.floor((t.x - half) / step);
    const x1 = Math.ceil((t.x + half) / step);
    const y0 = Math.floor((t.y - half) / step);
    const y1 = Math.ceil((t.y + half) / step);
    // Lines round a local origin (the group is moved there): far out (4.8 M ls) absolute coordinates lose their small
    // steps in the GPU's 32-bit floats, and the lines came out broken.
    const ox = x0 * step;
    const oy = y0 * step;
    grid.position.set(ox, oy, 0);
    for (let i = x0; i <= x1; i++) (i % 10 === 0 ? major : minor).push(i * step - ox, 0, -0.001, i * step - ox, y1 * step - oy, -0.001);
    for (let j = y0; j <= y1; j++) (j % 10 === 0 ? major : minor).push(0, j * step - oy, -0.001, x1 * step - ox, j * step - oy, -0.001);
    const lines = (pts: number[], colour: number, opacity: number) => {
      const g = new THREE.BufferGeometry();
      g.setAttribute("position", new THREE.Float32BufferAttribute(pts, 3));
      grid.add(new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color: colour, transparent: true, opacity })));
    };
    lines(minor, 0x1a2234, 0.55);
    lines(major, 0x2b3a58, 0.9);
    onGrid?.(step);
  }

  let names: ScanNames = "all";
  let nextId: number | null = null;
  /**
   * Bodies at their size on screen (sceneParts bodyPx: bigger with room round them, never under the compact view's own
   * size or a star's true one), each name just under its body, and the names: where their orbit is big enough to tell
   * apart (route stops always), and only the route's or the next stop's when asked. The belts with them.
   */
  function scaleToZoom(): void {
    const upp = unitsPerPx();
    for (const d of drawn) {
      const r = Math.max(d.world, bodyPx(d.size, d.room / upp) * upp);
      d.r = r;
      d.mesh.scale.setScalar(r * d.k);
      d.halo?.scale.setScalar(r);
      if (!d.label) continue;
      const gap = Math.round(r / upp + 2);
      if (gap !== d.labelPx) {
        d.label.element.style.paddingTop = `${gap}px`;
        d.labelPx = gap;
      }
      const fits = mode !== "true" || d.stop || d.orbit / upp >= LABEL_MIN_PX || d.orbit === 0;
      const wanted = names === "all" || (names === "route" ? d.stop : d.id === nextId);
      d.label.visible = fits && wanted;
    }
    for (const b of belts) b.zoom(upp, names === "all");
  }

  // Drawn when something moves (the camera, the bodies, the window), not every frame: the tab costs nothing idle.
  let frame = 0;
  const render = () => {
    if (frame) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      drawGrid();
      scaleToZoom();
      turnArrow();
      renderer.render(scene, camera);
      labels.render(scene, camera);
    });
  };
  controls.addEventListener("change", render);

  const resize = () => {
    const w = host.clientWidth || 1;
    const h = host.clientHeight || 1;
    renderer.setSize(w, h);
    labels.setSize(w, h);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    gridSize = 0;
    render();
  };
  const ro = new ResizeObserver(resize);
  ro.observe(host);
  resize();

  const ndc = (e: { clientX: number; clientY: number }) => {
    const r = renderer.domElement.getBoundingClientRect();
    return new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
  };
  const raycaster = new THREE.Raycaster();
  /** The plane the system is drawn in. */
  const plane = new THREE.Plane(new THREE.Vector3(0, 0, 1), 0);
  /** The body at a place on the screen: on its disc, not a star's glow, and the smallest where they lie over another. */
  const bodyAt = (e: { clientX: number; clientY: number }): number | null => {
    raycaster.setFromCamera(ndc(e), camera);
    let best: Drawn | null = null;
    for (const d of drawn) {
      // Not the bodies nobody has scanned (id -1).
      if (d.id < 0 || (best && best.r <= d.r)) continue;
      const hit = raycaster.intersectObject(d.mesh, false)[0];
      if (hit && hit.point.distanceTo(d.mesh.position) <= d.r * 1.15) best = d;
    }
    return best?.id ?? null;
  };
  /** The belt under the place `bodyAt` last looked at, for its facts as a tooltip. */
  const beltAt = (): DrawnBelt | undefined => {
    const p = raycaster.ray.intersectPlane(plane, new THREE.Vector3());
    if (!p) return undefined;
    const off = (b: DrawnBelt) => Math.hypot(p.x - b.group.position.x, p.y - b.group.position.y);
    return belts.find((b) => b.group.visible && off(b) >= b.inner && off(b) <= b.outer);
  };
  const onClick = (e: MouseEvent) => {
    const id = bodyAt(e);
    if (id != null) onPick(id);
  };
  renderer.domElement.addEventListener("click", onClick);
  // Once a frame at most, and only when the body under the pointer changes; not while dragging the view.
  let hovered: number | null = null;
  let hoverFrame = 0;
  const setHovered = (id: number | null) => {
    if (id === hovered) return;
    hovered = id;
    renderer.domElement.style.cursor = id == null ? "" : "pointer";
    onHover?.(id);
  };
  const onMove = (e: PointerEvent) => {
    if (e.buttons || hoverFrame) return;
    const at = { clientX: e.clientX, clientY: e.clientY };
    hoverFrame = requestAnimationFrame(() => {
      hoverFrame = 0;
      const id = bodyAt(at);
      setHovered(id);
      const belt = id == null ? beltAt() : undefined;
      const title = belt ? beltTitle(belt.belt) : "";
      if (renderer.domElement.title !== title) renderer.domElement.title = title;
    });
  };
  const onLeave = () => {
    cancelAnimationFrame(hoverFrame);
    hoverFrame = 0;
    setHovered(null);
  };
  renderer.domElement.addEventListener("pointermove", onMove);
  renderer.domElement.addEventListener("pointerleave", onLeave);

  /*
    The wheel: towards the point under the mouse on the system's plane, by a factor a notch. The factor grows with how
    far out the camera is (owner: "the further back you are zoomed out, the faster it zooms in to your mouse"): from
    1.15 a notch close in to about 1.6 at a hundred thousand light-seconds.
  */
  const onWheel = (e: WheelEvent) => {
    e.preventDefault();
    raycaster.setFromCamera(ndc(e), camera);
    const p = new THREE.Vector3();
    if (!raycaster.ray.intersectPlane(plane, p)) p.copy(controls.target);
    const dist = camDist();
    const notch = 0.15 + 0.09 * Math.max(0, Math.log10(Math.max(1, dist / 20)));
    const ticks = Math.max(-3, Math.min(3, e.deltaY / 100));
    let k = (1 + notch) ** ticks;
    // Not past a light-second's view, nor out past the whole system three times over.
    const far = Math.max(60, bounds * 6);
    k = Math.max(0.5 / dist, Math.min(far / dist, k));
    camera.position.sub(p).multiplyScalar(k).add(p);
    controls.target.sub(p).multiplyScalar(k).add(p);
    controls.update();
    render();
  };
  renderer.domElement.addEventListener("wheel", onWheel, { passive: false });

  function clearGroup(g: THREE.Group): void {
    for (const o of [...g.children]) {
      g.remove(o);
      o.traverse((x) => {
        if (x instanceof CSS2DObject) x.element.remove();
        const m = x as THREE.Mesh;
        // A sprite's square is three.js' own, shared by every sprite: not ours to dispose.
        if (!(x instanceof THREE.Sprite)) m.geometry?.dispose?.();
        const mat = m.material as THREE.Material | THREE.Material[] | undefined;
        if (Array.isArray(mat)) mat.forEach((q) => q.dispose());
        else {
          // A body's picture goes with its material (a material's dispose leaves its map); the canvas stays cached.
          (mat as THREE.MeshBasicMaterial | undefined)?.map?.dispose?.();
          mat?.dispose?.();
        }
      });
    }
  }
  const clear = () => {
    clearGroup(group);
    drawn = [];
    belts = [];
  };

  const label = (text: string, cls: string, at: THREE.Vector3) => {
    const el = document.createElement("div");
    el.className = cls;
    el.textContent = text;
    const o = new CSS2DObject(el);
    o.position.copy(at);
    // Hanging from the body's centre; scaleToZoom pads it down past the body's edge.
    o.center.set(0.5, 0);
    group.add(o);
    return o;
  };

  const flat = (p: { x: number; y: number }) => new THREE.Vector3(p.x, p.y, 0);
  /** Where the scale draws a body, and what it orbits. */
  const placeOf = (b: ScanRouteBodyDTO) => (mode === "true" ? flat(b.pos) : flat(b.viewPos));
  const centreOf = (b: ScanRouteBodyDTO) => {
    const c = mode === "true" ? b.parentPos : b.ringCentre;
    return c ? flat(c) : null;
  };

  /**
   * The far clipping plane follows the system's size: fixed at 10 M, a system with a far companion (Alpha Centauri's
   * Proxima, 4.8 M ls out) put the fitted camera (2.4x the frame away) past it and nothing was drawn (owner 2026-12-05:
   * "the Scan route is broken and empty"). The wheel may back out to 6x the frame, so 8x is kept.
   */
  function setFar(): void {
    const want = Math.max(1e7, bounds * 8);
    if (camera.far !== want) {
      camera.far = want;
      camera.updateProjectionMatrix();
    }
  }

  function fit() {
    setFar();
    camera.position.set(0, 0, Math.max(mode === "true" ? 2 : 30, bounds * 2.4));
    controls.target.set(0, 0, 0);
    camera.up.set(0, 0, 1);
    camera.lookAt(0, 0, 0);
    controls.update();
    gridSize = 0;
    render();
  }

  /** How far round a body to show: its own moons, or what it orbits at the edge. */
  function spanOf(b: ScanRouteBodyDTO): number {
    const at = placeOf(b);
    const kids = shownData!.bodies.filter((x) => x.parentId === b.id).map((x) => placeOf(x).distanceTo(at));
    const c = centreOf(b);
    const own = c ? c.distanceTo(at) : 0;
    return Math.max(kids.length ? Math.max(...kids) * 1.3 : own * 0.7, mode === "true" ? Math.max(1, starRadiusLs(b) * 1.5) : 3);
  }

  function focus(id: number) {
    const b = shownData?.bodies.find((x) => x.id === id);
    if (!b) return;
    // The commander chose where to look: following waits for the next body.
    followPaused = true;
    const at = placeOf(b);
    const span = spanOf(b);
    camera.position.set(at.x, at.y, span * 3);
    controls.target.copy(at);
    camera.up.set(0, 0, 1);
    camera.lookAt(at);
    controls.update();
    gridSize = 0;
    render();
  }

  /*
    Following (owner, 2026-11-05: "the zoom in should always include the player as well, and gradually zoom in to the
    location, keeping the player on the screen"): the body and the ship framed together from above, with room round
    them, never closer than focusing on the body alone; eased there over about half a second, so each new place of the
    ship (four a second in supercruise) slides the view rather than jumping it.
  */
  let followId: number | null = null;
  let followPaused = false;
  let shipAt: THREE.Vector3 | null = null;
  let glide = 0;
  const FOLLOW_MS = 450;
  function followFrame(): void {
    if (followId == null || followPaused || !shownData) return;
    const b = shownData.bodies.find((x) => x.id === followId);
    if (!b) return;
    const at = placeOf(b);
    let centre = at;
    let dist = spanOf(b) * 3;
    if (shipAt) {
      centre = at.clone().add(shipAt).multiplyScalar(0.5);
      const aspect = Math.max(0.2, host.clientWidth / Math.max(1, host.clientHeight));
      const half = Math.max(Math.abs(at.y - shipAt.y) / 2, Math.abs(at.x - shipAt.x) / 2 / aspect);
      dist = Math.max(dist, (half * 1.45) / Math.tan((camera.fov * Math.PI) / 360));
    }
    const goal = new THREE.Vector3(centre.x, centre.y, dist);
    // Close enough already: no glide for a hair's move.
    if (goal.distanceTo(camera.position) < dist * 0.01 && Math.abs(controls.target.x - centre.x) + Math.abs(controls.target.y - centre.y) < dist * 0.01) return;
    const fromPos = camera.position.clone();
    const fromTarget = controls.target.clone();
    const toTarget = new THREE.Vector3(centre.x, centre.y, 0);
    const t0 = performance.now();
    cancelAnimationFrame(glide);
    const step = () => {
      const k = Math.min(1, (performance.now() - t0) / FOLLOW_MS);
      const e = 1 - (1 - k) ** 3;
      camera.position.lerpVectors(fromPos, goal, e);
      controls.target.lerpVectors(fromTarget, toTarget, e);
      camera.up.set(0, 0, 1);
      camera.lookAt(controls.target);
      controls.update();
      gridSize = 0;
      render();
      glide = k < 1 ? requestAnimationFrame(step) : 0;
    };
    glide = requestAnimationFrame(step);
  }
  // The commander's own pan, tilt or wheel pauses following (the glide's own moves come through controls.update).
  const pauseFollow = () => {
    if (followId == null) return;
    followPaused = true;
    cancelAnimationFrame(glide);
  };
  renderer.domElement.addEventListener("pointerdown", pauseFollow);
  renderer.domElement.addEventListener("wheel", pauseFollow, { passive: true });

  function show(d: ScanRouteDTO, scale: ScanScale) {
    const modeChanged = scale !== mode;
    mode = scale;
    shownData = d;
    clear();
    let far = mode === "true" ? 1 : 10;
    const ringMat = new THREE.LineBasicMaterial({ color: 0x2a3550, transparent: true, opacity: 0.85 });
    const sphere = new THREE.SphereGeometry(1, 20, 14);
    for (const b of d.bodies) {
      const at = placeOf(b);
      const real = mode === "true" ? starRadiusLs(b) : 0;
      far = Math.max(far, Math.hypot(at.x, at.y) + real * 1.5);
      // The orbit: a circle round what it orbits, through the body (seen from above).
      const c = centreOf(b);
      const r = c ? Math.hypot(at.x - c.x, at.y - c.y) : 0;
      if (c && r > 0) {
        // Drawn round zero and moved to its centre: around a body 4.8 M ls out (Alpha Centauri's Proxima) a 5 ls orbit in
        // absolute coordinates snapped to the GPU's 32-bit float steps and came out jagged (owner 2026-12-05).
        const pts = Array.from({ length: 129 }, (_, k) => {
          const a = (k / 128) * Math.PI * 2;
          return new THREE.Vector3(r * Math.cos(a), r * Math.sin(a), 0);
        });
        const ring = new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), ringMat);
        ring.position.set(c.x, c.y, 0);
        group.add(ring);
      }
      for (const belt of b.belts ?? []) {
        const ring = drawBelt(belt, mode === "true" ? belt.ls : belt.view, `${d.addr}:${b.id}`, renderer.getPixelRatio());
        ring.group.position.copy(at);
        group.add(ring.group);
        belts.push(ring);
        far = Math.max(far, Math.hypot(at.x, at.y) + ring.outer);
      }
      const size = bodySize(b);
      /*
        The body as the System map draws it (owner 2026-12-19; scanRouteIcons.ts), facing the camera like an icon,
        over the orbits and the route (drawn last, no depth test: it sits on the plane they are drawn in). A plain
        sphere in its type's colour where no picture can be drawn.
      */
      const icon = bodyIcon(b, d.mainStar, d.systemAddress);
      let mesh: THREE.Object3D;
      let k = 1;
      if (icon) {
        const tex = new THREE.CanvasTexture(icon.canvas);
        tex.colorSpace = THREE.SRGBColorSpace;
        const sprite = new THREE.Sprite(
          new THREE.SpriteMaterial({ map: tex, transparent: true, opacity: b.mapped ? 0.45 : 1, depthTest: false, depthWrite: false }),
        );
        // The larger the further down: a planet stands on a giant star's disc, not under it.
        sprite.renderOrder = 2 - size / 100;
        k = 2 * icon.extent;
        mesh = sprite;
      } else {
        mesh = new THREE.Mesh(
          sphere,
          new THREE.MeshBasicMaterial({
            color: b.kind === "star" ? starColour(b.cls) : planetColour(b.cls),
            transparent: b.mapped,
            opacity: b.mapped ? 0.45 : 1,
          }),
        );
      }
      mesh.position.copy(at);
      group.add(mesh);
      let halo: THREE.Mesh | null = null;
      // A skipped stop is drawn as any other body: no ring, no colour.
      const target = d.skipped?.includes(b.id) ? null : b.target;
      if (target) {
        // A ring for a body of radius 1, sized with it (scaleToZoom).
        halo = new THREE.Mesh(
          new THREE.RingGeometry(1.5, 1.8, 32),
          new THREE.MeshBasicMaterial({ color: TARGET_COLOUR[target], side: THREE.DoubleSide, transparent: true, depthTest: false }),
        );
        halo.renderOrder = 1.99;
        halo.position.copy(at);
        group.add(halo);
      }
      const near = d.route.order.indexOf(b.id);
      // Compact: moons named only on the route (they crowd their planet); true: by their size on screen (scaleToZoom).
      let lab: CSS2DObject | null = null;
      if (mode === "true" || !b.moon || near >= 0)
        lab = label(
          (near >= 0 ? `${near + 1}. ` : "") + b.short,
          `scan-route-label scan-route-label--${target ?? (b.kind === "star" ? "star" : "plain")}`,
          at,
        );
      const world = mode === "true" ? real : size;
      drawn.push({ id: b.id, mesh, k, halo, size, world, r: 0, room: Infinity, label: lab, labelPx: -1, stop: near >= 0, orbit: 2 * r });
    }
    // The route: from the arrival star (or the body the ship is at) through the stops in order.
    const start = d.bodies.find((b) => b.id === d.startId);
    const stops = d.route.order.map((id) => d.bodies.find((b) => b.id === id)).filter((b): b is ScanRouteBodyDTO => !!b);
    if (start && stops.length) {
      // From the start, the line moved there (32-bit floats far out, as the orbits).
      const o = placeOf(start);
      const pts = [start, ...stops].map((b) => placeOf(b).sub(o).setZ(mode === "true" ? 0 : 0.05));
      const line = new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), new THREE.LineBasicMaterial({ color: 0xff9e33, transparent: true }));
      line.renderOrder = 1;
      line.position.set(o.x, o.y, 0);
      group.add(line);
    }
    // Bodies the honk counted and nobody has scanned: on a ring outside the system, filling in as they are found.
    const missing = d.bodyCount.missing;
    const ring = mode === "true" ? far * 1.15 + 1 : far + 6;
    for (let k = 0; k < missing; k++) {
      const a = (k / Math.max(1, missing)) * Math.PI * 2 + 0.3;
      const at = new THREE.Vector3(ring * Math.cos(a), ring * Math.sin(a), 0);
      const m = new THREE.Mesh(sphere, new THREE.MeshBasicMaterial({ color: 0x55606f }));
      m.position.copy(at);
      group.add(m);
      const lab = label("?", "scan-route-label scan-route-label--missing", at);
      const world = mode === "true" ? 0 : 0.45;
      drawn.push({ id: -1, mesh: m, k: 1, halo: null, size: 0.45, world, r: 0, room: Infinity, label: lab, labelPx: -1, stop: true, orbit: 0 });
    }
    // Each body's room: how far its nearest neighbour is (it grows into a quarter of that on screen).
    for (const a of drawn) {
      for (const b of drawn) {
        if (a === b) continue;
        const dist = a.mesh.position.distanceTo(b.mesh.position);
        if (dist < a.room) a.room = dist;
      }
    }
    // Framed again for another system or scale, or when this one grew or shrank a good deal.
    const key = `${d.addr}|${mode}`;
    const grew = Math.abs(far + 8 - bounds) > bounds * 0.25;
    bounds = mode === "true" ? far * 1.25 : far + 8;
    setFar();
    if (key !== shownKey || modeChanged || grew) fit();
    shownKey = key;
    gridSize = 0;
    drawShip();
    render();
  }

  /*
    The ship: at the body the journal or the netlog last put it near (else where the route starts). With a fix from the
    target (the HUD's distance to it, or the netlog measuring from it): on its leg to the target (nextLeg), from where
    it was, never back, held where it was when the fix is lost; else at the netlog's body only when near it and no leg
    has moved it. The fix's direction is in the game's axes, which the orbits' are not (plan 1.3.5 R-1), so only the
    distance is used. A line runs on to the body targeted, the arrow pointing along it.
  */
  function drawShip(): void {
    clearGroup(shipGroup);
    shipArrow = null;
    shipAt = null;
    const d = shownData;
    if (!ship || !d) return;
    const byId = (id: number | null) => (id == null ? undefined : d.bodies.find((b) => b.id === id));
    const base = byId(ship.atId) ?? byId(d.startId);
    const spot = (id: number): ShipSpot | null => {
      const b = byId(id);
      return b ? { pos: b.pos, view: b.viewPos } : null;
    };
    const ref = ship.fix ? byId(ship.fix.refId) : undefined;
    leg = nextLeg(
      leg,
      { addr: d.addr, atId: ship.atId, atFrom: ship.atFrom, targetId: ship.targetId, distLs: ship.fix && ship.fix.refId === ship.targetId ? ship.fix.distLs : null },
      spot,
      base?.id ?? null,
    );
    const target = byId(ship.targetId) && ship.targetId !== base?.id ? byId(ship.targetId) : undefined;
    const legTo = leg ? spot(leg.targetId) : null;
    const draw = (p: ShipSpot) => (mode === "true" ? flat(p.pos) : flat(p.view));
    let at: THREE.Vector3 | null = base ? placeOf(base) : null;
    let travelling = false;
    if (leg && legTo && (leg.t > 0 || leg.fromId == null)) {
      at = draw(legSpot(leg, legTo));
      travelling = true;
    } else if (ref && ship.fix && ref.id !== ship.targetId && ship.fix.distLs <= SHIP_NEAR_LS) at = placeOf(ref);
    if (!at) return;
    shipAt = at.clone();
    if (target) {
      // From the ship, the line moved there (32-bit floats far out, as the orbits and the route).
      const ends = [new THREE.Vector3(0, 0, 0.06), placeOf(target).sub(at).setZ(0.06)];
      // The route's next stop: a plain line on along the route. Another body targeted (out of order): the route stays
      // as it is and a dotted blue line runs to the body the commander chose.
      const offRoute = ship.nextInLine != null && target.id !== ship.nextInLine;
      const dash = ends[0]!.distanceTo(ends[1]!) / 60;
      const line = new THREE.Line(
        new THREE.BufferGeometry().setFromPoints(ends),
        offRoute
          ? new THREE.LineDashedMaterial({ color: 0x4d8dff, dashSize: dash, gapSize: dash, transparent: true, opacity: 0.9 })
          : new THREE.LineBasicMaterial({ color: 0x7fe3ff, transparent: true, opacity: 0.7 }),
      );
      if (offRoute) line.computeLineDistances();
      line.renderOrder = 1;
      line.position.set(at.x, at.y, 0);
      shipGroup.add(line);
    }
    const el = document.createElement("div");
    el.className = "scan-route-ship" + (travelling ? " is-travelling" : "");
    el.title = "Your ship";
    const arrow = document.createElement("span");
    arrow.className = "scan-route-ship__arrow";
    arrow.textContent = "▲";
    el.appendChild(arrow);
    const o = new CSS2DObject(el);
    o.position.copy(at);
    // On the line while travelling; at a body, above it, clear of its name under it.
    if (travelling) o.center.set(0.5, 0.5);
    else o.center.set(0.5, 1.3);
    shipGroup.add(o);
    if (target) shipArrow = { el: arrow, from: at.clone(), to: placeOf(target) };
  }

  /** The arrow turned towards the target as drawn on the screen (the view tilts and turns). */
  function turnArrow(): void {
    if (!shipArrow) return;
    const a = shipArrow.from.clone().project(camera);
    const b = shipArrow.to.clone().project(camera);
    const dx = (b.x - a.x) * host.clientWidth;
    const dy = -(b.y - a.y) * host.clientHeight;
    if (Math.hypot(dx, dy) < 1) return;
    // The ▲ points up: turned by the line's angle on the screen plus a quarter turn.
    shipArrow.el.style.transform = `rotate(${((Math.atan2(dy, dx) * 180) / Math.PI + 90).toFixed(1)}deg)`;
  }

  return {
    show,
    clear() {
      clear();
      clearGroup(shipGroup);
      shipArrow = null;
      leg = null;
      render();
    },
    setShip(m) {
      ship = m;
      drawShip();
      followFrame();
      render();
    },
    follow(id) {
      if (id !== followId) followPaused = false;
      followId = id;
      if (id == null) cancelAnimationFrame(glide);
      followFrame();
    },
    fit,
    focus,
    setNames(n, id) {
      names = n;
      nextId = id;
      render();
    },
    dispose() {
      cancelAnimationFrame(frame);
      ro.disconnect();
      controls.removeEventListener("change", render);
      renderer.domElement.removeEventListener("click", onClick);
      renderer.domElement.removeEventListener("pointermove", onMove);
      renderer.domElement.removeEventListener("pointerleave", onLeave);
      cancelAnimationFrame(hoverFrame);
      cancelAnimationFrame(glide);
      renderer.domElement.removeEventListener("wheel", onWheel);
      renderer.domElement.removeEventListener("pointerdown", pauseFollow);
      renderer.domElement.removeEventListener("wheel", pauseFollow);
      clear();
      clearGroup(grid);
      clearGroup(shipGroup);
      controls.dispose();
      renderer.dispose();
      // Without it the closed screen's drawing (over 100 MB) waits for the browser to notice.
      renderer.forceContextLoss();
      renderer.domElement.remove();
      labels.domElement.remove();
    },
  };
}
