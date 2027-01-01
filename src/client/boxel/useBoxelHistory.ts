/**
 * The Boxels screen's History paging (Boxel.tsx): every boxel flown through, read a page at a time from the
 * server, page one again after a jump, a save or a search, and the next page when the list's end comes into view.
 * The state it pages into stays in the screen, where it is declared; this holds the reading and its effects.
 */
import { useCallback, useEffect, useRef, type Dispatch, type RefObject, type SetStateAction } from "react";
import type { PreviousBoxelDTO, SavedBoxelDTO } from "@shared/boxel";
import { PREV_PAGE } from "./boxelLabels";

/** After a next page that failed. */
const RETRY_MS = 5_000;

export function useBoxelHistory({
  showPrevious,
  sideQuery,
  prevDays,
  previous,
  setPrevious,
  prevTotal,
  setPrevTotal,
  prevLoading,
  setPrevLoading,
  prevGen,
  prevMore,
  inFront,
  inFrontNow,
  saved,
  currentSystem,
}: {
  showPrevious: boolean;
  sideQuery: string;
  prevDays: number;
  previous: PreviousBoxelDTO[] | null;
  setPrevious: Dispatch<SetStateAction<PreviousBoxelDTO[] | null>>;
  prevTotal: number | null;
  setPrevTotal: (n: number | null) => void;
  prevLoading: boolean;
  setPrevLoading: (on: boolean) => void;
  prevGen: RefObject<number>;
  prevMore: RefObject<HTMLDivElement | null>;
  inFront: boolean;
  inFrontNow: RefObject<boolean>;
  saved: SavedBoxelDTO[] | null;
  currentSystem: string | null;
}): { loadPrevious: (reset: boolean) => void; prevHasMore: boolean } {
  /*
    History (owner, 2026-10-05; paged 2026-10-06: "go through the journal log from newest to oldest …
    a loading circle appears and moves down as older systems are loaded"): every boxel flown through,
    newest first, a page at a time — the first when the tab opens (and after each jump, save or search),
    the next when the list is scrolled to its end. The search runs on the server, over all of them.
  */
  const prevQuery = showPrevious ? sideQuery.trim() : "";
  const loadPrevious = useCallback(
    (reset: boolean) => {
      const gen = reset ? ++prevGen.current : prevGen.current;
      const offset = reset ? 0 : (previousRef.current?.length ?? 0);
      setPrevLoading(true);
      const q = new URLSearchParams({
        days: String(prevDays),
        offset: String(offset),
        limit: String(PREV_PAGE),
      });
      if (prevQuery) q.set("q", prevQuery);
      void fetch(`/api/boxels/previous?${q}`)
        .then((r) => r.json() as Promise<{ items?: PreviousBoxelDTO[]; total?: number }>)
        .then((j) => {
          if (gen !== prevGen.current) return;
          // Scrolling asks too, so one page can be asked for twice at once: the second answer adds nothing.
          setPrevious((had) => (reset ? (j.items ?? []) : (had?.length ?? 0) === offset ? [...(had ?? []), ...(j.items ?? [])] : had));
          setPrevTotal(j.total ?? null);
        })
        .catch(async () => {
          if (gen !== prevGen.current) return;
          if (reset) setPrevious([]);
          // The list's end stays in view, and asks again as soon as this is done: a wait first.
          else await new Promise((r) => setTimeout(r, RETRY_MS));
        })
        .finally(() => gen === prevGen.current && setPrevLoading(false));
    },
    // The setters and refs hold still; the range and the search are what make a new reader.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [prevDays, prevQuery],
  );
  const previousRef = useRef<PreviousBoxelDTO[] | null>(null);
  previousRef.current = previous;
  /*
    Page one again after a jump or a save, not after a scan (F4: a scan re-read the saved list, a new object, and
    scrolled History back to the top), and only in front.
  */
  const savedIdsKey = saved ? saved.map((b) => b.id).join(",") : "";
  const historyStale = useRef(false);
  useEffect(() => {
    if (!showPrevious) return;
    if (!inFrontNow.current) {
      historyStale.current = true;
      return;
    }
    const t = window.setTimeout(() => loadPrevious(true), prevQuery ? 200 : 0);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- inFrontNow is a ref, read as the effect runs
  }, [showPrevious, loadPrevious, prevQuery, savedIdsKey, currentSystem]);
  // Back in front after a jump or a save behind the other tabs: page one once; nothing moved, the list stays.
  useEffect(() => {
    if (!inFront || !showPrevious || !historyStale.current) return;
    historyStale.current = false;
    loadPrevious(true);
  }, [inFront, showPrevious, loadPrevious]);
  // The end of the list in view: the next page.
  const prevHasMore = previous != null && prevTotal != null && previous.length < prevTotal;
  useEffect(() => {
    const el = prevMore.current;
    if (!el || !prevHasMore || prevLoading) return;
    const io = new IntersectionObserver((e) => {
      if (e.some((x) => x.isIntersecting)) loadPrevious(false);
    });
    io.observe(el);
    return () => io.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- prevMore is a ref; `previous` re-checks it after a page
  }, [prevHasMore, prevLoading, loadPrevious, previous]);
  return { loadPrevious, prevHasMore };
}
