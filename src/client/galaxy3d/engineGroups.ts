/*
  The galaxy map's groups (G2): the rings of the current grid, chosen for the view, projected to the screen and found
  under the mouse (1.4.4 class refactor: moved out of GalaxyEngine.ts, which keeps the state).
*/
import * as THREE from "three";
import { chooseShown, levelForDistance, mergeColumns, type Cluster } from "./clusters";
import { ringRadius } from "./engineGl";
import { ringMaterial } from "./engineMarkers";
import { inReach } from "./engineReach";
import type { ShownGroup } from "./engineTypes";
import type { GalaxyEngine } from "./GalaxyEngine";

/** The groups for the current grid, rebuilt only when the grid or the loaded tiles change. */
export function updateGroups(eng: GalaxyEngine): void {
  const dist = eng.camera.position.distanceTo(eng.controls.target);
  // No group rings while a filter is on: a ring counts every system in it, matching or not.
  const level = eng.groupsOn && !eng.filterBits ? levelForDistance(dist) : 0;
  const shownTiles = [...eng.tiles.values()].filter((e) => e.points.visible);
  const minV = eng.pointUniforms.uMinValue.value;
  const key = `${level}|${minV}|${eng.sectorNames ? 1 : 0}|${shownTiles.map((e) => e.key).join(",")}`;
  if (eng.stats.level !== level) {
    eng.stats.level = level;
    eng.publish(); // the status line names the grid
  }
  if (key === eng.groupsKey) return;
  eng.groupsKey = key;

  let groups: (Cluster & { name: string | null })[] = [];
  if (level === 1280 && eng.cells) {
    groups = mergeColumns(
      eng.cells.cells.map((c, i) => ({
        key: `${c.cx}:${c.cz}`,
        x: c.x,
        y: c.y,
        z: c.z,
        count: c.systems,
        top: c.topValue,
        name: eng.sectorNames?.[i] || null,
      })),
      (g) => g.key,
    );
  } else if (level === 320 || level === 80) {
    const parts: (Cluster & { name: null })[] = [];
    for (const e of shownTiles)
      for (const g of level === 320 ? e.groups320 : e.groups80) parts.push({ ...g, name: null });
    groups = mergeColumns(parts, (g) => g.key);
  }
  // With a value floor, a group with nothing worth that much inside is no group worth showing.
  eng.allGroups = groups
    .filter((g) => g.top >= minV)
    .map((g) => ({ ...g, sx: 0, sy: 0, radius: ringRadius(g.count) }));
  chooseGroups(eng);
}

/** Pick the rings for this view (on settle and when the groups change) and rebuild their mesh. */
function chooseGroups(eng: GalaxyEngine): void {
  projectGroups(eng, eng.allGroups);
  const max = eng.stats.level === 1280 ? 44 : 56;
  const p = eng.camera.position;
  eng.shownGroups = chooseShown(
    eng.allGroups.filter((g) => inReach(eng, g.sx, g.sy, Math.hypot(g.x - p.x, g.y - p.y, g.z + p.z))),
    { width: eng.host.clientWidth, height: eng.host.clientHeight },
    eng.stats.level ? max : 0,
    eng.pointUniforms.uMode.value === 2,
    (g) => g.radius,
  );
  eng.stats.groups = eng.shownGroups.length;

  if (eng.groupMesh) {
    eng.overlay.remove(eng.groupMesh);
    eng.groupMesh.geometry.dispose();
    (eng.groupMesh.material as THREE.Material).dispose();
    eng.groupMesh = null;
  }
  const groups = eng.shownGroups;
  if (!groups.length) return;
  const n = groups.length;
  const pos = new Float32Array(n * 3);
  const count = new Float32Array(n);
  const top = new Float32Array(n);
  groups.forEach((g, i) => {
    pos[i * 3] = g.x;
    pos[i * 3 + 1] = g.y;
    pos[i * 3 + 2] = -g.z;
    count[i] = g.count;
    top[i] = g.top;
  });
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  geo.setAttribute("aCount", new THREE.BufferAttribute(count, 1));
  geo.setAttribute("aTop", new THREE.BufferAttribute(top, 1));
  geo.setAttribute("aHot", new THREE.BufferAttribute(new Float32Array(n), 1));
  eng.groupMesh = new THREE.Points(geo, ringMaterial(eng));
  eng.groupMesh.frustumCulled = false;
  eng.overlay.add(eng.groupMesh);
}

/** Screen positions of groups, for choosing, labels and the mouse. */
export function projectGroups(eng: GalaxyEngine, list: ShownGroup[] = eng.shownGroups): void {
  const w = eng.host.clientWidth;
  const h = eng.host.clientHeight;
  const v = new THREE.Vector3();
  for (const g of list) {
    v.set(g.x, g.y, -g.z).project(eng.camera);
    const on = v.z < 1 && v.z > -1;
    g.sx = on ? ((v.x + 1) / 2) * w : -1e6;
    g.sy = on ? ((1 - v.y) / 2) * h : -1e6;
  }
}

export function groupAt(eng: GalaxyEngine, x: number, y: number): ShownGroup | null {
  let best: ShownGroup | null = null;
  let bestD = Infinity;
  for (const g of eng.shownGroups) {
    const d = Math.hypot(g.sx - x, g.sy - y);
    if (d <= g.radius + 3 && d < bestD) {
      best = g;
      bestD = d;
    }
  }
  return best;
}
