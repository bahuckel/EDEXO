/**
 * Exploration data he says is sold though no sale named it (owner, 2026-11-30: "A" — mark it in the Data value window).
 *
 * Every sale in the journals clears the systems it names (gameStateSales.ts). But the game now and then leaves a system
 * out of a sale's list: in the owner's journals 27 systems (8 in September 2025, 19 in May 2026) were never named by any
 * sale, never lost to a death, and the game no longer has their data — so they stayed in the unsold total for good
 * (docs/handover-29112026.md, docs/perf/unsold-scans-30112026.ts). The journals cannot tell; he can.
 *
 * Kept per commander in `edexo-manual-sold.json`: the bodies marked (their keys), when and in which system. Applied
 * again after every journal replay, so a re-read keeps them; a body scanned later in the same system is new data and
 * counts, a marked body scanned again stays sold (as after a real sale).
 */
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { writeFileAtomic } from "./atomicWrite.js";
import { resolveCommanderDataDir } from "./paths.js";
import type { GameStateStore } from "./gameState.js";
import { markBodiesSold } from "./gameStateSales.js";
import { estimateExplorationJournalDataCreditsForSystem, unsoldScansBySystem } from "./explorationDataEstimate.js";

export interface ManualSoldMark {
  at: string;
  address: number;
  system: string;
  keys: string[];
}

export interface UnsoldSystemDTO {
  address: number;
  system: string;
  fss: number;
  dss: number;
  credits: number;
  firstAt: string;
  lastAt: string;
  /** The system he is in: its data cannot be sold here, and is not offered for marking. */
  current: boolean;
}

const FILE = "edexo-manual-sold.json";
export const manualSoldPath = (): string => path.join(resolveCommanderDataDir(), FILE);

export function loadManualSold(file = manualSoldPath()): ManualSoldMark[] {
  if (!existsSync(file)) return [];
  try {
    const raw = JSON.parse(readFileSync(file, "utf8")) as { marks?: unknown };
    if (!Array.isArray(raw.marks)) return [];
    return raw.marks.flatMap((m: Record<string, unknown>) =>
      m &&
      typeof m.address === "number" &&
      Number.isSafeInteger(m.address) &&
      Array.isArray(m.keys) &&
      m.keys.every((k) => typeof k === "string")
        ? [{ at: String(m.at ?? ""), address: m.address, system: String(m.system ?? ""), keys: m.keys as string[] }]
        : [],
    );
  } catch {
    return [];
  }
}

/** The marks, applied to the store (after a replay); how many there were. */
export function applyManualSold(store: GameStateStore, file = manualSoldPath()): number {
  const marks = loadManualSold(file);
  if (marks.length) markBodiesSold(store, marks.flatMap((m) => m.keys.filter((k) => !scannedAfter(store, k, m.at))));
  // A body scanned again after its mark stays live with what that visit found (its DSS, the system's FSS and honk),
  // as after a real sale and a later rescan; its value still counts as sold (review R23).
  for (const m of marks) for (const k of m.keys) store.soldBodyKeys.add(k);
  return marks.length;
}

/** Whether the live row of `key` was written after `at` (ISO): a later visit, which a replayed mark must not undo. */
function scannedAfter(store: GameStateStore, key: string, at: string): boolean {
  const rec = store.explorationScans.get(key);
  const mark = Date.parse(at);
  return !!rec && Number.isFinite(mark) && Date.parse(rec.updatedAt) > mark;
}

/** The latest exploration sale the journals hold (ISO), or null. */
export function lastExplorationSaleAt(store: GameStateStore): string | null {
  let last: string | null = null;
  for (const t of store.soldExplorationBySystem.values()) if (t.lastAt && (!last || t.lastAt > last)) last = t.lastAt;
  return last;
}

/** Every system with unsold scans, the oldest first, and the latest sale. */
export function unsoldSystems(store: GameStateStore): { systems: UnsoldSystemDTO[]; lastSaleAt: string | null } {
  const systems: UnsoldSystemDTO[] = [];
  for (const [address, s] of unsoldScansBySystem(store)) {
    systems.push({
      address,
      system: s.system,
      fss: s.fss,
      dss: s.dss,
      credits: estimateExplorationJournalDataCreditsForSystem(store, address),
      firstAt: s.firstAt,
      lastAt: s.lastAt,
      current: address === store.currentSystemAddress,
    });
  }
  systems.sort((a, b) => a.firstAt.localeCompare(b.firstAt));
  return { systems, lastSaleAt: lastExplorationSaleAt(store) };
}

/**
 * Marks systems' unsold scans sold: the ones named, or with "beforeLastSale" every system whose scans are all older
 * than the latest sale. Never the system he is in. Kept in the file and applied at once; how many systems were marked.
 */
export function markSystemsSold(
  store: GameStateStore,
  which: readonly number[] | "beforeLastSale",
  now: () => Date = () => new Date(),
  file = manualSoldPath(),
): number {
  const unsold = unsoldScansBySystem(store);
  const last = lastExplorationSaleAt(store);
  const picked: number[] =
    which === "beforeLastSale"
      ? last
        ? [...unsold].filter(([, s]) => s.lastAt < last).map(([a]) => a)
        : []
      : which.filter((a) => unsold.has(a));
  const at = now().toISOString();
  const marks = picked
    .filter((a) => a !== store.currentSystemAddress)
    .map((address) => ({ at, address, system: unsold.get(address)!.system, keys: unsold.get(address)!.keys }));
  if (!marks.length) return 0;
  writeFileAtomic(file, `${JSON.stringify({ formatVersion: 1, marks: [...loadManualSold(file), ...marks] }, null, 1)}\n`, "utf8");
  markBodiesSold(store, marks.flatMap((m) => m.keys));
  return marks.length;
}
