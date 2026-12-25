/**
 * The scan route scene's parts (split out of scanRouteScene.ts): the colours and sizes of
 * bodies (their pictures: scanRouteIcons.ts), the ship's mark and its leg to the target, and the scene's shape.
 */
import * as THREE from "three";
import { CSS2DObject } from "three/examples/jsm/renderers/CSS2DRenderer.js";
import { type ScanRouteBodyDTO, type ScanRouteDTO } from "@shared/dto/routeSystem.js";
import { METRES_PER_LS } from "@shared/orbitPositions";
import { starRadius, starSizeOf, type StarClassKey } from "../systemMapModel";

export type ScanScale = "true" | "compact";
/** Which bodies are named (owner, 2026-11-05): every one (as the zoom allows), the route's stops, or the next stop. */
export type ScanNames = "all" | "route" | "next";

/** Star colours by the first letter of the type; neutron stars and white dwarfs by theirs. */
export function starColour(cls: string | null): number {
  const c = (cls ?? "").toUpperCase();
  if (c.startsWith("N")) return 0x9fd8ff;
  if (c.startsWith("D")) return 0xe8f1ff;
  if (c.startsWith("H")) return 0x222222;
  const by: Record<string, number> = { O: 0x9bb0ff, B: 0xaabfff, A: 0xcad7ff, F: 0xf8f7ff, G: 0xfff4ea, K: 0xffd2a1, M: 0xffb06b, L: 0xff8a5c, T: 0xd06a4a, Y: 0x9a4a3a, W: 0xb9c8ff };
  return by[c[0] ?? ""] ?? 0xffe0a0;
}

export function planetColour(cls: string | null): number {
  const c = (cls ?? "").toLowerCase();
  if (c.includes("earth")) return 0x3fa9f5;
  if (c.includes("water world")) return 0x2f6fe0;
  if (c.includes("ammonia")) return 0xc9a14a;
  if (c.includes("gas giant")) return 0xd99a5b;
  if (c.includes("icy")) return 0xdfe9f2;
  if (c.includes("rocky ice")) return 0xb8c4cf;
  if (c.includes("metal rich")) return 0x9a8f86;
  if (c.includes("high metal")) return 0xb08a68;
  return 0xa8927a;
}

/** A star's class, its size in suns and its radius on the System map (map units). */
export function starOf(b: ScanRouteBodyDTO): { key: StarClassKey; giant: boolean; suns: number | undefined; r: number } {
  const s = starSizeOf(b.cls ?? undefined, b.radiusKm != null ? b.radiusKm * 1000 : null);
  return { ...s, r: starRadius(s.key, s.giant, s.suns) };
}

/** A sun-like star's size. */
const SUN_SIZE = 1.4;
/**
 * Drawn size in the compact view (its units), and in pixels in the true one; a moon smaller than a planet. Stars are
 * to each other as on the System map: a supergiant three times a sun-like one, a white dwarf little over half of it.
 */
export function bodySize(b: ScanRouteBodyDTO): number {
  if (b.kind === "star") return (SUN_SIZE * starOf(b).r) / 25;
  const c = (b.cls ?? "").toLowerCase();
  if (c.includes("gas giant")) return b.moon ? 0.6 : 0.9;
  return b.moon ? 0.35 : 0.55;
}
/**
 * Pixels on screen for a body of size 1: at least {@link PX_MIN} (a planet 7.7 px across its radius), growing with the
 * room round it on screen (a quarter of the way to its nearest neighbour) up to {@link PX_MAX}, so a planet and its moons
 * zoomed in show their pictures and a crowded view keeps them apart (owner 2026-12-19, of a fixed 10: "way too small,
 * make them scale just a bit better"). The compact view's own size wins where it is bigger.
 */
export const PX_MIN = 14;
export const PX_MAX = 32;
export function pxPerSize(roomPx: number): number {
  return Math.max(PX_MIN, Math.min(PX_MAX, roomPx * 0.25));
}
/**
 * A body's radius on screen, pixels. A giant star is that much larger only where there is room: crowded, it keeps half
 * of its extra size (by the square root), and it stays clear of the middle between it and its neighbour.
 */
export function bodyPx(size: number, roomPx: number): number {
  const px = size * pxPerSize(roomPx);
  if (size <= SUN_SIZE * 1.25) return px;
  return Math.max(PX_MIN * Math.sqrt(SUN_SIZE * size), Math.min(px, roomPx * 0.45));
}
/** A star's true radius, light-seconds: what the true view never draws it smaller than (a supergiant is hundreds). */
export function starRadiusLs(b: ScanRouteBodyDTO): number {
  return b.kind === "star" && b.radiusKm ? (b.radiusKm * 1000) / METRES_PER_LS : 0;
}
/** A name shows in the true view once its orbit is this many pixels across (route stops always). */
export const LABEL_MIN_PX = 28;
/** The grid's squares: 1 ls to 10 M ls. */
export const GRID_MIN = 1;
// Up to 10 M ls a square: Alpha Centauri's Proxima is 4.8 M ls out, and at 100,000 the grid was a patch (owner 2026-12-05).
export const GRID_MAX = 10_000_000;

export const TARGET_COLOUR = { dss: "#40d9cc", bio: "#5ce675", both: "#ffd166", codex: "#c792ff" } as const;

/** The ship in the shown system (plan 1.3.5 R-1): the body it is at, the body targeted, the netlog's or the HUD's fix. */
export interface ShipMark {
  atId: number | null;
  atFrom?: "journal" | "netlog" | null;
  targetId: number | null;
  /** The route's next stop: a target that is not it gets a dotted line of its own (owner 2026-11-05). */
  nextInLine?: number | null;
  fix: { refId: number; distLs: number } | null;
}

export type P3 = { x: number; y: number; z: number };
/** A place both views can draw: in light-seconds (the true view; 3D) and in the compact view's units. */
export interface ShipSpot {
  pos: P3;
  view: P3;
}
/**
 * The way the ship is flying, from the HUD's distance (or the netlog measuring from the target): from `from` to the
 * target, `t` (0-1) of the way along. `atId` is the body the ship was put at when it began.
 */
export interface ShipLeg {
  addr: string;
  targetId: number;
  atId: number | null;
  from: ShipSpot;
  /** The body the leg began at; null when it began on the way (another target picked in flight). */
  fromId: number | null;
  t: number;
}

export const mix = (a: P3, b: P3, t: number): P3 => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, z: a.z + (b.z - a.z) * t });
/** Where a leg has got to. */
export const legSpot = (leg: ShipLeg, to: ShipSpot): ShipSpot => ({ pos: mix(leg.from.pos, to.pos, leg.t), view: mix(leg.from.view, to.view, leg.t) });

/**
 * The ship's leg after a new word on it (owner, 2026-11-05: overshooting, the target off the screen, the ship jumped to
 * another body "instead of using the last known real location"):
 * - the distance to the target moves it on along the leg, never back (passing the target holds it there);
 * - no distance (the target off the screen, a frame not read) keeps it where it was;
 * - the netlog passing near another body does not move it (it measures from barycentres too); reaching the target, or
 *   a journal event putting the ship at a body, ends the leg (the ship is at that body);
 * - another target starts a new leg from where the ship is, not from a body.
 * `spot` gives a body's place; `base` is the body the ship is at without a leg.
 */
export function nextLeg(
  prev: ShipLeg | null,
  ship: { addr: string; atId: number | null; atFrom?: "journal" | "netlog" | null; targetId: number | null; distLs: number | null },
  spot: (id: number) => ShipSpot | null,
  base: number | null,
): ShipLeg | null {
  let leg = prev && prev.addr === ship.addr ? prev : null;
  if (leg && (ship.atId === leg.targetId || (ship.atFrom === "journal" && ship.atId !== leg.atId))) leg = null;
  const to = ship.targetId != null ? spot(ship.targetId) : null;
  if (!to || ship.targetId === base) return leg;
  if (!leg || leg.targetId !== ship.targetId) {
    const prevTo = leg ? spot(leg.targetId) : null;
    const from = leg && prevTo ? legSpot(leg, prevTo) : base != null ? spot(base) : null;
    if (!from) return null;
    const fromId = leg && prevTo ? (leg.t === 0 ? leg.fromId : null) : base;
    leg = { addr: ship.addr, targetId: ship.targetId!, atId: ship.atId, from, fromId, t: 0 };
  }
  if (ship.distLs != null) {
    const len = Math.hypot(to.pos.x - leg.from.pos.x, to.pos.y - leg.from.pos.y, to.pos.z - leg.from.pos.z);
    const t = len > 0 ? Math.max(0, Math.min(1, 1 - ship.distLs / len)) : 1;
    if (t > leg.t) leg = { ...leg, t };
  }
  return leg;
}

export interface ScanRouteScene {
  show(d: ScanRouteDTO, scale: ScanScale): void;
  /** The ship's mark, and a line to the body targeted; null: none (another system shown). */
  setShip(m: ShipMark | null): void;
  /** Nothing shown (a system loading). */
  clear(): void;
  /** Frame every body. */
  fit(): void;
  /** Centre on a body, close enough to see what orbits it. */
  focus(id: number): void;
  /**
   * Keep a body and the ship framed together (null: stop), easing the view over as the ship closes in; the commander
   * panning or zooming the view pauses it until another body is followed.
   */
  follow(id: number | null): void;
  /** Which names show, and the next stop's id (for "next"). */
  setNames(names: ScanNames, nextId: number | null): void;
  dispose(): void;
}

export type Drawn = {
  id: number;
  /** The body: its System map picture facing the camera (scanRouteIcons.ts), or a plain sphere where none was drawn. */
  mesh: THREE.Object3D;
  /** The picture's size for a body of size 1 (twice its extent in disc radii); 1 for a sphere. */
  k: number;
  halo: THREE.Mesh | null;
  size: number;
  /** Its least radius in scene units: its size in the compact view, a star's true one in the other (else 0). */
  world: number;
  /** Its radius as last drawn, scene units. */
  r: number;
  /** How far its nearest neighbour is (scene units): the room it may grow into on screen. */
  room: number;
  label: CSS2DObject | null;
  /** The name's gap under the body last set (pixels). */
  labelPx: number;
  /** Route stops keep their names at any zoom. */
  stop: boolean;
  /** The orbit's size (scene units): the name shows once it is big enough on screen. */
  orbit: number;
};
