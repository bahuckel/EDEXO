/*
  Types the galaxy map's hooks and parts share (1.4.4 refactor of GalaxyMap3D.tsx: its effects and drawers moved into
  this folder; the state itself stays in the component).
*/
import type { Dispatch, RefObject, SetStateAction } from "react";
import type { GalaxyLayerDTO, GalaxyLayerKind } from "@shared/galaxyLayers.js";
import type { GalaxyEngine } from "../galaxy3d/GalaxyEngine";

/** A `useState` setter. */
export type Setter<T> = Dispatch<SetStateAction<T>>;
/** The component's handle on the engine (null before it is made and after it is let go). */
export type EngineRef = RefObject<GalaxyEngine | null>;
/** The extra layers' points, each once it has been fetched. */
export type ExtraData = Partial<Record<GalaxyLayerKind, GalaxyLayerDTO>>;
/** GalaxyMap3D's `track`: names a promise in the Loading pill until it settles. */
export type Track = <T>(label: string, p: Promise<T>) => Promise<T>;
