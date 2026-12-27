/**
 * Where the commander is, kept current for the lists that say how far away something is: read once, then again when
 * the server says it changed (serverChanges.ts). One read for the page, however many lists show distances.
 */
import { useEffect, useRef, useSyncExternalStore } from "react";
import { jsonOrNull } from "./http";
import { onServerChange } from "./serverChanges";

export interface Place {
  x: number;
  y: number;
  z: number;
}

/** Undefined until the first answer; null before the commander's first jump. */
let here: Place | null | undefined;
const subscribers = new Set<() => void>();
let stop: (() => void) | null = null;
/** The reads, counted: an answer that comes in after a later read's is of an older place. */
let asked = 0;
let answered = 0;

function read(): void {
  const mine = ++asked;
  void fetch("/api/commander-position")
    .then(jsonOrNull<{ position?: Place | null }>)
    .then((j) => {
      if (!j || mine < answered) return;
      answered = mine;
      const next = j.position ?? null;
      if (here !== undefined && next?.x === here?.x && next?.y === here?.y && next?.z === here?.z) return;
      here = next;
      for (const f of subscribers) f();
    })
    // The lists keep the distances the server gave them.
    .catch(() => {});
}

function subscribe(fn: () => void): () => void {
  subscribers.add(fn);
  if (!stop) {
    read();
    stop = onServerChange("commander-position", read);
  }
  return () => {
    subscribers.delete(fn);
    if (subscribers.size) return;
    stop?.();
    stop = null;
  };
}
const asleep = () => () => {};
const get = () => here;

/** The commander's place, new on every jump. `on` false (a tab behind others) asks nothing and keeps the last one. */
export function useCommanderPosition(on = true): Place | null | undefined {
  return useSyncExternalStore(on ? subscribe : asleep, get, get);
}

/** A row's distance from where the commander is now; the distance it came with while either place is unknown. */
export function lyFrom(from: Place | null | undefined, to: Partial<Record<keyof Place, number | null>> | null | undefined, asGiven: number | null): number | null {
  if (!from || to?.x == null || to.y == null || to.z == null) return asGiven;
  return Math.hypot(to.x - from.x, to.y - from.y, to.z - from.z);
}

/**
 * Runs `again` after a jump, for a list the server picks by nearness (its nearest rows are others from the new place).
 * While `on` is false nothing is asked; coming back after a jump asks once.
 */
export function useAfterJump(again: () => void, on: boolean): void {
  const at = useCommanderPosition(on);
  // Undefined before the first answer, null before the commander's first jump.
  const key = at ? `${at.x},${at.y},${at.z}` : at;
  const seen = useRef(key);
  const run = useRef(again);
  run.current = again;
  useEffect(() => {
    if (!on || key === undefined || key === seen.current) return;
    const first = seen.current === undefined;
    seen.current = key;
    // The first answer is the place the list was just measured from. No place, then one: the first jump.
    if (!first && key !== null) run.current();
  }, [key, on]);
}

/** Tests only. */
export function forgetCommanderPosition(): void {
  here = undefined;
}
