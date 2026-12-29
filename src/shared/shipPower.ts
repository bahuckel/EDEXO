/**
 * A ship's power: what its plant gives, what every module draws, and which priorities stay on. The game sheds whole
 * priority groups, the last one first, until the rest fits the plant's output. With the hardpoints in, weapons and the
 * utility mounts that only work deployed (scanners) draw nothing. Draws are the modules' own with their engineering
 * (shipStats.ts moduleAttrs), the figures the game writes to ModulesInfo.json.
 */
import { moduleAttrs, plantOutput, type ShipStatsData, type StatModule } from "./shipStats";

export interface PowerModule extends StatModule {
  /** As the game counts it: 0 is priority 1. */
  priority?: number | null;
}

export interface PowerUse {
  slot: string;
  item: string;
  mw: number;
  /** 1 (kept longest) to 5 (shed first). */
  priority: number;
  on: boolean;
  /** Draws only with the hardpoints out. */
  deployedOnly: boolean;
}

export interface PowerGroup {
  priority: number;
  mw: number;
  /** This priority and every one before it, MW. */
  upTo: number;
  /** It fits the plant's output. */
  runs: boolean;
}

export interface PowerLoad {
  total: number;
  groups: PowerGroup[];
}

export interface ShipPower {
  /** What the plant gives, MW (a Guardian distributor's bonus in it); 0 without a plant the data knows. */
  output: number;
  uses: PowerUse[];
  retracted: PowerLoad;
  deployed: PowerLoad;
}

/** The power plant slot's name in the Loadout. */
export const PLANT_SLOT = "PowerPlant";
export const PRIORITIES = 5;
/** Figures to the kilowatt: an exactly full plant runs everything. */
const SLACK = 0.0005;

const deployedOnly = (slot: string, passive: unknown) => (/^TinyHardpoint/i.test(slot) ? !passive : /Hardpoint\d+$/i.test(slot));

/** The groups a set of draws makes against an output, priority 1 first; the ones without a draw left out. */
export function powerLoad(uses: readonly PowerUse[], output: number): PowerLoad {
  let upTo = 0;
  const groups: PowerGroup[] = [];
  for (let priority = 1; priority <= PRIORITIES; priority++) {
    const mw = uses.reduce((s, u) => (u.priority === priority ? s + u.mw : s), 0);
    if (!mw) continue;
    upTo += mw;
    groups.push({ priority, mw, upTo, runs: upTo <= output + SLACK });
  }
  return { total: upTo, groups };
}

export function shipPower(data: ShipStatsData, modules: readonly PowerModule[]): ShipPower {
  const uses: PowerUse[] = [];
  for (const m of modules) {
    const a = moduleAttrs(data, m);
    if (!a?.pwrdraw) continue;
    uses.push({
      slot: m.slot,
      item: m.item.toLowerCase(),
      mw: a.pwrdraw,
      priority: Math.min(PRIORITIES, Math.max(1, (m.priority ?? 0) + 1)),
      on: m.on !== false,
      deployedOnly: deployedOnly(m.slot, a.passive),
    });
  }
  uses.sort((a, b) => a.priority - b.priority || b.mw - a.mw);
  const output = plantOutput(data, modules);
  const on = uses.filter((u) => u.on);
  return { output, uses, retracted: powerLoad(on.filter((u) => !u.deployedOnly), output), deployed: powerLoad(on, output) };
}
