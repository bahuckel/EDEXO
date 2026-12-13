/**
 * The Engineering tab's fetches: the data once per window (it is the same for everyone), the commander's state again
 * whenever the snapshot's `engineeringRev` moves, and the shopping list (saved on the PC).
 */
import { useCallback, useEffect, useRef, useState } from "react";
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
}

export function sameItem(a: ListItem, b: ListItem): boolean {
  return a.kind === b.kind && a.ref === b.ref && (a.mtype ?? "") === (b.mtype ?? "") && (a.to ?? 0) === (b.to ?? 0);
}

export function useShoppingList(canSave: boolean) {
  const [items, setItems] = useState<ListItem[]>([]);
  useEffect(() => {
    let alive = true;
    fetch("/api/engineering/list")
      .then((r) => r.json() as Promise<{ items?: ListItem[] }>)
      .then((j) => alive && setItems(Array.isArray(j.items) ? j.items : []))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);
  const save = useCallback(
    (next: ListItem[]) => {
      setItems(next);
      if (canSave) void sendJson("/api/engineering/list", { items: next }, { method: "PUT" }).catch(() => {});
    },
    [canSave],
  );
  const add = useCallback(
    (it: ListItem) => {
      setItems((cur) => {
        const i = cur.findIndex((x) => sameItem(x, it));
        const next = i >= 0 ? cur.map((x, k) => (k === i ? { ...x, qty: x.qty + it.qty } : x)) : [...cur, it];
        if (canSave) void sendJson("/api/engineering/list", { items: next }, { method: "PUT" }).catch(() => {});
        return next;
      });
    },
    [canSave],
  );
  /** Several at once (a plan from EDSY): one save, so no earlier request can land after the last. */
  const addMany = useCallback(
    (its: readonly ListItem[]) => {
      setItems((cur) => {
        let next = cur;
        for (const it of its) {
          const i = next.findIndex((x) => sameItem(x, it));
          next = i >= 0 ? next.map((x, k) => (k === i ? { ...x, qty: x.qty + it.qty } : x)) : [...next, it];
        }
        if (canSave) void sendJson("/api/engineering/list", { items: next }, { method: "PUT" }).catch(() => {});
        return next;
      });
    },
    [canSave],
  );
  return { items, save, add, addMany };
}
