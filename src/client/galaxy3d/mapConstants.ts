/**
 * The galaxy map's constants and small helpers: label sizes, the drawers, the commander's own systems'
 * colours and status line, the marker colours and the Targets steps. Moved out of GalaxyMap3D.tsx
 * (audit 2026-10-22).
 */
import type { G3dTabKey } from "./G3dMenu";
import type { GalaxyMineDTO } from "@shared/types";
import type { CodexMapSystemDTO } from "@shared/dto/codexMap.js";
import type { EngineLabel, LabelKind } from "./engineTypes";
import { formatValue } from "./clusters";
import { rememberedState } from "../usePersistedState";

export const LABEL_H = 18;
/** Label divs kept between frames; a screen shows well under this many names at once. */
export const LABEL_POOL_MAX = 150;
/** Per kind, a label's width beside its text and per letter, px; what is not listed is a plain one. */
const LABEL_WIDTHS: Partial<Record<LabelKind, [number, number]>> = { region: [14, 7.6], chosen: [18, 7.6], edge: [44, 7.2] };
export const labelWidth = (l: EngineLabel) => {
  const [pad, letter] = LABEL_WIDTHS[l.kind] ?? [10, 6.6];
  return pad + l.text.length * letter;
};
export const crShort = (n: number | null) => (n == null ? "—" : formatValue(n / 100_000));
export const dist = (a: { x: number; y: number; z: number }, b: { x: number; y: number; z: number }) =>
  Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);

/** View › Colour by: 0 evidence, 1 species count, 2 value, 3 the main star (the shaders' uMode). */
export type Colour = 0 | 1 | 2 | 3;
/**
 * By star, or what was picked in "galaxy.view.colour", which knew evidence (0), species count and value. That one was
 * written with its default as soon as the map opened, so its 0 says nothing about a choice.
 */
export const firstColour = (): Colour => rememberedState("galaxy.view.colour", (v): v is 1 | 2 => v === 1 || v === 2) ?? 3;
export type Drawer = "none" | G3dTabKey;
/** `&drawer=finder` opens the map on a drawer (Colonize's "Find colony sites" link); only the ones a link may name. */
export function drawerFromUrl(): Drawer {
  const d = new URLSearchParams(window.location.search).get("drawer");
  return d === "finder" || d === "stations" || d === "neutron" ? d : "none";
}
/** A name search's hit; `from` who answered it (owner 2026-12-10: "Lookups should show EDEXO-API"), absent = Spansh. */
export type SpanshFindHit = { systemAddress: number; starSystem: string; x?: number; y?: number; z?: number; from?: "EDEXO-API" };
export type MineRow = GalaxyMineDTO["systems"][number];

/** The commander's systems: waiting for them amber, done (DSS or plants on foot) green, visited grey. */
export const MINE_UNFINISHED = 16;
/** Visited by the game's own list (VisitedStarsCache.dat), not in the journals (plan 6.1). */
export const MINE_IMPORTED = 128;
export const mineColour = (f: number, waitingShown: boolean): [number, number, number] =>
  f & MINE_UNFINISHED && waitingShown ? [1, 0.62, 0.16] : f & (4 | 8) ? [0.36, 0.9, 0.46] : [0.62, 0.68, 0.8];
export const mineStatus = (r: MineRow) =>
  r.flags & MINE_UNFINISHED
    ? `Still waiting: at least ${crShort(r.unfinishedFloorCr)}`
    : r.flags & (4 | 8)
      ? `Done${r.speciesScanned ? ` · ${r.speciesScanned} species scanned` : " · mapped"}`
      : r.flags & MINE_IMPORTED
        ? "Visited (the game's own list; not in your journals)"
        : "Visited";

export const codexColour: Record<CodexMapSystemDTO["status"], [number, number, number]> = {
  todo: [1, 0.36, 0.3],
  partial: [1, 0.8, 0.26],
  done: [0.36, 0.9, 0.46],
};
export const SEARCH_COLOUR: [number, number, number] = [0.7, 0.5, 1];
/** NavRoute finder markers; green where EDSM does not know the system. */
export const NAVROUTE_COLOUR: [number, number, number] = [0.95, 0.6, 0.2];
export const PLAN_COLOUR: [number, number, number] = [0.84, 0.7, 1];
/** The plotted route's systems you have not been to yet. */
export const NAV_UNVISITED_COLOUR: [number, number, number] = [0.45, 0.85, 1];
/** How many stops the plan can be asked for (G5.3, up to 20 since 5.8); the target is among them. */
export const PLAN_SIZES = [3, 5, 8, 10, 15, 20];
/** Room round a framed plan: the drawer and the panel cover both sides of the map. */
export const PLAN_MARGIN = 1.7;

/** The waiting slider: 0 – 500 M CR in 1 M steps, the same range as the Classic map's. */
export const WAIT_MAX_M = 500;

/** Layers › Picture detail's stops: the picture under the clouds, pixels across (4096 = the picture as it is). */
export const PICTURE_DETAIL_PX = [256, 512, 1024, 2048, 4096] as const;

/**
 * G5's galaxy-wide floor, in million CR at 1×. Steps rather than a linear slider: nearly everything
 * recorded is under 50 M, and a linear 0–500 M slider spends nine tenths of its travel on a handful.
 */
export const WORTH_STEPS_M = [0, 1, 2, 5, 10, 15, 20, 30, 50, 75, 100, 150, 200, 300];
