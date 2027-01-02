/**
 * The 3D galaxy map's engine (G1–G2, galaxy-plan-28092026): renderer, camera and controls,
 * the layers, picking, groups, labels, and a frame loop that only runs when something changed.
 *
 * Frame: (1) the backdrop — the Milky Way picture and region borders — straight to the screen; (2) every
 * system summed additively into a half-float buffer; (3) that buffer tone-mapped and added on top;
 * (4) the routes as neon lines, drawn into a picture of their own first (neonLines.ts), the group rings, the pins and
 * the hover / selection markers, crisp, on top of everything.
 *
 * Data: the overview (every system, ~1.5 ly precision, or every 16th in light mode) is loaded once.
 * Close in, the 1,280 ly cells around the camera's target are fetched as tiles (0.02 ly) and the
 * overview hides its own points inside them through a one-texel-per-cell mask.
 *
 * Groups (G2): fixed grids — sector cubes, then 320 ly, then 80 ly — picked by camera distance, so a
 * group never jumps while zooming. Clicking a group flies into it. Inside 800 ly the systems stand on
 * their own: hover names them, click selects one (GPU picking: every tile point renders its id).
 *
 * Controls (his test, 2026-09-28): left drag pans on the galactic plane, right drag tilts (0–85°,
 * toward Sol's side from the top view) and turns, wheel/middle zooms to the cursor, Shift/Ctrl + left
 * rotates for a trackpad. Top-down with the core at the top is the start.
 */
import * as THREE from "three";
import { MapControls } from "three/examples/jsm/controls/MapControls.js";
import type { RegionOutlines } from "../../shared/regionBorders";
import type { CellList } from "./galaxyBinary";
import type { Colour } from "./mapConstants";
import type { StarOrder } from "./starOrder";
import { CLOUDS_OVER_PLANE, CORE, makeRenderTarget, TOP_HEIGHT } from "./engineGl";
import * as engineBackdrop from "./engineBackdrop";
import * as engineControls from "./engineControls";
import * as engineData from "./engineData";
import * as engineDebug from "./engineDebug";
import * as engineFilter from "./engineFilter";
import * as engineFrame from "./engineFrame";
import * as engineMarkers from "./engineMarkers";
import * as enginePicking from "./enginePicking";
import * as engineReach from "./engineReach";
import * as engineStars from "./engineStars";
import { NeonLayer, type NeonLine } from "./neonLines";
import { makeChosenMark, makeShipMark, type Mark } from "./pointers";
import type {
  EngineOptions,
  EngineStats,
  HoverInfo,
  MarkerItem,
  MarkerLayer,
  MarkerLook,
  Selection,
  ShownGroup,
  TileEntry,
} from "./engineTypes";

/*
  The types, the constants and the WebGL builders that need no engine state live in engineTypes.ts and
  engineGl.ts since the audit of 2026-10-22. The public ones are re-exported, so GalaxyMap3D imports
  them from here as before.

  The method groups live in engine*.ts since the 1.4.4 class refactor: engineData (the overview and the close-up
  tiles), engineFilter (the value floor and the Filter drawer), engineBackdrop (clouds, picture, outlines),
  engineStars (Colour by: Star), engineReach (Performance: what of it all is drawn), engineMarkers (rings, marker layers, lines), engineControls (views, glides, Elite
  keys), engineGroups (the rings of the grid), enginePicking (the mouse), engineLabels (names), engineFrame (the frame
  loop) and engineDebug (test handles, the benchmark, dispose). Each takes the engine; the class keeps the state and a one-line method of each
  public name, so no caller changed. The fields those modules read are not `private` for that reason.
*/
export type {
  EngineLabel,
  EngineOptions,
  EngineStats,
  HoverInfo,
  MarkerItem,
  Selection,
} from "./engineTypes";

export class GalaxyEngine {
  readonly renderer: THREE.WebGLRenderer;
  readonly camera: THREE.PerspectiveCamera;
  readonly controls: MapControls;
  readonly backdrop = new THREE.Scene();
  readonly points = new THREE.Scene();
  readonly overlay = new THREE.Scene();
  readonly pickScene = new THREE.Scene();
  readonly composite: {
    scene: THREE.Scene;
    camera: THREE.OrthographicCamera;
    material: THREE.ShaderMaterial;
  };
  accum: THREE.WebGLRenderTarget;
  readonly pickTarget = new THREE.WebGLRenderTarget(9, 9, {
    type: THREE.UnsignedByteType,
    depthBuffer: true,
  });
  readonly pickCamera = new THREE.PerspectiveCamera();
  readonly pickFrustum = new THREE.Frustum();
  readonly tmpMat = new THREE.Matrix4();
  /*
    Elite-style controls (owner, 2026-10-06; View > "Elite controls"): a cross-hair at the camera's target
    with its shadow on the galactic plane; W/A/S/D move it along the plane, Q/E turn, R/F raise and lower
    it; left drag turns and tilts all the way round (to look at the map from under it), right drag turns
    and raises / lowers. The speed follows the distance, so zoomed out it covers more ground.
  */
  elite = false;
  readonly keys = new Set<string>();
  keyT = 0;
  rightDrag: { x: number; y: number } | null = null;
  crosshair: THREE.Group | null = null;
  readonly pointUniforms = {
    uSize: { value: 5 },
    uViewH: { value: 800 },
    uIntensity: { value: 0.6 },
    uMode: { value: 0 },
    uMinValue: { value: 0 },
    uMinSize: { value: 1.5 },
    uFilter: { value: 0 },
    uMatchBoost: { value: 1 },
    ...engineStars.starUniforms(),
    ...engineReach.reachUniforms(),
  };
  /** View > Performance (engineReach.ts), its uniforms, what the camera sees through them, and the pointer (-1 to 1). */
  level = engineReach.MAP_LEVELS[engineReach.DEFAULT_LEVEL]!;
  readonly reach = { uReach: this.pointUniforms.uReach, uCircle: this.pointUniforms.uCircle };
  readonly sight = new THREE.Frustum();
  pointer = { x: 0, y: 0 };
  /** The overview's order on the card, and per frame how many of each cell are wanted and the runs drawn. */
  order: StarOrder | null = null;
  want: Float32Array | null = null;
  /** And how many of each already look whole (engineReach.ts inFewCalls). */
  enough: Float32Array | null = null;
  runs: { first: Int32Array; count: Int32Array; n: number; evenly: number } | null = null;
  /** The part of its stars the map draws while it moves, less where frames come too slowly (engineFrame.ts pace). */
  ease = 1;
  /** The time from frame to frame while it moves, ms, and when the last one was drawn. */
  paceMs = 0;
  paceAt = 0;
  /** What passes the filter or the value floor, each of them, where that is a few (engineFilter.ts). */
  apart: THREE.Points | null = null;
  /** What the View menu asked for; uMode is what is drawn (engineStars.ts). */
  colourMode: Colour = 0;
  /** Each system's main star by bio-index ordinal, once "Colour by: Star" has asked for them. */
  starClasses: Uint8Array | null = null;
  /**
   * With a value floor the survivors are few, and at the brightness meant for millions they vanish
   * (≥100 M: 260 systems, invisible from afar). They get this much more light, and a bigger dot.
   */
  floorBoost = 1;
  readonly pickUniforms = {
    uSize: this.pointUniforms.uSize,
    uViewH: { value: 800 },
    uMinValue: this.pointUniforms.uMinValue,
    uFilter: this.pointUniforms.uFilter,
    ...this.reach,
  };
  /**
   * The Filter drawer (owner, 2026-10-04): bits over bio-index ordinals, the systems that have what was
   * ticked. Null when nothing is ticked.
   */
  filterBits: Uint8Array | null = null;
  filterMatched = 0;
  overviewMatch: Uint8Array | null = null;
  /** The overview's values, kept to count what clears the value floor. */
  overviewValues: Uint16Array | null = null;
  readonly ringUniforms = { uPixelRatio: { value: 1 } };
  /** Marker dots shrink from afar (autoExpose sets it). */
  readonly markerScale = { value: 1 };
  /** While the map colours by star the marker layers are stars too: how much of their glow, 0 for dots (engineStars.ts). */
  readonly markerStars = { value: 0 };
  overview: THREE.Points | null = null;
  overviewMaterial: THREE.ShaderMaterial | null = null;
  cells: CellList | null = null;
  /** How many systems each cell holds, by its key (engineStars.ts). */
  cellSystems: Map<string, number> | null = null;
  sectorNames: string[] | null = null;
  sectorNamesAsked = false;
  mask: THREE.DataTexture | null = null;
  readonly tiles = new Map<string, TileEntry>();
  readonly slots = new Map<number, TileEntry>();
  nextSlot = 1;
  readonly inflight = new Set<string>();
  /** Tiles that failed, and when each may be asked for again (engineData.ts). */
  readonly tileRetryAt = new Map<string, number>();
  wanted: string[] = [];
  photo: THREE.Mesh | null = null;
  /** The Milky Way as clouds in 3D (setClouds): the light, then the dust over it. */
  clouds: THREE.Points[] = [];
  readonly cloudSheet = engineBackdrop.makeCloudSheet();
  readonly cloudUniforms = {
    uScale: { value: 1 },
    uMaxPx: { value: 256 },
    uOpacity: { value: 1 },
    /** The light's opacity from afar: the dust dims at full strength whatever share the light has. */
    uFull: { value: CLOUDS_OVER_PLANE },
    uPart: { value: 1 },
  };
  borders: THREE.LineSegments | null = null;
  /**
   * When the systems and the Milky Way (picture or clouds) arrived, for their fade-in (owner 2026-11-16: the map
   * "loads too suddenly"); 0 = not yet. See fadeIn().
   */
  pointsFrom = 0;
  backdropFrom = 0;
  /** The layer switches, kept so a picture or outline that arrives after them still obeys them. */
  photoOn = true;
  /** setMilkyWay's shares; the picture as loaded and setPhotoDetail's smaller copy of it (null at full size). */
  cloudGain = 2;
  pictureGain = 1;
  photoFull: THREE.Texture | null = null;
  photoSmall: THREE.CanvasTexture | null = null;
  photoPx = 4096;
  bordersOn = true;
  anchors: RegionOutlines["anchors"] = [];
  readonly tmpSize = new THREE.Vector2();
  /** The largest point sprite this GPU draws. */
  maxPointPx = 256;
  labelsOn = true;
  groupsOn = true;
  groupMesh: THREE.Points | null = null;
  groupsKey = "";
  /** Every group of the current grid (columns on the plane); only `shownGroups` get a ring. */
  allGroups: ShownGroup[] = [];
  shownGroups: ShownGroup[] = [];
  /** The camera at the last frame (position, then target x and z), to tell whether it moved. */
  readonly camLast = [NaN, NaN, NaN, NaN, NaN];
  /** Camera signature, and when it last changed: names and rings are chosen once it settles. */
  settleAt = 1;
  lodDirty = true;
  readonly hoverMarker: THREE.Points;
  /** The mark round the chosen system (pointers.ts), and its name once the page knows it. */
  readonly chosenMark: ReturnType<typeof makeChosenMark>;
  selectedName: string | null = null;
  hovered: HoverInfo | null = null;
  readonly markerLayers = new Map<string, MarkerLayer>();
  /** The routes, plans and paths, drawn as light (neonLines.ts), over the layers of dots and under a route's own stops. */
  readonly neon = new NeonLayer(3.5);
  routeLine: NeonLine | null = null;
  readonly shipMarker: Mark;
  planeClickMode = false;
  selected: Selection | null = null;
  readonly names = new Map<number, string>();
  namesInflight = false;
  /**
   * After a failed `/api/galaxy/names` (server busy, galaxy index missing) no new request before this time; and the
   * systems an answer left out are not asked for again (review 2026-11-10 F2: with the pointer resting on a system, a
   * failure re-asked every frame, each with a GPU pick and a full render).
   */
  namesRetryAt = 0;
  readonly namesMissing = new Set<number>();
  systemLabels: {
    ordinal: number;
    x: number;
    y: number;
    z: number;
    value: number;
    species: number;
  }[] = [];
  flight: {
    from: THREE.Vector3;
    to: THREE.Vector3;
    fromDist: number;
    toDist: number;
    t0: number;
    ms: number;
  } | null = null;
  needsRender = true;
  raf = 0;
  disposed = false;
  /**
   * The engine's own requests (overview, tiles, names), cancelled by dispose(): a tile or a names answer
   * that came after the map closed used to rebuild cleared state (code review, 2026-10-14).
   */
  readonly requests = new AbortController();
  lastLod = 0;
  down: { x: number; y: number; t: number; button: number } | null = null;
  hoverQueued: { x: number; y: number } | null = null;
  /** Where the mouse last hovered: a name that arrives later is shown there (fetchNames). */
  lastMouse: { x: number; y: number } | null = null;
  readonly stats: EngineStats = {
    phase: "loading",
    overviewPoints: 0,
    stride: 1,
    tilesLoaded: 0,
    tilesWanted: 0,
    tilePoints: 0,
    frames: 0,
    lastFrameMs: 0,
    drawn: 0,
    calls: 0,
    distanceLy: 0,
    tiltDeg: 0,
    level: 0,
    groups: 0,
    stars: "off",
  };
  readonly api: string;
  /** Close-up switches on inside this camera distance. */
  readonly fineDistance: number;
  /** Most close-up cells and systems whatever the level: software rendering pays per point (G1: 921 k near Sol, 131 ms). */
  readonly maxTiles: number;
  readonly maxWanted: number;
  readonly pointBudget: number;

  constructor(
    readonly host: HTMLElement,
    readonly opts: EngineOptions,
  ) {
    this.api = opts.apiBase ?? "";
    const light = opts.tier === "light";
    this.fineDistance = light ? 4_000 : 14_000;
    this.maxTiles = light ? 60 : 400;
    this.maxWanted = light ? 24 : 160;
    this.pointBudget = light ? 250_000 : 6_000_000;

    this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: "high-performance" });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.setClearColor(0x05040a, 1);
    this.renderer.autoClear = false;
    {
      const gl = this.renderer.getContext();
      const range = gl.getParameter(gl.ALIASED_POINT_SIZE_RANGE) as Float32Array | null;
      if (range && range[1]) this.maxPointPx = Math.min(512, range[1]);
    }
    this.pointUniforms.uMaxStar.value = Math.min(this.maxPointPx, light ? 24 : 96);
    host.appendChild(this.renderer.domElement);
    this.renderer.domElement.style.display = "block";

    this.camera = new THREE.PerspectiveCamera(50, 1, 5, 1_000_000);
    // A hair south of overhead: the core at the top of the screen with `up` left as +y — the controls
    // orbit around `up`, and anything else made every tilt run on the wrong axis (G0).
    this.camera.position.set(CORE.x, TOP_HEIGHT, CORE.z + 1);
    this.controls = new MapControls(this.camera, this.renderer.domElement);
    const c = this.controls;
    engineControls.configureControls(c);
    c.addEventListener("change", () => this.invalidate());
    c.addEventListener("start", () => {
      this.flight = null;
      enginePicking.setHover(this, null);
    });

    this.accum = makeRenderTarget(1, 1);
    this.composite = engineFrame.makeComposite(this.accum);

    this.hoverMarker = engineMarkers.makeMarker(this, 22, 0);
    this.chosenMark = makeChosenMark(this.ringUniforms.uPixelRatio);
    this.shipMarker = makeShipMark(this.ringUniforms.uPixelRatio, engineMarkers.ROUTE_COLOUR);
    this.overlay.add(this.hoverMarker, this.chosenMark, this.shipMarker, this.neon.layer);

    const el = this.renderer.domElement;
    el.addEventListener("pointerdown", this.onPointerDown);
    el.addEventListener("pointerup", this.onPointerUp);
    el.addEventListener("pointermove", this.onPointerMove);
    el.addEventListener("pointerleave", this.onPointerLeave);
    el.addEventListener("webglcontextlost", this.onContextLost);
    el.addEventListener("webglcontextrestored", this.onContextRestored);
    window.addEventListener("keydown", this.onKeyDown);
    window.addEventListener("keyup", this.onKeyUp);
    window.addEventListener("blur", this.onBlur);

    this.resize();
    // One frame loop: resize() has started it when the map is shown; a hidden one starts when it is shown.
    this.wake();
  }

  /** The size the buffers were last made for: "w x h @ ratio". */
  sizedFor = "";

  /*
    A tab behind another (Tab view) is display: none, which reads as a 0 x 0 host (owner, 2026-10-07:
    switching to or from the map tab took seconds with the game in front). The buffers used to be
    remade at 1 x 1 on the way out and at full size on the way back, with every point drawn again; now
    a hidden map keeps its buffers and its last frame, and a size that did not change does nothing.
  */
  shown(): boolean {
    return this.host.clientWidth > 0 && this.host.clientHeight > 0;
  }

  resize(): void {
    engineFrame.resize(this);
  }

  /** Load the overview and the cell list; the backdrop comes separately (setBackdrop). */
  load(): Promise<void> {
    return engineData.load(this);
  }

  /**
   * The Milky Way as clouds (owner, 2026-10-04: "make the PNG a 3D cloud, not just another PNG"):
   * galaxyCloudSprites' output, in the picture's pixels, placed by the same rectangle the picture
   * used. The light adds up; the dust, drawn after it, dims what is behind.
   */
  setClouds(
    sprites: Float32Array,
    rect: { x0: number; x1: number; zBottom: number; zTop: number; width: number; height: number },
    stride: number,
  ): void {
    engineBackdrop.setClouds(this, sprites, rect, stride);
  }

  /** The Milky Way picture (already placed in ly) and the region outlines. */
  setBackdrop(
    photo: { url: string; x0: number; x1: number; zBottom: number; zTop: number } | null,
    outlines: RegionOutlines | null,
  ): void {
    engineBackdrop.setBackdrop(this, photo, outlines);
  }

  // ------------------------------------------------------------------------------------- settings

  setLayer(which: "photo" | "borders" | "labels" | "groups", on: boolean): void {
    if (which === "photo") {
      this.photoOn = on;
      if (this.photo) this.photo.visible = on;
    }
    if (which === "borders") {
      this.bordersOn = on;
      if (this.borders) this.borders.visible = on;
    }
    if (which === "labels") this.labelsOn = on;
    if (which === "groups") {
      this.groupsOn = on;
      this.groupsKey = "";
      this.settleAt = performance.now();
    }
    this.invalidate();
  }

  /**
   * G5: only systems worth at least this (100 k CR units, 1×) are drawn, picked, grouped and named.
   * Returns how many systems clear it (the overview's count, times its stride in light mode).
   */
  setMinValue(units: number): number {
    return engineFilter.setMinValue(this, units);
  }

  /**
   * The Filter drawer (owner, 2026-10-04): the systems in `bits` brighter, the rest dimmed (`hide`
   * false) or gone, unclickable and unnamed (`hide` true). Null bits clear it. `matched` sets how much
   * extra light the matches get, as the value floor does for its survivors.
   */
  setFilter(bits: Uint8Array | null, hide: boolean, matched: number): void {
    engineFilter.setFilter(this, bits, hide, matched);
  }

  /** View > Performance: 0 (Low) to 3 (Ultra). */
  setPerformance(level: number): void {
    engineReach.setPerformance(this, level);
  }

  setColourMode(mode: Colour): void {
    engineStars.setColourMode(this, mode);
  }

  /** Layers › Clouds (0 – 3) and Picture (0 – 2): shares of the Milky Way layers' usual strength (owner, 2026-11-23). */
  setMilkyWay(clouds: number, picture: number): void {
    this.cloudGain = clouds;
    this.pictureGain = picture;
    this.invalidate();
  }

  /** Layers › Picture detail: the picture under the clouds, pixels across (pictureCopy). */
  setPhotoDetail(px: number): void {
    this.photoPx = px;
    engineBackdrop.applyPhotoDetail(this);
    this.invalidate();
  }

  /** 0.2 – 4: how quickly dense areas saturate. */
  setExposure(v: number): void {
    this.composite.material.uniforms.uExposure!.value = v;
    this.invalidate();
  }

  view(kind: "top" | "tilted" | "core" | "sol"): void {
    engineControls.view(this, kind);
  }

  /** Glide to a point (game coordinates) at a distance, keeping the viewing angle. */
  flyTo(g: { x: number; y: number; z: number }, distance: number, ms = 700): void {
    engineControls.flyTo(this, g, distance, ms);
  }

  /** Stop a glide where it is (the mouse does this too: any drag or wheel). */
  cancelFlight(): void {
    this.flight = null;
  }

  // ---------------------------------------------------------------------------------- marker layers

  /** Replace a layer's markers (G3: the commander's systems, codex dots). Empty removes it. */
  setMarkers(layer: string, items: MarkerItem[], priority = 1, look: MarkerLook = "dot"): void {
    engineMarkers.setMarkers(this, layer, items, priority, look);
  }

  hasMarkerLayer(layer: string): boolean {
    return this.markerLayers.has(layer);
  }

  setMarkerLayerVisible(layer: string, on: boolean): void {
    const l = this.markerLayers.get(layer);
    if (l) l.points.visible = on;
    if (l?.look === "pin") engineMarkers.placeChosen(this, this.selected);
    this.invalidate();
  }

  /** This session's jumps as a line, and the ship at its end (game coordinates). */
  setRoute(
    route: { x: number; y: number; z: number }[],
    ship: { x: number; y: number; z: number } | null,
  ): void {
    engineMarkers.setRoute(this, route, ship);
  }
  shipPos: { x: number; y: number; z: number } | null = null;
  routeSig = "";

  planLine: NeonLine | null = null;
  planStops: { x: number; y: number; z: number; label: string }[] = [];
  badges: { x: number; y: number; z: number; text: string }[] = [];

  /**
   * Small badges beside systems that are the commander's own (owner, 2026-10-13: his carrier's system and his
   * colonies "get a little icon"): shown like the plan's stop numbers, whatever the Names toggle says.
   */
  setBadges(items: { x: number; y: number; z: number; text: string }[]): void {
    this.badges = items;
    engineMarkers.placeChosen(this, this.selected);
    this.invalidate();
  }

  /** G5.3: the planned chain — a line from the ship through each stop, and each stop's number. */
  setPlan(
    stops: { x: number; y: number; z: number; label: string }[],
    from: { x: number; y: number; z: number } | null,
    /** The route comes back to `from` (plan 5.8). */
    loop = false,
  ): void {
    engineMarkers.setPlan(this, stops, from, loop);
  }

  pathLines = new Map<string, NeonLine>();

  /**
   * A named route in game coordinates (the expedition plan, the neutron route): drawn like the plan line, in its
   * own colour, beside it rather than instead of it. Fewer than two points removes it.
   */
  setPathLine(name: string, pts: { x: number; y: number; z: number }[], colour: number): void {
    engineMarkers.setPathLine(this, name, pts, colour);
  }

  outlines = new Map<string, THREE.Line>();

  /** A named thin line in game coordinates, for a shape rather than a way (a boxel's cube). */
  setOutline(name: string, pts: { x: number; y: number; z: number }[], colour: number): void {
    engineMarkers.setOutline(this, name, pts, colour);
  }

  circleSets = new Map<string, THREE.LineSegments>();

  /**
   * Rings in the galactic plane, one per centre, radius in ly (an expedition species' position rule, plan
   * 2.6: the nebulae and the cluster records it is measured from). An empty list removes them.
   */
  setCircles(name: string, circles: { x: number; y: number; z: number; r: number }[], colour: number): void {
    engineMarkers.setCircles(this, name, circles, colour);
  }

  getShip(): { x: number; y: number; z: number } | null {
    return this.shipPos;
  }

  /** While on, a click on empty space is reported (onPlaneClick) instead of flying toward it. */
  setPlaneClickMode(on: boolean): void {
    this.planeClickMode = on;
  }

  /**
   * Frame a set of points (a codex region's dots, a plan) from above; `margin` > 1 leaves room round
   * them (the plan's drawer and panel cover both sides of the canvas).
   */
  fitTo(points: { x: number; z: number }[], margin = 1.15): void {
    engineControls.fitTo(this, points, margin);
  }

  select(sel: Selection | null): void {
    this.selected = sel;
    this.selectedName = null;
    engineMarkers.placeChosen(this, sel);
    this.opts.onSelect?.(sel);
    this.invalidate();
  }

  /** The chosen system's name, written under its mark and on the arrow at the edge when it is out of view. */
  setSelectedName(name: string | null): void {
    this.selectedName = name;
    this.invalidate();
  }

  /** Glide to the chosen system, as near as the camera is now. */
  showSelected(): void {
    if (this.selected) this.flyTo(this.selected, this.camera.position.distanceTo(this.controls.target));
  }

  // -------------------------------------------------------------------------------------- picking

  /** The tile system under a screen point (CSS px), or null. Renders a 9 × 9 window of ids. */
  pickSystem(x: number, y: number): { tile: TileEntry; index: number } | null {
    return enginePicking.pickSystem(this, x, y);
  }

  onPointerDown = (ev: PointerEvent): void => enginePicking.onPointerDown(this, ev);
  onPointerUp = (ev: PointerEvent): void => enginePicking.onPointerUp(this, ev);
  onPointerMove = (ev: PointerEvent): void => enginePicking.onPointerMove(this, ev);
  onPointerLeave = (): void => enginePicking.onPointerLeave(this);

  /*
    The GPU took the context back (a driver reset, a laptop switching GPUs). Without preventDefault it
    never comes back; when it does, three.js uploads everything again on the next frame — but no frame
    was asked for, so the map stayed black until the camera moved (plan 2.5, Opus 23).
  */
  onContextLost = (ev: Event): void => {
    ev.preventDefault();
  };
  onContextRestored = (): void => {
    this.sizedFor = ""; // a new context: its buffers are made afresh
    this.cloudSheet.drawnFor = "";
    this.resize();
    this.invalidate();
  };

  // --------------------------------------------------------------------------------------- frames

  invalidate(): void {
    this.needsRender = true;
    this.wake();
  }

  /** Start the frame loop again if it stopped while the map was hidden. */
  wake(): void {
    if (!this.disposed && this.raf === 0 && this.shown()) this.raf = requestAnimationFrame(this.loop);
  }

  // ---------------------------------------------------------------------------- Elite controls

  /** Elite-style controls on or off (see the note at `elite`). */
  setEliteControls(on: boolean): void {
    engineControls.setEliteControls(this, on);
  }

  onKeyDown = (ev: KeyboardEvent): void => engineControls.onKeyDown(this, ev);
  onKeyUp = (ev: KeyboardEvent): void => {
    this.keys.delete(ev.code);
  };
  onBlur = (): void => {
    this.keys.clear();
  };

  loop = (): void => engineFrame.loop(this);

  /** One frame, now. Also what the benchmark times. */
  renderFrame(): void {
    engineFrame.renderFrame(this);
  }

  /** "Powered by EDAstro" over the disc, seen only from near Sol towards the core (easterEgg.ts). */
  egg: THREE.Mesh | null = null;

  debugEgg(): { visible: boolean; opacity: number } {
    return engineDebug.debugEgg(this);
  }

  /*
    To the page only when something it shows changed (plan 2.5, Opus 23): the level-of-detail pass
    publishes every 200 ms while the camera moves, and each one re-rendered the whole map component —
    for a pan, with the same distance, tilt and sectors. The frame counters are not shown.
  */
  private publishedSig = "";
  publish(): void {
    const { frames: _f, lastFrameMs: _ms, drawn: _d, calls: _c, ...shown } = this.stats;
    const sig = JSON.stringify(shown);
    if (sig === this.publishedSig) return;
    this.publishedSig = sig;
    this.opts.onStats?.({ ...this.stats });
  }

  getStats(): EngineStats {
    return { ...this.stats };
  }

  /** For tests: the filter's state on the GPU side, and how many overview points it marks. */
  debugFilter(): { mode: number; overviewMatched: number; tilesMatched: number } {
    return engineDebug.debugFilter(this);
  }

  /** For tests: where a marker layer's first on-screen dot is (CSS px). */
  debugMarker(layer: string): { x: number; y: number; id: string } | null {
    return engineDebug.debugMarker(this, layer);
  }

  /** For tests: the screen position (CSS px) of the first shown group, and of a loaded system. */
  debugTargets(): {
    group: { x: number; y: number } | null;
    system: { x: number; y: number; ordinal: number } | null;
  } {
    return engineDebug.debugTargets(this);
  }

  /** Back-to-back frames with a GPU sync after each; independent of requestAnimationFrame. */
  bench(frames = 30): { avgMs: number; p95Ms: number; canvas: string } {
    return engineDebug.bench(this, frames);
  }

  dispose(): void {
    engineDebug.dispose(this);
  }
}
