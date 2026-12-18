/**
 * EDEXO Trader's state: the ship and the commander's own runs (/api/trader/state), the limits he set (remembered), where
 * a search starts (where he is, or a system he picked), the answer, its order and the open card.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { usePersistedState } from "../usePersistedState";
import { isLimits, sortRoutes, traderQuery } from "./traderFormat";
import { NO_LIMITS, type TradeAnswer, type TradeFrom, type TradeLimits, type TradeSort, type TraderState, type TraderTab } from "./traderTypes";

const SORTS: TradeSort[] = ["profit", "perHour", "perTon", "nearest", "hop"];
const isSort = (v: unknown): v is TradeSort => SORTS.includes(v as TradeSort);
const isTab = (v: unknown): v is TraderTab => v === "round" || v === "single" || v === "runs";
const isFrom = (v: unknown): v is TradeFrom | null =>
  v === null ||
  (!!v &&
    typeof v === "object" &&
    typeof (v as TradeFrom).name === "string" &&
    ["x", "y", "z"].every((k) => typeof (v as Record<string, unknown>)[k] === "number"));

export function useTrader(currentSystem: string | null) {
  const [limits, setLimits] = usePersistedState<TradeLimits>("edexo.trader.limits", NO_LIMITS, (v): v is TradeLimits => isLimits(v, NO_LIMITS));
  const [tab, setTab] = usePersistedState<TraderTab>("edexo.trader.tab", "round", isTab);
  const [sort, setSort] = usePersistedState<TradeSort>("edexo.trader.sort", "profit", isSort);
  const [from, setFrom] = usePersistedState<TradeFrom | null>("edexo.trader.from", null, isFrom);
  const [state, setState] = useState<TraderState | null>(null);
  const [answer, setAnswer] = useState<TradeAnswer | null>(null);
  /** Where the shown answer was asked from: a picked system's name, or the system he was in. */
  const [answerFrom, setAnswerFrom] = useState<string | null>(null);
  /** The limits the shown answer was searched with (the line under the count says these, not ones changed since). */
  const [answerLimits, setAnswerLimits] = useState<TradeLimits | null>(null);
  const [error, setError] = useState<string | null>(null);
  /** /api/trader/state failed: Your runs says so instead of "Reading your journals…" for ever. */
  const [stateError, setStateError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [openKey, setOpenKey] = useState<string | null>(null);
  const seq = useRef(0);

  const loadState = useCallback(async (): Promise<TraderState | null> => {
    try {
      const r = await fetch("/api/trader/state", { cache: "no-store" });
      if (!r.ok) {
        const j = (await r.json().catch(() => null)) as { error?: string } | null;
        setStateError(j?.error || `Your journals could not be read (${r.status}).`);
        return null;
      }
      const st = (await r.json()) as TraderState;
      setState(st);
      setStateError(null);
      return st;
    } catch (e) {
      setStateError(e instanceof Error ? e.message : String(e));
      return null;
    }
  }, []);

  const search = useCallback(
    async (l: TradeLimits = limits, f: TradeFrom | null = from) => {
      const mine = ++seq.current;
      setBusy(true);
      setError(null);
      try {
        const r = await fetch(`/api/trader/routes?${traderQuery(l, f)}`, { cache: "no-store" });
        const j = (await r.json()) as TradeAnswer & { error?: string };
        if (mine !== seq.current) return;
        if (!r.ok) throw new Error(j.error || `The search failed (${r.status}).`);
        setAnswer(j);
        setAnswerLimits(l);
        setAnswerFrom(f ? f.name : (j.fromSystem ?? currentSystem));
        setOpenKey(null);
      } catch (e) {
        if (mine === seq.current) setError(e instanceof Error ? e.message : String(e));
      } finally {
        if (mine === seq.current) setBusy(false);
      }
    },
    [limits, from, currentSystem],
  );

  /*
    On opening: the ship, the pace and the runs, then the first search with the remembered limits (unless the ship
    carries no cargo and no hold is set: the window asks for one). Later searches on Search: a search is a question of
    the moment. After a jump the ship, pace and runs again (each journal file is read once while it is unchanged).
  */
  const searchNow = useRef(search);
  searchNow.current = search;
  const limitsNow = useRef(limits);
  limitsNow.current = limits;
  const opened = useRef(false);
  /** The first search failed for want of a position: the first jump asks again (it said "jump once"). */
  const errorNow = useRef(error);
  errorNow.current = error;
  useEffect(() => {
    void loadState().then((st) => {
      if (opened.current) {
        if (errorNow.current?.startsWith("No position yet")) void searchNow.current();
        return;
      }
      opened.current = true;
      if (!limitsNow.current.cargo && st?.ship.cargoT === 0) return;
      void searchNow.current();
    });
  }, [currentSystem, loadState]);

  const rows = useMemo(() => {
    const list = tab === "single" ? (answer?.routes ?? []) : (answer?.round ?? []);
    return sortRoutes(list, sort);
  }, [answer, tab, sort]);

  /** His ship carries no cargo and he set no hold: ask for one instead of searching. */
  const needHold = !limits.cargo && state?.ship.cargoT === 0 && !answer;
  /** He moved since the answer was asked from where he was. */
  const moved = !from && !!answer && !!currentSystem && !!answerFrom && answerFrom !== currentSystem;

  return {
    limits,
    setLimits,
    tab,
    setTab,
    sort,
    setSort,
    from,
    setFrom,
    state,
    answer,
    answerFrom,
    answerLimits,
    error,
    stateError,
    busy,
    rows,
    moved,
    needHold,
    openKey,
    setOpenKey,
    search,
    reloadState: loadState,
  };
}

export type TraderModel = ReturnType<typeof useTrader>;
