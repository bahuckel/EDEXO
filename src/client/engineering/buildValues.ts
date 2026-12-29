/**
 * A build's values made whole. An export may leave out what the engineering changed: Coriolis lists only the values the
 * blueprint changes, not one that the experimental alone does (the mass, with Stripped Down on thrusters), and has none
 * at all for some modules. Read as they stand, such a value is the stock module's. What is missing is worked out from
 * the blueprint, grade, roll and experimental (shared/engineeringMath.ts); what the export says is kept.
 */
import { useEffect, useState } from "react";
import { engineeredModifiers } from "@shared/engineeringMath";
import type { EngModifier } from "@shared/engineeringState";
import type { ShipStatsData } from "@shared/shipStats";
import type { EngData } from "./engData";

/** The ships' and modules' base values (data/engineering/shipstats.json), fetched once; null while away or missing. */
let statsOnce: Promise<ShipStatsData | null> | null = null;
function loadShipStats(): Promise<ShipStatsData | null> {
  statsOnce ??= fetch("/api/engineering/shipstats")
    .then((r) => (r.ok ? (r.json() as Promise<ShipStatsData>) : null))
    .catch(() => null)
    .then((d) => {
      if (d?.modules && d.armour) return d;
      statsOnce = null; // no answer, or not the tables: asked again next time
      return null;
    });
  return statsOnce;
}

/** The base values, asked for once `wanted`. */
export function useShipStatsData(wanted = true): ShipStatsData | null {
  const [d, setD] = useState<ShipStatsData | null>(null);
  useEffect(() => {
    if (!wanted) return;
    let live = true;
    void loadShipStats().then((x) => {
      if (live) setD(x);
    });
    return () => {
      live = false;
    };
  }, [wanted]);
  return d;
}

export interface Engineered {
  item: string;
  engineering: { blueprint: string; level: number; quality: number; effect: string | null; modifiers: EngModifier[] } | null;
}

/**
 * The modules with the values their engineering lacks. `fromGame`: the game's own Loadout, which lists every value it
 * changed, so only a module without any gets them.
 */
export function withValues<M extends Engineered>(data: EngData, stats: ShipStatsData | null, modules: readonly M[], fromGame: boolean): M[] {
  return modules.map((m) => {
    const e = m.engineering;
    if (!stats || !e || (fromGame && e.modifiers.length)) return m;
    const has = new Set(e.modifiers.map((x) => x.label));
    const missing = engineeredModifiers(stats, data, m.item, { blueprint: e.blueprint, level: e.level, quality: e.quality, effect: e.effect }).filter((x) => !has.has(x.label));
    return missing.length ? { ...m, engineering: { ...e, modifiers: [...e.modifiers, ...missing] } } : m;
  });
}
