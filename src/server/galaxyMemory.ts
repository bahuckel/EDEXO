/**
 * The galaxy map's memory is let go when nobody is using it.
 *
 * Opening the map pulls the 245 MB bio index into the server, plus the 40 MB overview buffer and the tile index built
 * from it; other screens read files of their own (the stations, 35 MB). None of that is needed by the rest of the app,
 * so a request that reads such data touches its clock, and after `idleMs` without one the data is cleared and the
 * garbage collector can have it. The next request rebuilds what it needs (about half a second).
 *
 * Every cache has a clock of its own: a request that needs one of them names it, so the HUD's Colonize card, which asks
 * for the stations every minute, does not hold the map's 400 MB.
 */

import { collectGarbageSoon } from "./collectGarbage.js";

type Release = () => void;

interface Cache {
  release: Release;
  /** When it was last needed; null once let go, and before the first use. */
  usedAt: number | null;
}

const caches = new Map<string, Cache>();
let timer: ReturnType<typeof setTimeout> | null = null;
let lastTouch = 0;
let releasedCount = 0;

/**
 * Two minutes. `EDEXO_GALAXY_IDLE_MS` overrides it (tests, and anyone who wants it held).
 */
function idleMs(): number {
  const v = Number(process.env.EDEXO_GALAXY_IDLE_MS);
  return Number.isFinite(v) && v > 0 ? v : 2 * 60_000;
}

export function registerGalaxyCache(name: string, release: Release): void {
  caches.set(name, { release, usedAt: caches.get(name)?.usedAt ?? null });
}

/** Wakes up when the first of them has been idle long enough. */
function arm(): void {
  if (timer) clearTimeout(timer);
  timer = null;
  const used = [...caches.values()].flatMap((c) => (c.usedAt === null ? [] : [c.usedAt]));
  if (!used.length) return;
  // At most what a timer can hold (24 days): a longer wait would run at once, again and again.
  timer = setTimeout(letGoIdle, Math.min(2 ** 31 - 1, Math.max(1, Math.min(...used) + idleMs() - Date.now())));
  // Never the reason a process stays alive (a CLI run, a test).
  (timer as { unref?: () => void }).unref?.();
}

function letGo(which: Cache[]): void {
  if (!which.length) return;
  for (const c of which) {
    c.usedAt = null;
    c.release();
  }
  releasedCount++;
  // Freed now, not when V8's idle reducer gets to it (collectGarbage.ts).
  collectGarbageSoon();
}

function letGoIdle(): void {
  const before = Date.now() - idleMs();
  letGo([...caches.values()].filter((c) => c.usedAt !== null && c.usedAt <= before));
  arm();
}

/** A request that reads the map's data calls this; one that reads a single cache names it. */
export function touchGalaxyMemory(only?: string): void {
  lastTouch = Date.now();
  for (const [name, c] of caches) if (only === undefined || only === name) c.usedAt = lastTouch;
  arm();
}

/** All of it, used or not. */
export function releaseGalaxyMemory(): void {
  letGo([...caches.values()]);
  arm();
}

/** For the perf log, Copy diagnostics and tests. `held`: the ones whose clock runs; one of them may not be loaded. */
export function galaxyMemoryState(): {
  lastTouch: number;
  releasedCount: number;
  caches: string[];
  held: string[];
  idleMs: number;
} {
  const held = [...caches].filter(([, c]) => c.usedAt !== null).map(([name]) => name);
  return { lastTouch, releasedCount, caches: [...caches.keys()], held, idleMs: idleMs() };
}
