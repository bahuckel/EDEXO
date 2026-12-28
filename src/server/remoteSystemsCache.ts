/**
 * The systems looked up in the last 30 days (edexo-remote-systems.json in the user data folder), so one asked for
 * before is there at once.
 *
 * The file holds up to {@link MAX_CACHED} systems, some 20 KB of text each, and every jump looks one up and keeps one.
 * So it is read once; each system then stays in memory as packed text, unpacked for the one that is asked for, and the
 * file is written in the background at most once in {@link SAVE_AFTER_MS}, and at the end of the app. What a crash
 * loses is looked up again.
 */
import { mkdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { deflateRawSync, inflateRawSync } from "node:zlib";
import type { RemoteSystemRecord } from "../shared/types.js";
import { writeFileAtomic, writeFileAtomicAsync } from "./atomicWrite.js";
import { resolveUserSettingsJsonPath } from "./paths.js";
import { runSliced, runSync } from "./sliced.js";

export const REMOTE_CACHE_DAYS = 30;
const MAX_CACHED = 400;
const SAVE_AFTER_MS = 60_000;

export function remoteSystemsCachePath(): string {
  return join(dirname(resolveUserSettingsJsonPath()), "edexo-remote-systems.json");
}

/**
 * Format 2 (2026-09-27): body pressures in pascals, not Spansh's atmospheres — format 1 is refetched. Format 3
 * (2026-10-30): every body's whole orbit with its time, and the system's body count (the scan view, R-4); 4: the
 * orbit times read right (Spansh's "+00" was not). 5 (2026-11-11): solid composition as the journal's fractions, not
 * per cent (review 2026-11-10 A4).
 */
const FORMAT = 5;

interface Kept {
  fetchedMs: number;
  /** The record's JSON text, packed. */
  pack: Uint8Array;
}
/** The file it was read from and its systems; null before the first look. */
let held: { path: string; systems: Map<number, Kept> } | null = null;
let saveTimer: ReturnType<typeof setTimeout> | null = null;
let saveAtExit = false;

const packed = (r: RemoteSystemRecord): Kept => ({
  fetchedMs: Date.parse(r.fetchedAt),
  // A copy of its own size: zlib's answer is a piece of a 16 KB buffer, which it would keep alive.
  pack: new Uint8Array(deflateRawSync(JSON.stringify(r), { level: 1 })),
});
const textOf = (k: Kept): string => inflateRawSync(k.pack).toString("utf8");
const fresh = (k: Kept, nowMs: number): boolean => nowMs - k.fetchedMs < REMOTE_CACHE_DAYS * 86_400_000;

/** A missing or unreadable file is an empty cache. */
function systems(): Map<number, Kept> {
  const path = remoteSystemsCachePath();
  if (held?.path === path) return held.systems;
  held = { path, systems: new Map() };
  try {
    const j = JSON.parse(readFileSync(path, "utf8").replace(/^\uFEFF/, "")) as { format?: number; systems?: RemoteSystemRecord[] };
    if (j?.format === FORMAT && Array.isArray(j.systems))
      for (const r of j.systems) if (typeof r?.systemAddress === "number" && Number.isFinite(Date.parse(r.fetchedAt))) held.systems.set(r.systemAddress, packed(r));
  } catch {
    /* none yet */
  }
  return held.systems;
}

/** The system as it was looked up in the last 30 days. */
export function cachedRemoteSystem(systemAddress: number, nowMs = Date.now()): RemoteSystemRecord | undefined {
  const k = systems().get(systemAddress);
  return k && fresh(k, nowMs) ? (JSON.parse(textOf(k)) as RemoteSystemRecord) : undefined;
}

/** Add or replace one system; drops anything older than 30 days and keeps the newest {@link MAX_CACHED}. */
export function keepRemoteSystem(system: RemoteSystemRecord, nowMs = Date.now()): void {
  const all = systems();
  all.set(system.systemAddress, packed(system));
  const byAge = [...all].sort(([, a], [, b]) => b.fetchedMs - a.fetchedMs);
  for (const [i, [address, k]] of byAge.entries()) if (i >= MAX_CACHED || !fresh(k, nowMs)) all.delete(address);
  if (!saveAtExit) {
    saveAtExit = true;
    process.once("exit", flushRemoteSystemsCache);
  }
  if (saveTimer) return;
  saveTimer = setTimeout(() => {
    saveTimer = null;
    const path = held?.path;
    if (path) void runSliced(fileText()).then((text) => (mkdirSync(dirname(path), { recursive: true }), writeFileAtomicAsync(path, text))).catch(() => {});
  }, SAVE_AFTER_MS);
  saveTimer.unref();
}

function* fileText(): Generator<void, string> {
  const texts: string[] = [];
  for (const k of [...systems().values()].sort((a, b) => b.fetchedMs - a.fetchedMs)) {
    texts.push(textOf(k));
    yield;
  }
  return `{"format":${FORMAT},"systems":[${texts.join(",")}]}`;
}

/** Writes what is not in the file yet, at once. */
export function flushRemoteSystemsCache(): void {
  if (!saveTimer || !held) return;
  clearTimeout(saveTimer);
  saveTimer = null;
  try {
    mkdirSync(dirname(held.path), { recursive: true });
    writeFileAtomic(held.path, runSync(fileText()), "utf8");
  } catch {
    /* a cache that cannot be written only costs a look-up next time */
  }
}

/** For tests: as a new start of the app finds it. */
export function forgetRemoteSystemsCache(): void {
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = null;
  held = null;
}
