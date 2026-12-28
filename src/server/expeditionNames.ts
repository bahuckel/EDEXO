/**
 * Where an Expedition search looks (round the ship, along a route, in one sector, the whole galaxy) and the boxels a
 * name can mean there (shared/boxelNameFilter.ts). A name's boxels are counted out sector by sector, so "GG-G" over the
 * whole galaxy costs its 23,324 c boxels and not the 382 million the galaxy has.
 */
import { boxelCubeLy, boxelNameAt, boxelsPerAxis, MASS_CODE_LETTERS, type MassCode } from "../shared/boxelAdvice.js";
import { placesNamed, type BoxelNameFilter } from "../shared/boxelNameFilter.js";
import { SECTOR_ORIGIN, SECTOR_SIZE_LY } from "../shared/sectorName.js";
import type { GridBox } from "./boxelMetal.js";
import type { ExpeditionBoxel, SectorNames } from "./expedition.js";
import { alongSegment, detourLy } from "./expeditionTargets.js";

type Xyz = { x: number; y: number; z: number };
type Cell = readonly [number, number, number];

export type SearchArea =
  | { kind: "sphere"; from: Xyz; radiusLy: number }
  | { kind: "route"; from: Xyz; to: Xyz; widthLy: number }
  | { kind: "sector"; from: Xyz; cell: Cell; name: string }
  | { kind: "galaxy"; from: Xyz };

/** What a route's boxel carries besides (expeditionTargets.ts `boxelsAlong`). */
export type PlacedBoxel = ExpeditionBoxel & { offLy?: number; t?: number; detourLy?: number };

/** The sector of that name on the 1,280 ly grid; null for one the grid has no cell of (a hand-named region, a typo). */
export function sectorCellOf(names: SectorNames, sector: string): { cell: Cell; name: string } | null {
  const want = sector.toLowerCase();
  for (const [key, s] of names.byCell) if (s.name.toLowerCase() === want) return { cell: key.split(",").map(Number) as unknown as Cell, name: s.name };
  return null;
}

const gridOf = (v: number, origin: number, size: number): number => Math.floor((v - origin) / size);
const halfDiagonal = (size: number): number => (size * Math.sqrt(3)) / 2;

/** The part of a mass code's grid the area can reach; null for all of it. */
export function gridBoxOf(area: SearchArea, code: MassCode): GridBox | null {
  const size = boxelCubeLy(code);
  if (area.kind === "galaxy") return null;
  if (area.kind === "sector") {
    const per = boxelsPerAxis(code);
    const min = area.cell.map((c) => c * per) as [number, number, number];
    return { min, max: min.map((v) => v + per - 1) as [number, number, number] };
  }
  const ends = area.kind === "route" ? [area.from, area.to] : [area.from];
  const reach = area.kind === "route" ? area.widthLy + halfDiagonal(size) : area.radiusLy;
  const span = (axis: "x" | "y" | "z", side: 1 | -1): number => {
    const v = ends.map((e) => e[axis]);
    return gridOf((side < 0 ? Math.min(...v) : Math.max(...v)) + side * reach, SECTOR_ORIGIN[axis], size);
  };
  return { min: [span("x", -1), span("y", -1), span("z", -1)], max: [span("x", 1), span("y", 1), span("z", 1)] };
}

/** A boxel's place as the search sees it, or null when it lies outside the area. */
export type Place = Pick<PlacedBoxel, "center" | "distanceLy" | "here" | "offLy" | "t" | "detourLy">;

/** Says where a boxel of one mass code lies against the area: made once per code, asked for each boxel. */
export function placerFor(area: SearchArea, code: MassCode): (gx: number, gy: number, gz: number) => Place | null {
  const size = boxelCubeLy(code);
  const o = SECTOR_ORIGIN;
  const { from } = area;
  const hx = gridOf(from.x, o.x, size);
  const hy = gridOf(from.y, o.y, size);
  const hz = gridOf(from.z, o.z, size);
  return (gx, gy, gz) => {
    const center = { x: o.x + (gx + 0.5) * size, y: o.y + (gy + 0.5) * size, z: o.z + (gz + 0.5) * size };
    const distanceLy = Math.hypot(center.x - from.x, center.y - from.y, center.z - from.z);
    if (area.kind === "route") {
      const { offLy, t } = alongSegment(center, from, area.to);
      return offLy > area.widthLy + halfDiagonal(size) ? null : { center, distanceLy, offLy, t, detourLy: detourLy(center, from, area.to) };
    }
    const here = gx === hx && gy === hy && gz === hz;
    // The boxel the ship is in counts whatever the radius, as in the scored field.
    if (area.kind === "sphere" && distanceLy > area.radiusLy && !here) return null;
    if (area.kind === "sector" && ![gx, gy, gz].every((g, i) => Math.floor(g / boxelsPerAxis(code)) === area.cell[i])) return null;
    return { center, distanceLy, ...(here ? { here: true } : {}) };
  };
}

/** A boxel by its place on the grid, with its name. */
export function boxelAt(code: MassCode, gx: number, gy: number, gz: number, place: Place, names: SectorNames | null): PlacedBoxel {
  const per = boxelsPerAxis(code);
  const cell: [number, number, number] = [Math.floor(gx / per), Math.floor(gy / per), Math.floor(gz / per)];
  const position = gx - cell[0] * per + 128 * (gy - cell[1] * per) + 16384 * (gz - cell[2] * per);
  const sector = names?.byCell.get(cell.join(",")) ?? null;
  return {
    code,
    cell,
    position,
    name: sector ? `${sector.name} ${boxelNameAt(code, position)}` : null,
    mixed: sector?.mixed ?? false,
    cubeLy: boxelCubeLy(code),
    ...place,
  };
}

/** The mass codes a name can stand for, of these ("GG-G" is never a d boxel). */
export const codesNamed = (f: BoxelNameFilter, among: readonly MassCode[] = MASS_CODE_LETTERS): MassCode[] =>
  among.filter((c) => (f.pair == null ? !f.code || f.code === c : placesNamed(f, c).length > 0));

/** At most this many boxels of one mass code are listed by name; a code with more is left out and named in `skipped`. */
export const MAX_NAMED = 120_000;

/** Every boxel of the codes in the area the name can mean, nearest first. Unnamed sectors have none. */
export function boxelsNamed(
  f: BoxelNameFilter,
  area: SearchArea,
  codes: readonly MassCode[],
  names: SectorNames,
): { boxels: PlacedBoxel[]; skipped: MassCode[] } {
  const reach = area.kind === "sphere" ? area.radiusLy : area.kind === "route" ? area.widthLy : Infinity;
  const cells: Cell[] = [];
  if (area.kind === "sector") cells.push(area.cell);
  else
    for (const key of names.byCell.keys()) {
      const cell = key.split(",").map(Number) as unknown as Cell;
      if (area.kind !== "galaxy") {
        const o = SECTOR_ORIGIN;
        const mid = {
          x: o.x + (cell[0] + 0.5) * SECTOR_SIZE_LY,
          y: o.y + (cell[1] + 0.5) * SECTOR_SIZE_LY,
          z: o.z + (cell[2] + 0.5) * SECTOR_SIZE_LY,
        };
        const off =
          area.kind === "route"
            ? alongSegment(mid, area.from, area.to).offLy
            : Math.hypot(mid.x - area.from.x, mid.y - area.from.y, mid.z - area.from.z);
        // A route's boxels may reach in by their own half-diagonal, a sector's at most: the sector's twice covers both.
        if (off > reach + 2 * halfDiagonal(SECTOR_SIZE_LY)) continue;
      }
      cells.push(cell);
    }
  const boxels: PlacedBoxel[] = [];
  const skipped: MassCode[] = [];
  for (const code of codesNamed(f, codes)) {
    const per = boxelsPerAxis(code);
    // Without letters every place of the sector: 2 million for an a boxel, so the count comes before the list.
    if (f.pair == null && f.number == null && per ** 3 * cells.length > MAX_NAMED) {
      skipped.push(code);
      continue;
    }
    const places = placesNamed(f, code);
    if (places.length * cells.length > MAX_NAMED) {
      skipped.push(code);
      continue;
    }
    const placeOf = placerFor(area, code);
    for (const cell of cells)
      for (const p of places) {
        const gx = cell[0] * per + (p % 128);
        const gy = cell[1] * per + (Math.floor(p / 128) % 128);
        const gz = cell[2] * per + Math.floor(p / 16384);
        const place = placeOf(gx, gy, gz);
        if (place) boxels.push(boxelAt(code, gx, gy, gz, place, names));
      }
  }
  boxels.sort((a, b) => a.distanceLy - b.distanceLy);
  return { boxels, skipped };
}
