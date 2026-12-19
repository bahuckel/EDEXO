/**
 * An EDSY build kept per ship, on this device (Nimblor via the owner, 2026-12-19: "rather than it saving the edsy build
 * for every individual ship so i can just swap between ships without having to look up the build every time"). Read in
 * "Compare with an EDSY build", a build is kept for the ship picked, only when it is that ship's type (owner: refuse
 * other ship types); the ship page then counts what is left against it (buildTemplate.ts). Nothing leaves the device.
 *
 * Before (1.4.8) one pasted text was kept for whichever ship was picked (`LEGACY_KEY`); it fills the box of a ship with
 * no build of its own, and goes once a ship keeps it.
 */
import { useSyncExternalStore } from "react";
import type { PlanBuild } from "./planImport";

const KEY = "edexo.engineering.shipBuilds";
export const LEGACY_KEY = "edexo.engineering.edsyPlan";

export interface SavedBuild {
  /** The pasted text, shown in the box again. */
  text: string;
  /** Which build of the paste (a fleet export holds several). */
  pick: number;
  build: PlanBuild;
  /** The shopping list key of its items (planImport planKey, with the paste's other builds): both pages add the same lines. */
  planKey: string;
  savedAt: string;
}

type Saved = Record<string, SavedBuild>;

const listeners = new Set<() => void>();
let cache: Saved | null = null;

function valid(v: unknown): v is SavedBuild {
  const o = v as SavedBuild | null;
  return !!o && typeof o.text === "string" && typeof o.planKey === "string" && !!o.build && typeof o.build.ship === "string" && Array.isArray(o.build.modules);
}

function load(): Saved {
  if (cache) return cache;
  let out: Saved = {};
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? "{}") as Record<string, unknown>;
    if (raw && typeof raw === "object") for (const [k, v] of Object.entries(raw)) if (valid(v)) out[k] = v;
  } catch {
    out = {};
  }
  cache = out;
  return out;
}

function store(next: Saved): void {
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

/** The build kept for a ship, or null. */
export function shipBuild(shipId: number | null): SavedBuild | null {
  return shipId == null ? null : (load()[String(shipId)] ?? null);
}

/** The build kept for a ship, following saves and removals made anywhere on the page. */
export function useShipBuild(shipId: number | null): SavedBuild | null {
  return useSyncExternalStore(subscribe, () => shipBuild(shipId));
}

/** Keeps a build for a ship (the caller checked the ship type); the 1.4.8 single paste goes once a ship keeps it. */
export function saveShipBuild(shipId: number, saved: Omit<SavedBuild, "savedAt">): void {
  store({ ...load(), [String(shipId)]: { ...saved, savedAt: new Date().toISOString() } });
  try {
    if (localStorage.getItem(LEGACY_KEY) === saved.text) localStorage.removeItem(LEGACY_KEY);
  } catch {
    /* storage off */
  }
}

export function removeShipBuild(shipId: number): void {
  const next = { ...load() };
  delete next[String(shipId)];
  store(next);
}

/** The 1.4.8 single paste, for the box of a ship with no build of its own. */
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
}
