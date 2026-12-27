/**
 * The metallicity and the helium share of every system he has visited or scanned, for My discoveries > Systems. The
 * metallicity is the System card's own answer (systemMetal.ts `boxelMetalFor`), so the two always agree. The helium is
 * what his scans of the system's gas giants read, else the boxel's: his scans in its other systems, else the shipped
 * files'.
 *
 * The first pass places thousands of boxels, a few seconds of work, so it is a request of its own beside the list and
 * runs in slices (sliced.ts); after it only the boxels he has been to since are read again.
 */
import type { GameStateStore } from "./gameState.js";
import type { SystemMetalsDTO, VisitedMetal } from "../shared/dto/discoveries.js";
import type { Vec3 } from "../shared/boxelOrder.js";
import { parseBoxel } from "../shared/boxel.js";
import { systemMetalOf, type BoxelMetal } from "../shared/metallicity.js";
import { boxelHeliumOf, loadHeliumTable } from "./boxelHelium.js";
import { fileMetalOf, HELIUM_METAL_CODES, loadMetalTable } from "./boxelMetal.js";
import { lookedUpIn, plottedPerBoxel } from "./boxelPositions.js";
import { runSliced } from "./sliced.js";
import { boxelMetalFor } from "./systemMetal.js";
import { heliumIn } from "./systemScanFacts.js";

/**
 * What his scans say of a boxel, kept until he has visited or scanned more there, or more of its systems have a known
 * position (it may settle the boxel's kind): placing them is the slow part.
 */
const memo = new Map<string, { stamp: string; mine: BoxelMetal | null }>();

const r2 = (x: number): number => Math.round(x * 100) / 100;

/** The pass, a pause point every few hundred systems and every boxel. */
export function* visitedMetalSteps(store: GameStateStore, root: string): Generator<void, Map<number, VisitedMetal>> {
  const p = store.commanderPos;
  const here: { name: string; pos: Vec3 } | null = p && store.currentSystem ? { name: store.currentSystem, pos: [p.x, p.y, p.z] } : null;
  // As the list has them: every system visited, and one known from its scans alone.
  const systems = new Map<number, string>(store.visitedSystems);
  for (const r of store.explorationScans.values()) if (r.starSystem && !systems.has(r.systemAddress)) systems.set(r.systemAddress, r.starSystem);
  for (const a of store.soldExplorationScans.systemAddresses()) {
    const named = systems.has(a) ? null : store.soldScansInSystem(a).find((r) => r.starSystem);
    if (named) systems.set(a, named.starSystem);
  }
  yield;
  const out = new Map<number, VisitedMetal>();
  const byBoxel = new Map<string, { code: string; list: [number, string][] }>();
  const read = new Map<number, number>();
  let n = 0;
  for (const [addr, name] of systems) {
    if (++n % 256 === 0) yield;
    const he = heliumIn(store, addr);
    if (he != null) {
      read.set(addr, he);
      out.set(addr, { helium: { pct: r2(he), from: "system", systems: 1 } });
    }
    const b = parseBoxel(name);
    if (!b) continue;
    const boxel = byBoxel.get(b.prefix) ?? byBoxel.set(b.prefix, { code: b.massCode, list: [] }).get(b.prefix)!;
    boxel.list.push([addr, name]);
  }
  const plotted = plottedPerBoxel();
  for (const [prefix, { list }] of byBoxel) {
    yield;
    const [addr, name] = list.find(([a]) => Number.isSafeInteger(a)) ?? list[0]!;
    const got = boxelMetalFor(store, root, name, addr, here, list, (stamp, make) => {
      const now = `${list.length}|${plotted.get(prefix) ?? 0}|${lookedUpIn(prefix)}|${stamp}`;
      const had = memo.get(prefix);
      if (had?.stamp === now) return had.mine;
      const mine = make();
      memo.set(prefix, { stamp: now, mine });
      return mine;
    });
    if (!got) continue;
    const { frame, metal } = got;
    const dto = metal ? systemMetalOf(frame.code, metal) : null;
    const base = Number(frame.base);
    const mine = list.flatMap(([a]) => read.get(a) ?? []);
    const file = mine.length || !HELIUM_METAL_CODES.includes(frame.code) ? null : fileMetalOf(loadMetalTable(root, "boxel-metal-he.bin"), "abcdefgh".indexOf(frame.code), base);
    const boxel = file ? { helium: file.factor, systems: file.witnesses, from: "edastro" } : boxelHeliumOf(base, mine, loadHeliumTable(root));
    for (const [a] of list) {
      const row: VisitedMetal = out.get(a) ?? {};
      if (dto) row.metal = { level: dto.metal.level, factor: dto.metal.factor, from: dto.metal.from, witnesses: dto.metal.witnesses };
      if (!row.helium && boxel) row.helium = { pct: r2(boxel.helium), from: boxel.from === "scan" ? "boxel" : "edastro", systems: boxel.systems };
      if (row.metal || row.helium) out.set(a, row);
    }
  }
  return out;
}

let running: { store: GameStateStore; done: Promise<SystemMetalsDTO> } | null = null;

/** What `/api/discoveries/metals` answers; requests made while a pass runs wait for that one. */
export function visitedMetals(store: GameStateStore, root: string): Promise<SystemMetalsDTO> {
  if (running?.store === store) return running.done;
  const done = runSliced(visitedMetalSteps(store, root))
    .then((systems): SystemMetalsDTO => ({ systems: Object.fromEntries(systems) }))
    .finally(() => {
      if (running?.done === done) running = null;
    });
  running = { store, done };
  return done;
}

export function clearVisitedMetals(): void {
  memo.clear();
}
