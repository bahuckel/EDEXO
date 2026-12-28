/**
 * What the matcher asks again for every species on every body, kept where it can be found without building a key or
 * counting anything twice. The species entries and the profiles' count tables do not change once they are read.
 */
import type { SpeciesEntry } from "../shared/types.js";

/** One value per species entry and project root. */
export class PerSpecies<T> {
  private held = new WeakMap<SpeciesEntry, { root: string; value: T }>();

  get(root: string, entry: SpeciesEntry, work: (root: string, entry: SpeciesEntry) => T): T {
    const had = this.held.get(entry);
    if (had?.root === root) return had.value;
    const value = work(root, entry);
    this.held.set(entry, { root, value });
    return value;
  }

  clear(): void {
    this.held = new WeakMap();
  }
}

export interface LabelTally {
  total: number;
  /** By key: the counts of its labels together, and the label with the largest. */
  byKey: Map<string, { n: number; label: string }>;
}

/** Counts by label, added up by the label's key; once per table. */
export function tallyBy(keyOf: (label: string) => string): (counts: Record<string, number>) => LabelTally {
  const memo = new WeakMap<object, LabelTally>();
  return (counts) => {
    const had = memo.get(counts);
    if (had) return had;
    const out: LabelTally = { total: 0, byKey: new Map() };
    const most = new Map<string, number>();
    for (const [label, n] of Object.entries(counts)) {
      if (!Number.isFinite(n) || n <= 0) continue;
      out.total += n;
      const key = keyOf(label);
      const at = out.byKey.get(key);
      if (!at) out.byKey.set(key, { n, label });
      else {
        at.n += n;
        if (n > most.get(key)!) at.label = label;
      }
      most.set(key, Math.max(n, most.get(key) ?? 0));
    }
    memo.set(counts, out);
    return out;
  };
}
