/**
 * The Engineering tab's fetches: the data once per window (it is the same for everyone), the commander's state again
 * whenever the snapshot's `engineeringRev` moves, and the shopping list (saved on the PC).
 */
import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import type { EngData, EngReply } from "./engData";
import { sendJson } from "../http";

let dataOnce: Promise<EngData> | null = null;
function loadData(): Promise<EngData> {
  dataOnce ??= fetch("/api/engineering/data")
    .then(async (r) => {
      if (!r.ok) throw new Error(`Engineering data (${r.status})`);
      return (await r.json()) as EngData;
    })
    .catch((e) => {
      dataOnce = null;
      throw e;
    });
  return dataOnce;
}

export function useEngData(): { data: EngData | null; error: string | null } {
  const [data, setData] = useState<EngData | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    loadData()
      .then((d) => alive && setData(d))
      .catch((e: unknown) => alive && setError(e instanceof Error ? e.message : String(e)));
    return () => {
      alive = false;
    };
  }, []);
  return { data, error };
}

/** How long after a failed look at the commander's state the next one is. */
const ASK_AGAIN_MS = 5000;

/** `error` is the last look's; the `reply` before it stays, a little behind until a look succeeds again. */
export function useEngState(rev: number | undefined): { reply: EngReply | null; error: string | null } {
  const [reply, setReply] = useState<EngReply | null>(null);
  const [error, setError] = useState<string | null>(null);
  const asked = useRef(-1);
  useEffect(() => {
    const r = rev ?? 0;
    if (asked.current === r && reply) return;
    asked.current = r;
    let alive = true;
    let t = 0;
    const ask = () =>
      void fetch("/api/engineering")
        .then(async (res) => {
          if (!res.ok) throw new Error(`Engineering (${res.status})`);
          return (await res.json()) as EngReply;
        })
        .then((j) => {
          if (alive) {
            setReply(j);
            setError(null);
          }
        })
        .catch((e: unknown) => {
          if (!alive) return;
          setError(e instanceof Error ? e.message : String(e));
          // The counter may not move again for a long time.
          t = window.setTimeout(ask, ASK_AGAIN_MS);
        });
    // A burst of lines (a login) moves the counter many times: ask once it settles.
    t = window.setTimeout(ask, reply ? 600 : 0);
    return () => {
      alive = false;
      window.clearTimeout(t);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- asked again on the counter only
  }, [rev]);
  return { reply, error };
}

export interface ListItem {
  kind: "blueprint" | "effect" | "synthesis" | "broker" | "onfoot";
  ref: string;
  mtype?: string;
  from?: number;
  to?: number;
  /** How far grade `from` is done (0–1), from a fitted module: the rest of it is counted. */
  quality?: number;
  qty: number;
  label: string;
  /** The EDSY build it came from (Paste an EDSY build): reading the build again replaces its items. */
  plan?: string;
  /**
   * The fitted module a blueprint or effect line is for (owner 2026-12-15, "engineering included for 1.4.7"; Fable
   * review 2026-12-15, by the reader): the ship's id, the slot and the module in it. Such a line is that module's: its
   * grades are counted from the module as it is when the list is totalled (listLines.ts), so it shrinks as rolls land
   * and goes when done, and one ship and slot is one line (adding again replaces it). Lines without them (a type picked
   * in "Every module type", a build for another ship, a list saved before 1.4.7) count as they were added.
   */
  ship?: number;
  slot?: string;
  item?: string;
}

/** The module a line is for ("<ship>|<slot>"), or null when it is not tied to one. */
export function moduleKey(it: ListItem): string | null {
  return it.ship != null && it.slot ? `${it.ship}|${it.slot}` : null;
}

/** The same work: the same thing from the same start to the same end, whichever plan added it. */
export function sameWork(a: ListItem, b: ListItem): boolean {
  return (
    a.kind === b.kind &&
    a.ref === b.ref &&
    (a.mtype ?? "") === (b.mtype ?? "") &&
    (a.from ?? 0) === (b.from ?? 0) &&
    (a.to ?? 0) === (b.to ?? 0) &&
    // The PC keeps quality to three decimals.
    Math.abs((a.quality ?? 1) - (b.quality ?? 1)) < 0.0015
  );
}

/**
 * One line on the list. A module's line: the same kind on the same ship and slot, whatever its grades (a module holds
 * one blueprint and one experimental effect, so a new one takes the old one's place; owner 2026-12-15). Any other line:
 * the same work from the same plan (Fable review K4: two modules to the same grade from different grades are two lines,
 * or the lower one's first grades are never counted).
 */
export function sameItem(a: ListItem, b: ListItem): boolean {
  const ka = moduleKey(a);
  const kb = moduleKey(b);
  if (ka || kb) return ka === kb && a.kind === b.kind;
  return sameWork(a, b) && (a.plan ?? "") === (b.plan ?? "");
}

/**
 * On the list as a button asks it: for a module, its own line with the same blueprint (or effect), grade and module;
 * for an item not tied to a module, a line of the same work that is not tied to one either (Fable review 2026-12-15, by
 * the reader: with four shield boosters, adding one marked all four "On the list ✓").
 */
export function onList(items: readonly ListItem[], it: ListItem): boolean {
  if (!moduleKey(it)) return items.some((x) => !moduleKey(x) && sameWork(x, it));
  return items.some((x) => sameItem(x, it) && x.ref === it.ref && (x.to ?? 0) === (it.to ?? 0) && (!x.item || !it.item || x.item === it.item));
}

/** The module's line an item would take the place of (another blueprint, grade, effect or module in the slot); else null. */
export function lineReplaced(items: readonly ListItem[], it: ListItem): ListItem | null {
  if (!moduleKey(it) || onList(items, it)) return null;
  return items.find((x) => sameItem(x, it)) ?? null;
}

/**
 * Items into a list: with `plan`, that plan's earlier items go first (a build read again, or "Add what is left" pressed
 * again) and the new ones carry it (Fable review 2026-12-15 G1: "Add what is left" passed a plan its items did not
 * carry, so nothing was replaced and a second press doubled every line). A module's item replaces that module's line in
 * place; other equal items add up.
 *
 * A module's item with no line of its own yet takes the place of one time of a line of the same work not tied to a
 * module (a list saved before 1.4.7, or a type picked in "Every module type"): that line was this module's, or one of
 * several alike, and counting both would count the module twice. The total stays what it was.
 */
export function mergeItems(cur: readonly ListItem[], items: readonly ListItem[], plan?: string): ListItem[] {
  let next = plan ? cur.filter((x) => x.plan !== plan) : [...cur];
  const its = plan ? items.map((it) => (it.plan === plan ? it : { ...it, plan })) : items;
  for (const it of its) {
    const i = next.findIndex((x) => sameItem(x, it));
    if (moduleKey(it)) {
      if (i >= 0) {
        next = next.map((x, k) => (k === i ? it : x));
        continue;
      }
      const j = next.findIndex((x) => !moduleKey(x) && sameWork(x, it));
      if (j >= 0) next = next[j]!.qty > 1 ? next.map((x, k) => (k === j ? { ...x, qty: x.qty - 1 } : x)) : next.filter((_, k) => k !== j);
      next = [...next, it];
      continue;
    }
    next = i >= 0 ? next.map((x, k) => (k === i ? { ...x, qty: x.qty + it.qty } : x)) : [...next, it];
  }
  return next;
}

/**
 * "On the list ✓ · remove": a module's item takes off that module's line only (the other boosters keep theirs); an item
 * not tied to a module takes off every line of the same work not tied to one, whichever plan added it.
 */
export function removeItem(cur: readonly ListItem[], it: ListItem): ListItem[] {
  return cur.filter((x) => !(moduleKey(it) ? sameItem(x, it) : !moduleKey(x) && sameWork(x, it)));
}

/** How long the list waits before it asks the PC a second time after a failed read. */
export const LIST_RETRY_MS = 2000;

export function useShoppingList(canSave: boolean) {
  const [items, setItems] = useState<ListItem[]>([]);
  // Saved only once the list on the PC was read: a failed read must not let the next "+ List" write a one-item list
  // over the file (Fable review 2026-12-13). Until it is read nothing can be added (the screen passes `loaded` on as
  // canSave): adds kept in memory looked saved and were gone at the next open (Fable review R3, 2026-12-15). One
  // retry; then `failed` says so.
  const [loaded, setLoaded] = useState(false);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let alive = true;
    let retry: number | undefined;
    const read = (left: number) =>
      fetch("/api/engineering/list")
        .then(async (r) => {
          if (!r.ok) throw new Error(String(r.status));
          return (await r.json()) as { items?: ListItem[] };
        })
        .then((j) => {
          if (!alive) return;
          setItems(Array.isArray(j.items) ? j.items : []);
          setLoaded(true);
        })
        .catch(() => {
          if (!alive) return;
          if (left > 0) retry = window.setTimeout(() => void read(left - 1), LIST_RETRY_MS);
          else setFailed(true);
        });
    void read(1);
    return () => {
      alive = false;
      window.clearTimeout(retry);
    };
  }, []);
  const writable = canSave && loaded;
  /*
    One save at a time, the newest list last: two on their way at once could land in either order. A save that failed
    is said on the screen (`saveFailed`), which offers `saveAgain`; the next change saves the whole list too.
  */
  const [saveFailed, setSaveFailed] = useState(false);
  const waiting = useRef<ListItem[] | null>(null);
  const saving = useRef(false);
  const put = useCallback((next: ListItem[]) => {
    waiting.current = next;
    if (saving.current) return;
    saving.current = true;
    void (async () => {
      let ok = true;
      while (waiting.current) {
        const list = waiting.current;
        waiting.current = null;
        ok = await sendJson("/api/engineering/list", { items: list }, { method: "PUT" }).then(
          (r) => r.ok,
          () => false,
        );
      }
      saving.current = false;
      setSaveFailed(!ok);
    })();
  }, []);
  const saveAgain = useCallback(() => put(items), [put, items]);
  const save = useCallback(
    (next: ListItem[]) => {
      setItems(next);
      if (writable) put(next);
    },
    [writable, put],
  );
  const add = useCallback(
    (it: ListItem) => {
      setItems((cur) => {
        const next = mergeItems(cur, [it]);
        if (writable) put(next);
        return next;
      });
    },
    [writable, put],
  );
  /** A plan from EDSY: its earlier items replaced, one save, so no earlier request can land after the last. */
  const addMany = useCallback(
    (its: readonly ListItem[], plan?: string) => {
      setItems((cur) => {
        const next = mergeItems(cur, its, plan);
        if (writable) put(next);
        return next;
      });
    },
    [writable, put],
  );
  /** "On the list ✓ · remove" (removeItem). */
  const remove = useCallback(
    (it: ListItem) => {
      setItems((cur) => {
        const next = removeItem(cur, it);
        if (writable) put(next);
        return next;
      });
    },
    [writable, put],
  );
  return { items, save, add, addMany, remove, loaded, failed, saveFailed, saveAgain };
}

/** Why the list cannot be changed here, in words for a disabled button's title; null when it can. */
export function listNoSaveWhy(thisPc: boolean, list: { loaded: boolean; failed: boolean }): string | null {
  if (!thisPc) return "The shopping list is kept on the PC";
  if (list.failed) return "The shopping list on this PC could not be read: nothing can be added until it is (open the tab again)";
  if (!list.loaded) return "Reading the shopping list…";
  return null;
}

/**
 * The shopping list for every view's "Add to shopping list" (Fable review E6: a button that says afterwards that the
 * thing is on the list, and takes it off again). `canSave`: on this PC and the list read; `why` says why not.
 */
export interface ListApi {
  items: readonly ListItem[];
  canSave: boolean;
  why?: string | null;
  add: (it: ListItem) => void;
  remove: (it: ListItem) => void;
}
export const ListContext = createContext<ListApi | null>(null);
export const useListApi = (): ListApi | null => useContext(ListContext);
