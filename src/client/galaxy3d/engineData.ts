/*
  The galaxy map's systems: the overview loaded once, and the close-up tiles fetched, shown and evicted as the camera
  moves (1.4.4 class refactor: moved out of GalaxyEngine.ts, which keeps the state and load() as a one-line method).
*/
import * as THREE from "three";
import {
  TILE_ORIGIN,
  TILE_SIZE_LY,
  TILE_STEP_LY,
  cellKey,
  cellMin,
  maskTexel,
} from "../../shared/galaxyGrid";
import type { CellCoord } from "../../shared/galaxyGrid";
import { readCells, readOverview, readTile, type OverviewPoints, type Tile } from "./galaxyBinary";
import { overviewVertex, pickFragment, pickVertex, pointFragment, tileVertex } from "./shaders";
import { clustersFromTile, levelForDistance } from "./clusters";
import { setPointAttributes } from "./pointAttributes";
import { makeCellMask } from "./engineGl";
import { fillMatch, refreshFilter } from "./engineFilter";
import { setStars } from "./engineStars";
import { CLOSE_UP, drawRuns, look, overviewOrdinal, seen } from "./engineReach";
import { arrange } from "./starOrder";
import type { TileEntry } from "./engineTypes";
import type { GalaxyEngine } from "./GalaxyEngine";

/** A tile that failed is asked for again after this long, as the names are (engineGl.ts NAMES_RETRY_MS). */
const TILE_RETRY_MS = 5_000;

/** GalaxyEngine.load: the overview and the cell list. */
export async function load(eng: GalaxyEngine): Promise<void> {
  try {
    const stride = eng.opts.tier === "light" ? 16 : 1;
    const [pts, cells] = await Promise.all([
      fetchBinary(eng, `/api/galaxy/points?stride=${stride}`),
      fetchBinary(eng, `/api/galaxy/cells`),
    ]);
    if (eng.disposed) return;
    const o = readOverview(pts);
    const list = readCells(cells);
    const order = await arrange(o, list.bounds);
    if (eng.disposed) return;
    eng.cells = list;
    eng.order = order;
    eng.mask = makeCellMask(list.bounds);
    addOverview(eng, o);
    refreshFilter(eng);
    eng.pointsFrom = performance.now();
    eng.stats.phase = "ready";
    updateLod(eng);
  } catch (e) {
    if (eng.disposed) return; // closed while loading: cancelled, not failed
    eng.stats.phase = "failed";
    eng.stats.error = String(e instanceof Error ? e.message : e);
  }
  eng.publish();
  eng.invalidate();
}

async function fetchBinary(eng: GalaxyEngine, path: string): Promise<ArrayBuffer> {
  const r = await fetch(eng.api + path, { signal: eng.requests.signal });
  if (!r.ok) throw new Error(`${path}: HTTP ${r.status}`);
  return r.arrayBuffer();
}

function pointMaterial(
  eng: GalaxyEngine,
  vertexShader: string,
  extra: Record<string, THREE.IUniform>,
): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3,
    vertexShader,
    fragmentShader: pointFragment,
    uniforms: { ...eng.pointUniforms, ...extra },
    blending: THREE.AdditiveBlending,
    depthTest: false,
    depthWrite: false,
    transparent: true,
  });
}

function addOverview(eng: GalaxyEngine, o: OverviewPoints): void {
  eng.stats.stride = o.stride;
  const geo = new THREE.BufferGeometry();
  setPointAttributes(geo, o);
  eng.overviewMatch = new Uint8Array(o.count);
  const ordinal = overviewOrdinal(eng);
  fillMatch(eng, eng.overviewMatch, ordinal);
  // A plain BufferAttribute keeps this very array (as setPointAttributes does), so setFilter's
  // writes reach the GPU: with the copy, the first filter's marks stayed on screen for good (owner, 2026-10-04).
  geo.setAttribute("aMatch", new THREE.BufferAttribute(eng.overviewMatch, 1));
  setStars(eng, geo, o.count, ordinal);
  const b = eng.cells!.bounds;
  eng.overviewMaterial = pointMaterial(eng, overviewVertex, {
    uMin: { value: new THREE.Vector3(...o.min) },
    uStep: { value: new THREE.Vector3(...o.step) },
    uMask: { value: eng.mask },
    uMaskOn: { value: 1 },
    uSample: { value: 1 },
    uApart: { value: 0 },
    uGridOrigin: { value: new THREE.Vector3(TILE_ORIGIN.x, TILE_ORIGIN.y, TILE_ORIGIN.z) },
    uCellSize: { value: TILE_SIZE_LY },
    uCellMin: { value: new THREE.Vector3(b.min.cx, b.min.cy, b.min.cz) },
    uCellDims: { value: new THREE.Vector3(b.dims.x, b.dims.y, b.dims.z) },
  });
  // None of them by three: the runs chosen for this frame follow while all they take is still bound.
  geo.setDrawRange(0, 0);
  geo.setIndex(new THREE.BufferAttribute(eng.order!.evenly, 1));
  eng.overview = new THREE.Points(geo, eng.overviewMaterial);
  eng.overview.frustumCulled = false; // quantised positions: three's bounding sphere would be wrong
  eng.overview.onAfterRender = () => drawRuns(eng);
  eng.points.add(eng.overview);
  eng.stats.overviewPoints = o.count;
  eng.overviewValues = o.values;
}

/** Which cells should be loaded now: the ones nearest the target, while the camera is close. */
export function updateLod(eng: GalaxyEngine): void {
  const now = performance.now();
  eng.lastLod = now;
  const dist = eng.camera.position.distanceTo(eng.controls.target);
  eng.stats.distanceLy = Math.round(dist);
  eng.stats.tiltDeg = Math.round((eng.controls.getPolarAngle() * 180) / Math.PI);
  if (!eng.cells || dist > eng.fineDistance) {
    eng.wanted = [];
  } else {
    const t = eng.controls.target;
    const gx = t.x;
    const gy = t.y;
    const gz = -t.z;
    const radius = Math.min(12_000, Math.max(1_600, dist * 1.4));
    // Only what the camera's cone holds; on Ultra all round, ready for the next turn of the camera.
    look(eng);
    const everywhere = eng.level.reach === Infinity;
    const near: { key: string; cell: CellCoord; d: number; systems: number }[] = [];
    for (const c of eng.cells.cells) {
      const m = cellMin(c);
      const dx = m.x + TILE_SIZE_LY / 2 - gx;
      const dy = m.y + TILE_SIZE_LY / 2 - gy;
      const dz = m.z + TILE_SIZE_LY / 2 - gz;
      const d = Math.sqrt(dx * dx + dy * dy * 4 + dz * dz);
      if (d >= radius + TILE_SIZE_LY) continue;
      if (everywhere || seen(eng, dx + gx, dy + gy, -(dz + gz))) near.push({ key: cellKey(c), cell: c, d, systems: c.systems });
    }
    near.sort((a, b) => a.d - b.d);
    const pick: typeof near = [];
    let budget = Math.min(eng.pointBudget, eng.level.closeUp);
    const most = Math.min(eng.maxWanted, eng.level.cells);
    for (const n of near) {
      if (pick.length >= most || n.systems > budget) break;
      budget -= n.systems;
      pick.push(n);
    }
    eng.wanted = pick.map((p) => p.key);
    for (const p of pick) {
      const have = eng.tiles.get(p.key);
      if (have) have.lastUsed = now;
      else if (!eng.inflight.has(p.key) && eng.inflight.size < 6 && (eng.tileRetryAt.get(p.key) ?? 0) <= now) void fetchTile(eng, p.cell);
    }
  }
  applyTiles(eng);
  eng.stats.tilesWanted = eng.wanted.length;
  const level = levelForDistance(dist);
  if (level === 1280 && !eng.sectorNamesAsked) void loadSectorNames(eng);
  eng.publish();
}

async function loadSectorNames(eng: GalaxyEngine): Promise<void> {
  eng.sectorNamesAsked = true;
  try {
    const r = await fetch(`${eng.api}/api/galaxy/sector-names`, { signal: eng.requests.signal });
    const names = r.ok ? ((await r.json()) as string[]) : null;
    if (eng.disposed) return;
    if (names) eng.sectorNames = names;
    eng.groupsKey = "";
    eng.settleAt = performance.now();
    eng.invalidate();
  } catch {
    /* groups without names are still groups */
  }
}

async function fetchTile(eng: GalaxyEngine, cell: CellCoord): Promise<void> {
  const key = cellKey(cell);
  eng.inflight.add(key);
  let added = false;
  try {
    const r = await fetch(`${eng.api}/api/galaxy/tile?c=${key}`, { signal: eng.requests.signal });
    if (!r.ok || eng.disposed) return;
    const body = await r.arrayBuffer();
    if (eng.disposed) return;
    addTile(eng, readTile(body));
    added = true;
  } catch {
    /* a failed tile leaves the overview showing there */
  } finally {
    eng.inflight.delete(key);
    if (!eng.disposed) {
      if (added) eng.tileRetryAt.delete(key);
      else {
        eng.tileRetryAt.set(key, performance.now() + TILE_RETRY_MS);
        setTimeout(() => {
          if (eng.disposed) return;
          eng.lodDirty = true;
          eng.invalidate();
        }, TILE_RETRY_MS);
      }
      updateLod(eng);
      eng.invalidate();
    }
  }
}

function addTile(eng: GalaxyEngine, t: Tile): void {
  const key = cellKey(t.cell);
  if (eng.tiles.has(key)) return;
  const geo = new THREE.BufferGeometry();
  setPointAttributes(geo, t);
  const match = new Uint8Array(t.count);
  fillMatch(eng, match, (i) => t.ordinals[i]!);
  geo.setAttribute("aMatch", new THREE.BufferAttribute(match, 1)); // the same array, not a copy (see addOverview)
  setStars(eng, geo, t.count, (i) => t.ordinals[i]!);
  const m = cellMin(t.cell);
  const cellMinLy = { value: new THREE.Vector3(m.x, m.y, m.z) };
  const mat = pointMaterial(eng, tileVertex, { uCellMinLy: cellMinLy, uTileStep: { value: TILE_STEP_LY } });
  const points = new THREE.Points(geo, mat);
  points.frustumCulled = false;
  points.visible = false;
  eng.points.add(points);

  // Slots name a tile in the 12 bits the picking id has for it; 0 is "nothing".
  let slot = eng.nextSlot;
  while (eng.slots.has(slot)) slot = (slot % 4095) + 1;
  eng.nextSlot = (slot % 4095) + 1;
  const pickMat = new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3,
    vertexShader: pickVertex,
    fragmentShader: pickFragment,
    uniforms: {
      ...eng.pickUniforms,
      uCellMinLy: cellMinLy,
      uTileStep: { value: TILE_STEP_LY },
      uSlot: { value: slot },
    },
    blending: THREE.NoBlending,
  });
  const pick = new THREE.Points(geo, pickMat);
  pick.frustumCulled = false;
  pick.visible = false;
  eng.pickScene.add(pick);

  const e: TileEntry = {
    key,
    cell: t.cell,
    slot,
    points,
    pick,
    count: t.count,
    lastUsed: performance.now(),
    positions: t.positions,
    species: t.species,
    values: t.values,
    ordinals: t.ordinals,
    match,
    groups320: clustersFromTile(t.cell, t.positions, t.values, 320),
    groups80: clustersFromTile(t.cell, t.positions, t.values, 80),
    box: new THREE.Box3(
      new THREE.Vector3(m.x, m.y, -(m.z + 65_536 * TILE_STEP_LY)),
      new THREE.Vector3(m.x + 65_536 * TILE_STEP_LY, m.y + 65_536 * TILE_STEP_LY, -m.z),
    ),
    middle: [m.x + TILE_SIZE_LY / 2, m.y + TILE_SIZE_LY / 2, -(m.z + TILE_SIZE_LY / 2)],
  };
  eng.tiles.set(key, e);
  eng.slots.set(slot, e);
  eng.groupsKey = "";
  eng.settleAt = performance.now();
  evict(eng);
}

/** Show the wanted tiles, hide the rest, and mark the shown ones in the overview's mask. */
function applyTiles(eng: GalaxyEngine): void {
  const want = new Set(eng.wanted);
  const mask = eng.mask;
  const b = eng.cells?.bounds;
  if (mask && b) (mask.image.data as Uint8Array).fill(0);
  let loaded = 0;
  let pts = 0;
  for (const e of eng.tiles.values()) {
    const on = want.has(e.key);
    if (e.points.visible !== on) eng.groupsKey = "";
    e.points.visible = on;
    e.pick.visible = on;
    if (!on) continue;
    loaded++;
    pts += e.count;
    if (mask && b) {
      const t = maskTexel(b, e.cell);
      if (t) (mask.image.data as Uint8Array)[t.v * b.dims.x + t.u] = CLOSE_UP;
    }
  }
  eng.stats.tilesLoaded = loaded;
  eng.stats.tilePoints = pts;
}

function evict(eng: GalaxyEngine): void {
  const keep = Math.min(eng.maxTiles, eng.level.kept);
  if (eng.tiles.size <= keep) return;
  const want = new Set(eng.wanted);
  const old = [...eng.tiles.values()]
    .filter((e) => !want.has(e.key))
    .sort((a, b) => a.lastUsed - b.lastUsed);
  for (const e of old.slice(0, eng.tiles.size - keep)) {
    eng.points.remove(e.points);
    eng.pickScene.remove(e.pick);
    e.points.geometry.dispose();
    (e.points.material as THREE.Material).dispose();
    (e.pick.material as THREE.Material).dispose();
    eng.tiles.delete(e.key);
    eng.slots.delete(e.slot);
  }
}
