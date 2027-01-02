/**
 * The galaxy engine's types: what it reports (stats, labels, hover, selection), what it is given (marker
 * items, options), and what it keeps per tile, marker layer and drawn group. Moved out of GalaxyEngine.ts
 * (audit 2026-10-22), which re-exports the public ones, so a panel can name them without the engine.
 */
import type * as THREE from "three";
import type { CellCoord } from "../../shared/galaxyGrid";
import type { Cluster, ClusterLevel } from "./clusters";
import type { GraphicsTier } from "./capabilities";

export interface EngineStats {
  phase: "loading" | "ready" | "failed";
  error?: string;
  overviewPoints: number;
  stride: number;
  tilesLoaded: number;
  tilesWanted: number;
  tilePoints: number;
  frames: number;
  lastFrameMs: number;
  distanceLy: number;
  tiltDeg: number;
  level: ClusterLevel;
  groups: number;
  /** Systems of the overview drawn in the last frame. */
  drawn: number;
  /** And in how many calls to the graphics card. */
  calls: number;
  /** The main stars "Colour by: Star" draws: not asked for, on their way, here, or not in this index. */
  stars: "off" | "loading" | "ready" | "missing";
}

export type LabelKind = "region" | "sector" | "count" | "system" | "plan" | "badge" | "bookmark" | "chosen" | "edge" | "mark";
export interface EngineLabel {
  id: string;
  kind: LabelKind;
  text: string;
  x: number;
  y: number;
  priority: number;
  /** An "edge" label's arrow: which way, clockwise degrees from up. */
  turn?: number;
  /** Room kept free of less important names, px: something drawn on the map stands there, and no text is written. */
  box?: { w: number; h: number };
}

export type HoverInfo =
  | {
      kind: "system";
      ordinal: number;
      name: string | null;
      species: number;
      value: number;
      x: number;
      y: number;
    }
  | {
      kind: "group";
      level: ClusterLevel;
      count: number;
      top: number;
      name: string | null;
      x: number;
      y: number;
    }
  | { kind: "marker"; layer: string; id: string; x: number; y: number };

/** What was clicked: a galaxy-index system (by ordinal) or a marker of one of the layers. */
export type Selection =
  | { kind: "index"; ordinal: number; x: number; y: number; z: number }
  | { kind: "sector"; key: string; x: number; y: number; z: number }
  | { kind: "marker"; layer: string; id: string; x: number; y: number; z: number };

/** One dot of a marker layer; game coordinates, ly; size in CSS px. */
export interface MarkerItem {
  id: string;
  x: number;
  y: number;
  z: number;
  color: [number, number, number];
  size: number;
  /** Written beside it close in (the bookmarks' names). */
  label?: string;
}

/** A layer's markers: dots, or pins standing on their systems (`size` is a pin's height). */
export type MarkerLook = "dot" | "pin";

export interface MarkerLayer {
  items: MarkerItem[];
  look: MarkerLook;
  points: THREE.Points;
  /** Screen positions, refreshed when the mouse asks. */
  sx: Float32Array;
  sy: Float32Array;
  /** Higher answers the mouse first where layers overlap. */
  priority: number;
}

export interface EngineOptions {
  tier: Exclude<GraphicsTier, "none">;
  /** Where the API lives; "" for the same origin. */
  apiBase?: string;
  onStats?: (s: EngineStats) => void;
  onLabels?: (labels: EngineLabel[]) => void;
  onHover?: (h: HoverInfo | null) => void;
  onSelect?: (s: Selection | null) => void;
  room?: () => MapRoom;
  /** Clicked empty space while plane-click mode is on (the Codex mode picks a region with it). */
  onPlaneClick?: (g: { x: number; z: number }) => void;
  /** The server reads another index than the map was drawn from (downloaded meanwhile): its ordinals name other systems. */
  onIndexReplaced?: () => void;
}

interface ScreenBox {
  left: number;
  top: number;
  right: number;
  bottom: number;
}
/** The part of the map no menu or panel covers, CSS px: where the arrow to a chosen system out of view may stand. */
export interface MapRoom extends ScreenBox {
  /** What does lie over the map: a system under one of these is out of view as well. */
  covers?: ScreenBox[];
}

export interface TileEntry {
  key: string;
  cell: CellCoord;
  slot: number;
  points: THREE.Points;
  pick: THREE.Points;
  count: number;
  lastUsed: number;
  positions: Int16Array;
  species: Uint8Array;
  values: Uint16Array;
  ordinals: Uint32Array;
  /** 1 where the system passes the Filter drawer's filter. */
  match: Uint8Array;
  groups320: Cluster[];
  groups80: Cluster[];
  /** The tile's room in three's space (z flipped), for the picking pass to skip tiles off the cursor; and its middle. */
  box: THREE.Box3;
  middle: [number, number, number];
}

export interface ShownGroup extends Cluster {
  name: string | null;
  sx: number;
  sy: number;
  radius: number;
}
