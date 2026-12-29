/**
 * A build's slots put on the ship's own. The outfitting tools do not know which slots a ship leaves empty: EDSY's import
 * of a journal moves the modules to the last slots of their size (Slot04_Size5 comes back as Slot05_Size5), so the same
 * ship sent there and back read as full of moved modules.
 *
 * Within one kind of slot (shared/shipSlots.ts: the same size and use, where a module's place makes no difference) the
 * build's modules are paired with the ship's: the same module and engineering first, then the same module, then what is
 * left over in order. A module never goes to a slot of another size, nor to one the ship does not have. Core slots have
 * fixed names. A build of another ship type is left as it is.
 */
import type { EngModule, EngShip } from "@shared/engineeringState";
import { shipSlots, slotKind } from "@shared/shipSlots";
import type { PlanBuild, PlanModule } from "./planImport";

/** The slots that have others of their kind: hardpoints, utility mounts, optional internals of every sort. */
const isNumbered = (slot: string) => /\d/.test(slot);

type Fitted = Pick<EngModule, "slot" | "item"> & { engineering: { blueprint: string; level: number; effect: string | null } | null };
/** The engineering that makes two of the same module alike: blueprint, grade and experimental. */
const engKey = (m: Fitted): string => (m.engineering ? `${m.engineering.blueprint}|${m.engineering.level}|${m.engineering.effect ?? ""}`.toLowerCase() : "");
const sameItem = (a: Fitted, b: Fitted) => a.item.toLowerCase() === b.item.toLowerCase();
const sameSlot = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

function groupBy<T>(list: readonly T[], keyOf: (x: T) => string): Map<string, T[]> {
  const out = new Map<string, T[]>();
  for (const x of list) {
    const k = keyOf(x);
    const had = out.get(k);
    if (had) had.push(x);
    else out.set(k, [x]);
  }
  return out;
}

/** The build with its slots named as the ship's where the same modules sit in others of their kind; the same object when nothing moves. */
export function alignToShip(build: PlanBuild, ship: EngShip | null): PlanBuild {
  if (!ship?.modules || ship.type.toLowerCase() !== build.ship) return build;
  const kindOf = (m: Fitted) => slotKind(build.ship, m.slot);
  const shipKinds = groupBy(ship.modules.filter((m) => isNumbered(m.slot)), kindOf);
  const buildKinds = groupBy(build.modules.filter((m) => isNumbered(m.slot)), kindOf);
  const known = groupBy([...(shipSlots(build.ship)?.values() ?? [])], (s) => s.kind);
  const moved = new Map<PlanModule, string>();
  for (const [kind, wanted] of buildKinds) {
    const fitted = shipKinds.get(kind) ?? [];
    // Every slot of the kind, in the game's order: the ship type's, and any other name either side has.
    const names = (known.get(kind) ?? []).map((s) => s.slot);
    for (const m of [...fitted, ...wanted]) if (!names.some((n) => sameSlot(n, m.slot))) names.push(m.slot);
    const at = (slot: string) => names.findIndex((n) => sameSlot(n, slot));
    const byPlace = (a: Fitted, b: Fitted) => at(a.slot) - at(b.slot);
    const left = new Set<PlanModule>([...wanted].sort(byPlace));
    const free = new Set<EngModule>([...fitted].sort(byPlace));
    const open = new Set(names);
    const put = (m: PlanModule, slot: string) => {
      const name = names[at(slot)]!;
      left.delete(m);
      open.delete(name);
      if (!sameSlot(name, m.slot)) moved.set(m, name);
    };
    /** Each module left goes to the nearest fitted one that suits it. */
    const pair = (suits: (m: PlanModule, s: EngModule) => boolean) => {
      for (const m of left) {
        let best: EngModule | null = null;
        for (const s of free) if (suits(m, s) && (!best || Math.abs(at(s.slot) - at(m.slot)) < Math.abs(at(best.slot) - at(m.slot)))) best = s;
        if (!best) continue;
        free.delete(best);
        put(m, best.slot);
      }
    };
    const alike = (m: PlanModule, s: EngModule) => sameItem(m, s) && engKey(m) === engKey(s);
    pair((m, s) => alike(m, s) && sameSlot(m.slot, s.slot));
    pair(alike);
    pair((m, s) => sameItem(m, s) && sameSlot(m.slot, s.slot));
    pair(sameItem);
    // Another module than the ship's: beside the one in its own slot, else beside the next one left over.
    pair((m, s) => sameSlot(m.slot, s.slot));
    for (const m of left) {
      const s = free.values().next().value;
      if (!s) break;
      free.delete(s);
      put(m, s.slot);
    }
    // More modules than the ship has here: its own slot when that is still open, else the first open one.
    for (const m of left) if (open.has(names[at(m.slot)]!)) put(m, m.slot);
    for (const m of left) put(m, open.values().next().value!);
  }
  if (!moved.size) return build;
  return { ...build, modules: build.modules.map((m) => (moved.has(m) ? { ...m, slot: moved.get(m)! } : m)) };
}

/**
 * The ship's module each of the build's modules is, by its place in the build (aligned already): the one in its slot,
 * else the same module in a slot of another size, which only has to be moved and keeps its engineering.
 */
export function fittedFor(build: PlanBuild, modules: readonly EngModule[]): Map<PlanModule, EngModule> {
  const out = new Map<PlanModule, EngModule>();
  const free = new Set(modules);
  const pair = (suits: (m: PlanModule, s: EngModule) => boolean) => {
    for (const m of build.modules) {
      if (out.has(m)) continue;
      for (const s of free)
        if (sameItem(m, s) && suits(m, s)) {
          out.set(m, s);
          free.delete(s);
          break;
        }
    }
  };
  pair((m, s) => sameSlot(m.slot, s.slot));
  pair((m, s) => isNumbered(m.slot) && isNumbered(s.slot) && engKey(m) === engKey(s));
  pair((m, s) => isNumbered(m.slot) && isNumbered(s.slot));
  return out;
}
