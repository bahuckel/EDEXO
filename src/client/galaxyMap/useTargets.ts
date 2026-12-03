/*
  The galaxy map's Targets menu (G5): the "worth at least" floor on the engine, the next target and its plan asked of
  the server, skipped targets and stops, and the plan drawn (1.4.4 refactor: moved out of GalaxyMap3D.tsx as it was;
  the menu's state stays in the component).
*/
import { useEffect, useMemo } from "react";
import type { EngineStats, Selection } from "../galaxy3d/GalaxyEngine";
import type { GalaxyNextDTO } from "@shared/types";
import { copyText } from "../copyText";
import { PLAN_COLOUR, PLAN_MARGIN, WORTH_STEPS_M } from "../galaxy3d/mapConstants";
import type { EngineRef, Setter } from "./mapTypes";

/** The Targets menu's floor, actions and plan; returns what the menu and the map's lookups use. */
export function useTargets({
  engine,
  stats,
  worthStep,
  setWorthCount,
  planOn,
  setPlanOn,
  planSize,
  planLoop,
  skipVisited,
  target,
  setTarget,
  setTargetBusy,
  skipped,
  setSkipped,
  setCopied,
  setPlanCopied,
  go,
}: {
  engine: EngineRef;
  stats: EngineStats | null;
  worthStep: number;
  setWorthCount: Setter<number | null>;
  planOn: boolean;
  setPlanOn: Setter<boolean>;
  planSize: number;
  planLoop: boolean;
  skipVisited: boolean;
  target: GalaxyNextDTO | null;
  setTarget: Setter<GalaxyNextDTO | null>;
  setTargetBusy: Setter<boolean>;
  skipped: number[];
  setSkipped: Setter<number[]>;
  setCopied: Setter<boolean>;
  setPlanCopied: Setter<boolean>;
  go: (g: { x: number; y: number; z: number }, distance: number, sel?: Selection) => void;
}) {
  // ------------------------------------------------------------------ G5: worth at least, Next target
  const worthM = WORTH_STEPS_M[worthStep] ?? 0;
  useEffect(() => {
    const e = engine.current;
    if (!e || stats?.phase !== "ready") return;
    setWorthCount(e.setMinValue(worthM * 10)); // million CR → the map's 100 k CR units
  }, [worthM, stats?.phase, engine, setWorthCount]);

  /**
   * Ask for the nearest system worth at least the floor that is not done, fly there, copy its name.
   * With the Plan drawer open, the chain of `plan` stops comes along and the camera frames all of it.
   */
  const nextTarget = async (skip: number[], o: { plan?: number; fly?: boolean; loop?: boolean } = {}) => {
    const plan = o.plan ?? (planOn ? planSize : 0);
    const loop = o.loop ?? planLoop;
    setTargetBusy(true);
    try {
      const q = new URLSearchParams({ min: String(worthM * 10), skipVisited: skipVisited ? "1" : "0" });
      if (skip.length) q.set("exclude", skip.join(","));
      if (plan) q.set("plan", String(plan));
      if (plan && loop) q.set("loop", "1");
      const r = await fetch(`/api/galaxy/next?${q}`);
      const d = r.ok ? ((await r.json()) as GalaxyNextDTO) : null;
      setTarget(d);
      setPlanCopied(false);
      const t = d?.target;
      if (t && o.fly !== false) {
        const stops = d?.plan?.stops ?? [];
        if (stops.length > 1) {
          engine.current?.fitTo([...(d?.from ? [d.from] : []), ...stops], PLAN_MARGIN);
          engine.current?.select({ kind: "index", ordinal: t.ordinal, x: t.x, y: t.y, z: t.z });
        } else {
          go(t, 400, { kind: "index", ordinal: t.ordinal, x: t.x, y: t.y, z: t.z });
        }
      }
      if (t) {
        try {
          await copyText(t.name);
          setCopied(true);
        } catch {
          setCopied(false);
        }
      }
    } finally {
      setTargetBusy(false);
    }
  };
  const skipTarget = () => {
    const t = target?.target;
    if (!t) return;
    const next = [...skipped, t.ordinal];
    setSkipped(next);
    void nextTarget(next);
  };

  // G5.3: the plan — the target and the nearest qualifying system after each stop.
  const plan = planOn ? (target?.plan ?? null) : null;
  const openPlan = () => {
    setPlanOn(true);
    void nextTarget(skipped, { plan: planSize });
  };
  /** Skip one stop of the plan: the chain is asked again from the ship, the camera stays. */
  const skipStop = (ordinal: number) => {
    const next = [...skipped, ordinal];
    setSkipped(next);
    void nextTarget(next, { fly: false });
  };
  const planStops = useMemo(
    () => new Map((plan?.stops ?? []).map((s, i) => [String(s.ordinal), { ...s, n: i + 1 }])),
    [plan],
  );
  useEffect(() => {
    const e = engine.current;
    if (!e) return;
    const stops = plan?.stops ?? [];
    e.setPlan(
      stops.map((s, i) => ({ x: s.x, y: s.y, z: s.z, label: String(i + 1) })),
      target?.from ?? null,
      !!plan?.loop,
    );
    e.setMarkers(
      "plan",
      stops.map((s) => ({ id: String(s.ordinal), x: s.x, y: s.y, z: s.z, color: PLAN_COLOUR, size: 9 })),
      5,
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps -- target.from travels with the plan
  }, [plan]);
  return { worthM, nextTarget, skipTarget, plan, openPlan, skipStop, planStops };
}
