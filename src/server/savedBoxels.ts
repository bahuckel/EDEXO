/**
 * Saved boxels, kept in `edexo-boxels.json` beside the user settings (shared/boxel.ts has the what
 * and why). Only the boxel, its last system and the systems he chose to skip are stored; which
 * systems are flown is read from the journals each time, so the ticks follow him without anything to
 * update.
 *
 * Two corrections per system (owner, 2026-09-30): cut the list from a system on (a last number typed
 * too high), and skip a system (one he will not fly — it still completes the boxel).
 */
import { existsSync, readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { boxelIndexOf, parseBoxel, type SavedBoxelDTO } from "../shared/boxel.js";
import { BOXEL_MAX_ROWS, visitedEntry, type SystemStats, type VisitedSystem } from "./boxel.js";
import { setAsideUnreadable, writeFileAtomic } from "./atomicWrite.js";

interface Stored {
  id: string;
  lastSystem: string;
  addedAt: string;
  skipped?: number[];
  /** He checked in the galaxy map that the system after `lastSystem` does not exist: the end is final. */
  endKnown?: boolean;
  /** Flown in the shortest order, not by number (shared/boxelOrder.ts). */
  shortest?: boolean;
}

export interface SavedBoxelsService {
  /**
   * Every saved boxel with its progress. `current` is the system the commander is in: its boxel
   * comes first and is marked current; the rest follow, newest first. `routed`: systems on routes he
   * plotted (the NavRoute finder's list) — they exist, so a boxel reaches at least that far.
   */
  list(
    visited: Iterable<VisitedSystem>,
    stats?: SystemStats,
    current?: string | null,
    routed?: Iterable<{ name: string }>,
  ): SavedBoxelDTO[];
  /** Adds a boxel by its last system, or moves the end of one already saved. Null: not a boxel system name. */
  add(lastSystem: string): { id: string } | null;
  remove(id: string): boolean;
  /** Drops system `n` and every one after it (the boxel now ends at n - 1). False when unknown or n < 1. */
  cutFrom(id: string, n: number): boolean;
  /**
   * Marks system `n` skipped (or not): it counts as done without being flown. `listedTo`: the last number the list
   * shows, past the saved end once he has flown or plotted further.
   */
  setSkipped(id: string, n: number, skipped: boolean, listedTo?: number): boolean;
  /**
   * The galaxy-map probe (owner, 2026-10-06): `n` is the boxel's last system, checked — the next one is
   * "not there". Moves the end to `n` (the list still reaches any system flown or routed past it).
   */
  confirmEnd(id: string, n: number): boolean;
  /** Copy the next system to fly to the clipboard after each jump into a saved boxel (default on). */
  autoCopyNext(): boolean;
  setAutoCopyNext(on: boolean): void;
  /**
   * The boxel run (owner, 2026-10-06: a "start / finish boxel run" key): the saved boxel being flown
   * now, whose next system is copied after every jump wherever he is. Null: no run.
   */
  runId(): string | null;
  setRun(id: string | null): boolean;
  /** The saved boxels' prefixes ("Dryi Aoc AI-H d11-"), lower case: the boxels he flies (procgenChecks.ts). */
  prefixes(): string[];
  /** Fly this boxel in the shortest order (true) or by number (owner, 2026-11-04). False when unknown. */
  setShortest(id: string, on: boolean): boolean;
  /**
   * The systems of a saved boxel still to fly (neither flown nor skipped), in order, -0 to its end, and
   * the end (known: checked in the galaxy map that nothing follows it). `anchor`: where "next in line"
   * counts from — the system he is in when it is in this boxel, else the one of it he was in last
   * (-1: none).
   */
  remaining(
    id: string,
    visited: Iterable<VisitedSystem>,
    routed?: Iterable<{ name: string }>,
    current?: string | null,
  ): {
    prefix: string;
    todo: number[];
    end: number;
    endKnown: boolean;
    /** The number to look for past the end; null once the end is known. */
    probe: number | null;
    anchor: number;
    shortest: boolean;
  } | null;
}

export function createSavedBoxels(opts: {
  filePath: string | null;
  now?: () => number;
  /** A run starts (id) or ends (null): a neutron route being flown stops, the clipboard has one owner. */
  onRun?: (id: string | null) => void;
  /** systemAddress → when he last arrived there: which system of a boxel he was in last. */
  visitedAt?: (systemAddress: number) => string | null;
  /** A boxel's numbers no system is called by, those of catalogue stars (server/boxelPositions.ts `unnamedNumbersIn`). */
  unnamed?: (prefix: string) => ReadonlySet<number>;
}): SavedBoxelsService {
  const now = opts.now ?? Date.now;
  let { items, autoCopy, run } = load(opts.filePath);

  function persist(): void {
    if (!opts.filePath) return;
    try {
      writeFileAtomic(opts.filePath, `${JSON.stringify({ formatVersion: 1, autoCopyNext: autoCopy, run, items }, null, 1)}\n`, "utf8");
    } catch {
      /* kept in memory; the next change tries again */
    }
  }

  const endOf = (s: Stored) => {
    const b = parseBoxel(s.lastSystem);
    return b?.index != null ? { b, end: Math.min(BOXEL_MAX_ROWS - 1, b.index) } : null;
  };

  type Parsed = { s: Stored; e: NonNullable<ReturnType<typeof endOf>> };
  /**
   * What is flown, plotted through and skipped in each of these boxels, and how far each reaches: the table and the
   * boxel run (`remaining`) must agree on what is left.
   */
  const whatIsLeft = (
    boxels: readonly Parsed[],
    visited: Iterable<VisitedSystem>,
    routed: Iterable<{ name: string }> | undefined,
  ) => {
    const rows = boxels.map(({ s, e }) => ({
      s,
      e,
      flown: new Set<number>(),
      routed: new Set<number>(),
      addrs: [] as { n: number; addr: number }[],
      last: createLastFlown(opts.visitedAt),
    }));
    for (const r of routed ?? [])
      for (const x of rows) {
        const n = boxelIndexOf(r.name, x.e.b.prefix);
        if (n != null) x.routed.add(n);
      }
    for (const v of visited) {
      const { name, addr } = visitedEntry(v);
      for (const x of rows) {
        const n = boxelIndexOf(name, x.e.b.prefix);
        if (n == null) continue;
        x.flown.add(n);
        x.last.add(n, addr);
        if (addr != null) x.addrs.push({ n, addr });
      }
    }
    return rows.map((x) => {
      /*
        The boxel reaches at least as far as he has flown in it (after a jump from e5-9 to e5-16
        the systems between were not added). The end he typed, or that a Plan / Current boxel found, is the least
        it lists. A route he plotted through it proves the same (owner, auto-boxel detector): the game's plotter only
        routes through systems that exist.
      */
      const end = Math.min(BOXEL_MAX_ROWS - 1, Math.max(x.e.end, ...x.flown, ...x.routed));
      // A catalogue star's number names no system in the game: never one to fly, unless it was flown or plotted as such.
      const stars = new Set([...(opts.unnamed?.(x.e.b.prefix) ?? [])].filter((n) => !x.flown.has(n) && !x.routed.has(n)));
      const skipped = (x.s.skipped ?? []).filter((n) => n <= end && !x.flown.has(n) && !stars.has(n)).sort((a, b) => a - b);
      const skip = new Set(skipped);
      // A system past the end he confirmed turned up after all (flown, routed): the check was wrong.
      const endKnown = !!x.s.endKnown && end === x.e.end;
      let past = end + 1;
      while (stars.has(past)) past++;
      return {
        ...x,
        end,
        endKnown,
        probe: endKnown || past >= BOXEL_MAX_ROWS ? null : past,
        catalogue: [...stars].filter((n) => n <= end).length,
        skipped,
        open: (n: number) => !x.flown.has(n) && !skip.has(n) && !stars.has(n),
      };
    });
  };

  return {
    list(visited, stats, current, routed) {
      const parsed = items.map((s) => ({ s, e: endOf(s) })).filter((x): x is Parsed => x.e != null);
      const out = whatIsLeft(parsed, visited, routed).map((x) => {
        const { s, end, endKnown, probe, catalogue, skipped, open } = x;
        const { b } = x.e;
        /*
          Next in line (owner, 2026-10-06: "if someone skips the first 10 and wants to scan 10 to 20 first,
          [the lowest unflown] is useless"): the first one still to fly after the system he is in, else
          after the one of it he was in last (owner, 2026-11-01: between two systems of a run it copied
          the one after the highest he had flown, Eembaids EG-Y g286 after g285, not g6 after g5); past
          the end the probe while the end is not known, then again from -0 — the boxel run's own order
          (server/boxelRun.ts), so the screen shows what F6 copies (review 2026-11-05: it showed the wrap).
        */
        const anchor = anchorOf(b.prefix, x.last.n, current);
        let next: number | null = null;
        for (let n = anchor + 1; n <= end && next == null; n++) if (open(n)) next = n;
        next ??= probe;
        for (let n = 0; n <= Math.min(anchor, end) && next == null; n++) if (open(n)) next = n;
        let bodiesScanned = 0;
        let bodiesTotal: number | null = 0;
        let notable = 0;
        for (const { n, addr } of x.addrs) {
          if (n > end || !stats) continue;
          const st = stats(addr);
          bodiesScanned += st.bodies.scanned;
          notable += st.notable;
          bodiesTotal = bodiesTotal != null && st.bodies.total != null ? bodiesTotal + st.bodies.total : null;
        }
        return {
          id: s.id,
          lastSystem: s.lastSystem,
          bodiesScanned,
          bodiesTotal: stats ? bodiesTotal : null,
          notable,
          current: !!current && boxelIndexOf(current, b.prefix) != null,
          run: run === s.id,
          sector: b.sector,
          boxel: b.boxel,
          prefix: b.prefix,
          end,
          addedAt: s.addedAt,
          flown: [...x.flown].filter((n) => n <= end).length,
          skipped,
          routed: [...x.routed].filter((n) => n <= end && !x.flown.has(n)).length,
          endKnown,
          probe: probe == null ? null : `${b.prefix}${probe}`,
          total: end + 1 - catalogue,
          ...(catalogue ? { catalogue } : {}),
          next: next == null ? null : `${b.prefix}${next}`,
          ...(s.shortest ? { shortest: true } : {}),
        };
      });
      // The boxel he is in first; the rest keep their order (newest first).
      return [...out.filter((b) => b.current), ...out.filter((b) => !b.current)];
    },
    add(lastSystem) {
      const name = lastSystem.trim().replace(/\s+/g, " ").slice(0, 80);
      const b = parseBoxel(name);
      if (!b || b.index == null) return null;
      const same = items.find((s) => parseBoxel(s.lastSystem)?.prefix.toLowerCase() === b.prefix.toLowerCase());
      if (same) {
        same.lastSystem = name;
        delete same.endKnown;
        persist();
        return { id: same.id };
      }
      const s: Stored = { id: randomUUID(), lastSystem: name, addedAt: new Date(now()).toISOString() };
      items = [s, ...items];
      persist();
      return { id: s.id };
    },
    remove(id) {
      const before = items.length;
      items = items.filter((s) => s.id !== id);
      if (items.length === before) return false;
      const wasRun = run === id;
      if (wasRun) run = null;
      persist();
      if (wasRun) opts.onRun?.(null);
      return true;
    },
    cutFrom(id, n) {
      const s = items.find((x) => x.id === id);
      const e = s ? endOf(s) : null;
      if (!s || !e || !Number.isInteger(n) || n < 1 || n > e.end) return false;
      s.lastSystem = `${e.b.prefix}${n - 1}`;
      delete s.endKnown;
      if (s.skipped) s.skipped = s.skipped.filter((k) => k < n);
      persist();
      return true;
    },
    confirmEnd(id, n) {
      const s = items.find((x) => x.id === id);
      const e = s ? endOf(s) : null;
      if (!s || !e || !Number.isInteger(n) || n < 0 || n >= BOXEL_MAX_ROWS) return false;
      s.lastSystem = `${e.b.prefix}${n}`;
      s.endKnown = true;
      if (s.skipped) s.skipped = s.skipped.filter((k) => k <= n);
      persist();
      return true;
    },
    autoCopyNext: () => autoCopy,
    setAutoCopyNext(on) {
      autoCopy = on;
      persist();
    },
    runId: () => (run && items.some((s) => s.id === run) ? run : null),
    prefixes: () => items.flatMap((s) => {
      const b = endOf(s)?.b;
      return b ? [b.prefix.toLowerCase()] : [];
    }),
    setRun(id) {
      if (id != null && !items.some((s) => s.id === id)) return false;
      run = id;
      persist();
      opts.onRun?.(id);
      return true;
    },
    remaining(id, visited, routed, current) {
      const s = items.find((x) => x.id === id);
      const e = s ? endOf(s) : null;
      if (!s || !e) return null;
      const { end, endKnown, probe, open, last } = whatIsLeft([{ s, e }], visited, routed)[0]!;
      const todo: number[] = [];
      for (let n = 0; n <= end; n++) if (open(n)) todo.push(n);
      return { prefix: e.b.prefix, todo, end, endKnown, probe, anchor: anchorOf(e.b.prefix, last.n, current), shortest: !!s.shortest };
    },
    setShortest(id, on) {
      const s = items.find((x) => x.id === id);
      if (!s) return false;
      if (on) s.shortest = true;
      else delete s.shortest;
      persist();
      return true;
    },
    setSkipped(id, n, skipped, listedTo = 0) {
      const s = items.find((x) => x.id === id);
      const e = s ? endOf(s) : null;
      if (!s || !e || !Number.isInteger(n) || n < 0 || n > Math.max(e.end, listedTo)) return false;
      const set = new Set(s.skipped ?? []);
      if (skipped) set.add(n);
      else set.delete(n);
      s.skipped = [...set].sort((x, y) => x - y);
      persist();
      return true;
    },
  };
}

/** Where next in line counts from: the system he is in when it is in this boxel, else the last flown (-1). */
function anchorOf(prefix: string, lastFlown: number, current: string | null | undefined): number {
  const here = current ? boxelIndexOf(current, prefix) : null;
  return here ?? lastFlown;
}

/**
 * The system of a boxel he was in last: the latest arrival, else (no times) the last one listed.
 * Not the highest number: a run that started at -285 and went on from -0 counts on from where it is.
 */
function createLastFlown(visitedAt: ((systemAddress: number) => string | null) | undefined) {
  let at = "";
  return {
    n: -1,
    add(n: number, addr: number | null) {
      const t = (addr != null ? visitedAt?.(addr) : null) ?? "";
      if (t < at) return;
      at = t;
      this.n = n;
    },
  };
}

function load(filePath: string | null): { items: Stored[]; autoCopy: boolean; run: string | null } {
  if (!filePath || !existsSync(filePath)) return { items: [], autoCopy: true, run: null };
  try {
    const raw = JSON.parse(readFileSync(filePath, "utf8")) as { items?: Stored[]; autoCopyNext?: boolean; run?: unknown };
    const items = (raw.items ?? [])
      .filter((s) => s && typeof s.id === "string" && typeof s.lastSystem === "string")
      .map((s) => ({
        ...s,
        skipped: Array.isArray(s.skipped) ? s.skipped.filter((n) => Number.isInteger(n) && n >= 0) : undefined,
        endKnown: s.endKnown === true ? true : undefined,
        shortest: s.shortest === true ? true : undefined,
      }));
    return { items, autoCopy: raw.autoCopyNext !== false, run: typeof raw.run === "string" ? raw.run : null };
  } catch {
    // Moved aside, not overwritten by the next save (review 2026-11-10 C6).
    setAsideUnreadable(filePath);
    return { items: [], autoCopy: true, run: null };
  }
}
