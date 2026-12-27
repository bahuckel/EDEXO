/**
 * The header System card's chips under the system name, chosen and ordered by the commander (plan-1.4.6 §91, owner
 * 2026-12-10: "a small gear icon on the top right corner, it allows the user to choose what is displayed under the
 * system name ... It should also have the same options as the HUD ones ... selectable and with a custom order for
 * all, including adding them in a second row").
 *
 * Kept in the user settings (server/userPrefsFile.ts), so every window and browser tab shows the same card. The
 * default is the row the card always had, so nobody's header changes until they open the gear. "Spansh · date" is not
 * here: it says where a looked-up system's data came from and stays automatic.
 */

export const SYSTEM_CARD_CHIPS = ["kind", "region", "metal", "honk", "first", "nebula", "age", "bodies", "birthMass", "biology", "worlds"] as const;
export type SystemCardChip = (typeof SYSTEM_CARD_CHIPS)[number];
/** Where the second row starts, as an item of the order (moved up and down like a chip). */
export const SYSTEM_CARD_ROW_BREAK = "row2";
export type SystemCardSlot = SystemCardChip | typeof SYSTEM_CARD_ROW_BREAK;

export interface SystemCardChipsPrefs {
  /** Every chip once and the row break once, in the commander's order. */
  order: SystemCardSlot[];
  /** The chips switched off. */
  off: SystemCardChip[];
}

export const SYSTEM_CARD_CHIP_LABEL: Record<SystemCardChip, string> = {
  kind: "Populated / Colony / Empty",
  region: "Region",
  metal: "Metallicity",
  honk: "Honk: yes / no",
  first: "First discovery",
  age: "Age",
  bodies: "Bodies",
  birthMass: "Birth mass",
  nebula: "Planetary nebula",
  biology: "Chance of biology",
  worlds: "Chance of ELW, WW, AW",
};

export const SYSTEM_CARD_CHIP_HINT: Record<SystemCardChip, string> = {
  kind: "Who lives here, and whether a first footfall can pay ×5",
  region: "The galactic region",
  metal: "The boxel's metallicity: your scans, else the shipped data",
  honk: "Whether you have honked this system",
  first: "Shown when you were the first to discover the system",
  age: "Your scan of the arrival star, else other commanders' data, else the system's dice",
  bodies: "Your discovery scan's count, else other commanders' data, else what systems like it hold: ≈ 16 · 28 % none is 16 bodies where there are planets, and 28 % have none",
  birthMass: "The arrival star's mass at birth, from the system's dice",
  nebula: "Shown for a planetary nebula on EDAstro's list, or the chance of one when its young dead arrival star's age is known",
  biology: "How often a system like it holds biology: by its main star, metallicity and dice, and the honk's counts; while you scan, the bodies left. Stratum Tectonicas is named beside it from 10 %. Gone once some is found or every body is scanned",
  worlds: "How often a system like it holds an Earth-like, water or ammonia world, the same way",
};

/**
 * The card as it always was: the five chips on one row; the HUD's five switched on in the gear, under them. The
 * planetary nebula chip (owner 2026-12-11) is on: it shows only in a system that has one or may have one.
 */
export const DEFAULT_SYSTEM_CARD_CHIPS: SystemCardChipsPrefs = {
  order: ["kind", "region", "metal", "honk", "first", "nebula", SYSTEM_CARD_ROW_BREAK, "age", "bodies", "birthMass", "biology", "worlds"],
  off: ["age", "bodies", "birthMass", "biology", "worlds"],
};

const isChip = (v: unknown): v is SystemCardChip => typeof v === "string" && (SYSTEM_CARD_CHIPS as readonly string[]).includes(v);

/**
 * Whatever was saved, as a whole order: unknown names dropped, duplicates dropped, the row break kept once; a chip a
 * later version adds goes where the default has it and is off unless the default shows it.
 */
export function sanitizeSystemCardChips(raw: unknown): SystemCardChipsPrefs {
  const r = raw && typeof raw === "object" ? (raw as { order?: unknown; off?: unknown }) : {};
  const seen = new Set<string>();
  const order: SystemCardSlot[] = [];
  for (const v of Array.isArray(r.order) ? r.order : []) {
    if ((isChip(v) || v === SYSTEM_CARD_ROW_BREAK) && !seen.has(v)) {
      seen.add(v);
      order.push(v);
    }
  }
  const missing = DEFAULT_SYSTEM_CARD_CHIPS.order.filter((v) => !seen.has(v));
  if (order.length === 0) order.push(...DEFAULT_SYSTEM_CARD_CHIPS.order);
  else
    for (const v of missing) {
      // Before the slot it follows in the default, else at the end.
      const at = DEFAULT_SYSTEM_CARD_CHIPS.order.indexOf(v);
      const after = DEFAULT_SYSTEM_CARD_CHIPS.order.slice(0, at).reverse().find((x) => order.includes(x));
      order.splice(after ? order.indexOf(after) + 1 : order.length, 0, v);
    }
  const savedOff = Array.isArray(r.off) ? r.off.filter(isChip) : null;
  const newOnes = missing.filter(isChip).filter((v) => DEFAULT_SYSTEM_CARD_CHIPS.off.includes(v));
  const off = savedOff && Array.isArray(r.order) && r.order.length ? [...new Set([...savedOff, ...newOnes])] : [...DEFAULT_SYSTEM_CARD_CHIPS.off];
  return { order, off: SYSTEM_CARD_CHIPS.filter((c) => off.includes(c)) };
}

/** The two rows to draw: the chips switched on, either side of the row break. */
export function systemCardRows(p: SystemCardChipsPrefs | null | undefined): [SystemCardChip[], SystemCardChip[]] {
  const s = p ?? DEFAULT_SYSTEM_CARD_CHIPS;
  const off = new Set(s.off);
  const cut = s.order.indexOf(SYSTEM_CARD_ROW_BREAK);
  const on = (xs: SystemCardSlot[]) => xs.filter((x): x is SystemCardChip => x !== SYSTEM_CARD_ROW_BREAK && !off.has(x));
  return cut < 0 ? [on(s.order), []] : [on(s.order.slice(0, cut)), on(s.order.slice(cut + 1))];
}

/** One slot moved one place up (-1) or down (+1); the chooser's arrows. */
export function moveSystemCardSlot(p: SystemCardChipsPrefs, slot: SystemCardSlot, dir: -1 | 1): SystemCardChipsPrefs {
  const i = p.order.indexOf(slot);
  const j = i + dir;
  if (i < 0 || j < 0 || j >= p.order.length) return p;
  const order = p.order.slice();
  [order[i], order[j]] = [order[j]!, order[i]!];
  return { ...p, order };
}

export function toggleSystemCardChip(p: SystemCardChipsPrefs, chip: SystemCardChip, on: boolean): SystemCardChipsPrefs {
  const off = new Set(p.off);
  if (on) off.delete(chip);
  else off.add(chip);
  return { ...p, off: SYSTEM_CARD_CHIPS.filter((c) => off.has(c)) };
}
