/**
 * A build's slots put on the ship's own slot names (owner 2026-12-20, Nox Aeterna, a Caspian Explorer, sent to EDSY and
 * pasted back: "only slots that differ isnt working properly ... it shows a lot more slots that are different when in
 * reality they are not"). EDSY numbers some ships' slots otherwise than the game: the journal's TinyHardpoint1/2 came
 * back as 5/6 and Slot04/05/06/08 as Slot05/06/07/09, the same modules in each. Compared by name, every one of them read
 * as a slot emptied and another filled, and the ship page counted the build against the wrong modules.
 *
 * Within each kind of slot (utility, hardpoints of one size, optional internals, military): a build module stays where
 * the ship has the same module under the same name; otherwise it goes to the ship's slot holding the same module (the
 * nearest by number); a module the ship does not have follows the shift of its nearest neighbour that was matched.
 * Core slots have fixed names and are left alone. A build of another ship type is left as it is.
 */
import type { EngShip } from "@shared/engineeringState";
import type { PlanBuild, PlanModule } from "./planImport";

interface Parsed {
  fam: string;
  n: number;
  name: (n: number) => string;
}

function parse(slot: string): Parsed | null {
  let m = /^(Huge|Large|Medium|Small|Tiny)Hardpoint(\d+)$/i.exec(slot);
  if (m) {
    const pre = m[1]!;
    return { fam: pre.toLowerCase(), n: Number(m[2]), name: (n) => `${pre}Hardpoint${n}` };
  }
  m = /^Slot(\d+)_Size(\d+)$/i.exec(slot);
  if (m) {
    const w = m[1]!.length;
    const size = m[2]!;
    return { fam: "slot", n: Number(m[1]), name: (n) => `Slot${String(n).padStart(w, "0")}_Size${size}` };
  }
  m = /^Military(\d+)$/i.exec(slot);
  if (m) {
    const w = m[1]!.length;
    return { fam: "military", n: Number(m[1]), name: (n) => `Military${String(n).padStart(w, "0")}` };
  }
  return null;
}

/** The build with its slots renamed to the ship's where the same modules sit under other names; the same object when nothing moves. */
export function alignToShip(build: PlanBuild, ship: EngShip | null): PlanBuild {
  if (!ship?.modules || ship.type.toLowerCase() !== build.ship) return build;
  const shipBy = new Map<string, { slot: string; n: number; item: string }[]>();
  for (const m of ship.modules) {
    const p = parse(m.slot);
    if (!p) continue;
    const list = shipBy.get(p.fam) ?? [];
    list.push({ slot: m.slot, n: p.n, item: m.item.toLowerCase() });
    shipBy.set(p.fam, list);
  }
  const buildBy = new Map<string, { i: number; p: Parsed; item: string }[]>();
  build.modules.forEach((m, i) => {
    const p = parse(m.slot);
    if (!p) return;
    const list = buildBy.get(p.fam) ?? [];
    list.push({ i, p, item: m.item.toLowerCase() });
    buildBy.set(p.fam, list);
  });
  const renamed = new Map<number, string>();
  for (const [fam, bs] of buildBy) {
    const ss = shipBy.get(fam) ?? [];
    bs.sort((a, b) => a.p.n - b.p.n);
    const to = new Map<number, { slot: string; n: number }>(); // build module index -> ship slot
    const taken = new Set<string>();
    // 1. The same module under the same name.
    for (const b of bs) {
      const s = ss.find((x) => x.n === b.p.n && x.item === b.item && !taken.has(x.slot));
      if (s) {
        to.set(b.i, s);
        taken.add(s.slot);
      }
    }
    // 2. The same module under another name: the nearest by number.
    for (const b of bs) {
      if (to.has(b.i)) continue;
      let best: (typeof ss)[number] | null = null;
      for (const s of ss) if (s.item === b.item && !taken.has(s.slot) && (!best || Math.abs(s.n - b.p.n) < Math.abs(best.n - b.p.n))) best = s;
      if (best) {
        to.set(b.i, best);
        taken.add(best.slot);
      }
    }
    // 3. A module the ship does not have: the shift of the nearest matched neighbour (the one before it first).
    const matched = bs.filter((b) => to.has(b.i));
    for (const b of bs) {
      if (to.has(b.i) || !matched.length) continue;
      const before = [...matched].reverse().find((x) => x.p.n < b.p.n);
      const after = matched.find((x) => x.p.n > b.p.n);
      const ref = before ?? after!;
      const shift = to.get(ref.i)!.n - ref.p.n;
      if (!shift) continue;
      const slot = b.p.name(b.p.n + shift);
      if (taken.has(slot)) continue;
      to.set(b.i, { slot, n: b.p.n + shift });
      taken.add(slot);
    }
    for (const [i, s] of to) if (s.slot !== build.modules[i]!.slot) renamed.set(i, s.slot);
  }
  if (!renamed.size) return build;
  const final = settleSlots(
    build.modules.map((m) => m.slot),
    build.modules.map((m, i) => renamed.get(i) ?? m.slot),
  );
  if (final.every((s, i) => s === build.modules[i]!.slot)) return build;
  const modules: PlanModule[] = build.modules.map((m, i) => (final[i] !== m.slot ? { ...m, slot: final[i]! } : m));
  return { ...build, modules };
}

/**
 * Two build modules never end on one slot: a module moved onto a name another one has stays where it was, again until
 * none clash (a module sent back to its old slot can clash with one just moved there). `was` and `want`: the slots
 * before and after, by module.
 */
export function settleSlots(was: readonly string[], want: readonly string[]): string[] {
  const final = [...want];
  for (let changed = true; changed; ) {
    changed = false;
    const count = new Map<string, number>();
    for (const s of final) count.set(s, (count.get(s) ?? 0) + 1);
    for (let i = 0; i < final.length; i++) {
      if (final[i] !== was[i] && count.get(final[i]!)! > 1) {
        final[i] = was[i]!;
        changed = true;
      }
    }
  }
  return final;
}
