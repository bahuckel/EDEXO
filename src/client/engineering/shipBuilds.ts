/**
 * Saved builds, on this device (owner 2026-12-20: "if I paste a build from edsy, I want to be able to save it and then
 * choose it from the drop down saved as shipType (Ship Name) - EDSY ... then save it as a target build"; target:
 * linked to one ship). A library of builds (pasted, or made in the build editor) and, per owned ship, the one that is
 * its target: that ship's page counts what is left against it (buildTemplate.ts). Nothing leaves the device.
 *
 * Before: 2026-12-19 one build kept per ship (`V1_KEY`), each becomes a library build and that ship's target; 1.4.8
 * kept one pasted text for every ship (`LEGACY_KEY`), which fills the paste box until a build is saved from it.
 */
import { useSyncExternalStore } from "react";
import type { EngModule, EngShip } from "@shared/engineeringState";
import { shipTypeName } from "@shared/shipNames";
import { inGameUnits } from "./buildUnits";
import { BOUGHT_ENGINEERED } from "./engData";
import { planKey, type PlanBuild } from "./planImport";

const KEY = "edexo.engineering.builds";
const V1_KEY = "edexo.engineering.shipBuilds";
export const LEGACY_KEY = "edexo.engineering.edsyPlan";

export interface SavedBuild {
  id: string;
  build: PlanBuild;
  /** Where it came from: the paste's tool ("EDSY", "Coriolis", "journal") or "edited" (the build editor). */
  source: string;
  /** The pasted text, shown in the paste box again ("" for an edited build). */
  text: string;
  /** Which build of the paste (a fleet export holds several). */
  pick: number;
  /** The shopping list key of its items: the ship page and the paste view add the same lines. */
  planKey: string;
  savedAt: string;
}

interface Store {
  builds: Record<string, SavedBuild>;
  /** Owned ship id -> the id of its target build. */
  targets: Record<string, string>;
}

const listeners = new Set<() => void>();
let cache: Store | null = null;

function valid(v: unknown): v is SavedBuild {
  const o = v as SavedBuild | null;
  return !!o && typeof o.id === "string" && typeof o.planKey === "string" && !!o.build && typeof o.build.ship === "string" && Array.isArray(o.build.modules);
}

const newId = (): string => `b${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

function load(): Store {
  if (cache) return cache;
  const out: Store = { builds: {}, targets: {} };
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? "null") as Store | null;
    if (raw && typeof raw === "object") {
      for (const [k, v] of Object.entries(raw.builds ?? {})) if (valid(v)) out.builds[k] = { ...v, build: inGameUnits(v.build) }; // saved from Coriolis before its units were read
      for (const [s, id] of Object.entries(raw.targets ?? {})) if (typeof id === "string" && out.builds[id]) out.targets[s] = id;
    }
    // The 2026-12-19 store: one build a ship, each that ship's target now.
    const v1 = JSON.parse(localStorage.getItem(V1_KEY) ?? "null") as Record<string, Omit<SavedBuild, "id" | "source">> | null;
    if (v1 && typeof v1 === "object") {
      for (const [shipId, v] of Object.entries(v1)) {
        if (!v || typeof v.text !== "string" || !v.build || !Array.isArray(v.build.modules)) continue;
        const id = newId() + shipId;
        out.builds[id] = { id, build: inGameUnits(v.build), source: v.build.from || "EDSY", text: v.text, pick: v.pick ?? 0, planKey: v.planKey ?? planKey(v.build), savedAt: v.savedAt ?? new Date().toISOString() };
        out.targets[shipId] = id;
      }
      localStorage.setItem(KEY, JSON.stringify(out));
      localStorage.removeItem(V1_KEY);
    }
  } catch {
    /* storage off or unreadable: start empty */
  }
  cache = out;
  return out;
}

function store(next: Store): void {
  cache = next;
  try {
    localStorage.setItem(KEY, JSON.stringify(next));
  } catch {
    /* storage off: kept until the app closes */
  }
  for (const f of listeners) f();
}

const subscribe = (f: () => void) => {
  listeners.add(f);
  return () => listeners.delete(f);
};

/** Every saved build, by ship type then name. */
export function savedBuilds(): SavedBuild[] {
  return Object.values(load().builds).sort((a, b) => shipTypeName(a.build.ship).localeCompare(shipTypeName(b.build.ship)) || buildName(a).localeCompare(buildName(b)) || a.savedAt.localeCompare(b.savedAt));
}

let listCache: { from: Store; list: SavedBuild[] } | null = null;
export function useSavedBuilds(): SavedBuild[] {
  return useSyncExternalStore(subscribe, () => {
    const s = load();
    if (listCache?.from !== s) listCache = { from: s, list: savedBuilds() };
    return listCache.list;
  });
}

const buildName = (b: SavedBuild) => b.build.name || "unnamed";

/** "Caspian Explorer (Nox Aeterna) - EDSY", as the ship drop-down lists it. */
export function buildLabel(b: SavedBuild): string {
  return `${shipTypeName(b.build.ship)} (${buildName(b)}) - ${b.source}`;
}

/** The saved build of this paste (same text, pick and tool), or null: saved again, it is replaced. */
export function findSaved(text: string, pick: number, source: string, builds: Iterable<SavedBuild> = Object.values(load().builds)): SavedBuild | null {
  if (!text) return null;
  for (const x of builds) if (x.text === text && x.pick === pick && x.source === source) return x;
  return null;
}

/** What a side of a comparison is: a saved build and where it came from, or a ship as its last Loadout has it. */
export const sideNote = (saved: SavedBuild | null): string => (saved ? `saved, from ${saved.source}` : "its last Loadout");

/**
 * Saves a build; the same paste saved again (same text and pick), or `id` given, replaces it. Returns its id.
 */
export function saveBuild(b: Omit<SavedBuild, "id" | "savedAt">, id?: string): string {
  const s = load();
  const same = id ?? findSaved(b.text, b.pick, b.source, Object.values(s.builds))?.id;
  const key = same && s.builds[same] ? same : newId();
  store({ ...s, builds: { ...s.builds, [key]: { ...b, id: key, savedAt: new Date().toISOString() } } });
  try {
    if (b.text && localStorage.getItem(LEGACY_KEY) === b.text) localStorage.removeItem(LEGACY_KEY);
  } catch {
    /* storage off */
  }
  return key;
}

/** Deletes a saved build, and any ship's target link to it. */
export function deleteBuild(id: string): void {
  const s = load();
  const builds = { ...s.builds };
  delete builds[id];
  store({ builds, targets: Object.fromEntries(Object.entries(s.targets).filter(([, t]) => t !== id)) });
}

/** Makes a saved build an owned ship's target (null: no target). The caller checked the ship type. */
export function setTarget(shipId: number, id: string | null): void {
  const s = load();
  const targets = { ...s.targets };
  if (id && s.builds[id]) targets[String(shipId)] = id;
  else delete targets[String(shipId)];
  store({ ...s, targets });
}

/** The owned ships a build is the target of. */
export function targetShips(id: string): number[] {
  return Object.entries(load().targets)
    .filter(([, t]) => t === id)
    .map(([s]) => Number(s));
}

/** The target build of an owned ship, or null. */
export function shipBuild(shipId: number | null): SavedBuild | null {
  if (shipId == null) return null;
  const s = load();
  const id = s.targets[String(shipId)];
  return id ? (s.builds[id] ?? null) : null;
}

/** The target build of an owned ship, following saves and removals made anywhere on the page. */
export function useShipBuild(shipId: number | null): SavedBuild | null {
  return useSyncExternalStore(subscribe, () => shipBuild(shipId));
}

/** Saves a build and makes it the ship's target (the caller checked the ship type). */
export function saveShipBuild(shipId: number, saved: Omit<SavedBuild, "id" | "savedAt" | "source"> & { source?: string }): string {
  const id = saveBuild({ ...saved, source: saved.source ?? (saved.build.from || "EDSY") });
  setTarget(shipId, id);
  return id;
}

/** The ship has no target any more; the build stays saved. */
export function removeShipBuild(shipId: number): void {
  setTarget(shipId, null);
}

/** The 1.4.8 single paste, for the box until a build is saved from it. */
export function legacyPaste(): string {
  try {
    return localStorage.getItem(LEGACY_KEY) ?? "";
  } catch {
    return "";
  }
}

/** For tests: forget what was read. */
export function resetShipBuildCache(): void {
  cache = null;
  listCache = null;
}

/** A stable negative id for a saved build shown as a ship (owned ships' ids are 0 and up). */
export function buildShipId(id: string): number {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) | 0;
  return -1000 - (Math.abs(h) % 1_000_000_000);
}

/** A build's modules as a ship's (EngModule), for the page's list, picture and module panel. */
export function buildModules(build: PlanBuild): EngModule[] {
  return build.modules.map((m) => ({
    slot: m.slot,
    item: m.item,
    on: m.on !== false,
    priority: m.priority ?? null,
    health: null,
    value: null,
    engineering: m.engineering
      ? {
          engineer: null,
          engineerId: m.engineering.bought ? BOUGHT_ENGINEERED : null,
          blueprintId: null,
          blueprint: m.engineering.blueprint,
          level: m.engineering.level,
          quality: m.engineering.quality,
          effect: m.engineering.effect,
          effectName: null,
          modifiers: m.engineering.modifiers,
        }
      : null,
  }));
}

/** A saved build as a ship: the drop-down's entry, compared and edited like one. */
export function buildAsShip(b: SavedBuild): EngShip {
  return {
    id: buildShipId(b.id),
    type: b.build.ship,
    typeName: null,
    name: b.build.name,
    ident: b.build.ident,
    loadoutAt: b.savedAt,
    modules: buildModules(b.build),
    system: null,
    station: null,
    marketId: null,
    inTransit: false,
    hot: false,
    value: b.build.value ?? null,
    stats: b.build.stats ?? null,
  };
}

/** An owned ship as a build (the editor starts from it; the side by side reads either side as one). */
export function shipAsBuild(ship: EngShip): PlanBuild {
  return {
    ship: ship.type.toLowerCase(),
    name: ship.name,
    ident: ship.ident,
    from: "journal",
    modules: (ship.modules ?? []).map((m) => ({
      slot: m.slot,
      item: m.item,
      ...(m.on === false ? { on: false } : {}),
      ...(m.priority != null ? { priority: m.priority } : {}),
      engineering: m.engineering
        ? {
            blueprint: m.engineering.blueprint,
            level: m.engineering.level,
            quality: m.engineering.quality,
            effect: m.engineering.effect,
            modifiers: m.engineering.modifiers,
            ...(m.engineering.engineerId === BOUGHT_ENGINEERED ? { bought: true as const } : {}),
          }
        : null,
    })),
    stats: ship.stats ?? null,
    value: ship.value,
  };
}
