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

export function useEngState(rev: number | undefined): { reply: EngReply | null; error: string | null } {
  const [reply, setReply] = useState<EngReply | null>(null);
  const [error, setError] = useState<string | null>(null);
  const asked = useRef(-1);
  useEffect(() => {
    const r = rev ?? 0;
    if (asked.current === r && reply) return;
    asked.current = r;
    let alive = true;
    // A burst of lines (a login) moves the counter many times: ask once it settles.
    const t = window.setTimeout(() => {
      fetch("/api/engineering")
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
        .catch((e: unknown) => alive && setError(e instanceof Error ? e.message : String(e)));
    }, reply ? 600 : 0);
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
  /** The EDSY build it came from (Plan from EDSY): reading the build again replaces its items. */
  plan?: string;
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
 * One line on the list: the same work from the same plan (Fable review K4: two modules to the same grade from
 * different grades are two lines, or the lower one's first grades are never counted).
 */
export function sameItem(a: ListItem, b: ListItem): boolean {
  return sameWork(a, b) && (a.plan ?? "") === (b.plan ?? "");
}

/**
 * Items into a list: equal ones add up; with `plan`, that plan's earlier items go first (a build read again, or "Add
 * what is left" pressed again) and the new ones carry it (Fable review 2026-12-15 G1: "Add what is left" passed a
 * plan its items did not carry, so nothing was replaced and a second press doubled every line).
 */
export function mergeItems(cur: readonly ListItem[], items: readonly ListItem[], plan?: string): ListItem[] {
  let next = plan ? cur.filter((x) => x.plan !== plan) : [...cur];
  const its = plan ? items.map((it) => (it.plan === plan ? it : { ...it, plan })) : items;
  for (const it of its) {
    const i = next.findIndex((x) => sameItem(x, it));
    next = i >= 0 ? next.map((x, k) => (k === i ? { ...x, qty: x.qty + it.qty } : x)) : [...next, it];
  }
  return next;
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
  const put = useCallback((next: ListItem[]) => void sendJson("/api/engineering/list", { items: next }, { method: "PUT" }).catch(() => {}), []);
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
  /** Every line of the same work off the list, whichever plan added it ("On the list ✓ · remove"). */
  const remove = useCallback(
    (it: ListItem) => {
      setItems((cur) => {
        const next = cur.filter((x) => !sameWork(x, it));
        if (writable) put(next);
        return next;
      });
    },
    [writable, put],
  );
  return { items, save, add, addMany, remove, loaded, failed };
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
