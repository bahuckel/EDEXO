/**
 * Helium-rich gas giants by the boxel's helium (owner 2026-12-01: "build the helium mark";
 * docs/research-edastro-01122026.md item 1). A gas giant's atmosphere is hydrogen and helium, and the helium share is
 * the boxel's: every gas giant of a system reads the same, and the boxel explains 94-97 % of it (the sector 15 %, the
 * mass code 2.5 %). A system has a helium-rich gas giant only where that share is high: EDAstro's 46.6 million gas
 * giants (CC BY-NC-SA 3.0, CMDR Orvidius), the chance a system with a gas giant has a helium-rich one, by the helium
 * the boxel's other systems read — the same on both halves of the boxels
 * (docs/perf/procgen-sample-01122026/helium_curve.py). One system read (a single gas giant scan) tells it a little
 * less sharply than several.
 */

/** From this helium share (%) the boxel is worth a mark: 4 % and more of its systems with a gas giant have one. */
export const HELIUM_RICH_FROM = 29.5;

/** [helium from, share], by the mean of two or more systems; the last band holds on. */
const SEVERAL: readonly (readonly [number, number])[] = [
  [29.5, 0.04],
  [30, 0.14],
  [30.5, 0.3],
  [31, 0.44],
  [31.5, 0.58],
  [32, 0.77],
  [32.5, 0.83],
  [33, 0.9],
];
/** The same from one system read. */
const ONE: readonly (readonly [number, number])[] = [
  [29.5, 0.07],
  [30, 0.17],
  [30.5, 0.32],
  [31, 0.47],
  [31.5, 0.64],
  [32, 0.71],
  [32.5, 0.76],
  [33, 0.82],
  [33.5, 0.85],
  [34, 0.89],
  [35, 0.92],
];

/**
 * The chance a system with a gas giant has a helium-rich one, where its boxel's gas giants read `helium` % (the mean
 * of `systems` systems); null under {@link HELIUM_RICH_FROM}.
 */
export function heliumRichShare(helium: number, systems: number): number | null {
  if (!(helium >= HELIUM_RICH_FROM)) return null;
  const table = systems >= 2 ? SEVERAL : ONE;
  let share = table[0]![1];
  for (const [from, s] of table) if (helium >= from) share = s;
  return share;
}

/** A boxel's helium as known: from his own gas giant scans there, or EDAstro's systems. */
export interface BoxelHelium {
  /** The gas giants' helium share, %, the mean over the systems read. */
  helium: number;
  systems: number;
  /** "metal": no gas giant read; the boxel's metallicity (its stars) says it (shared/metallicity.ts). */
  from: "scan" | "edastro" | "metal";
}

/** An unscanned system of a helium-rich boxel: the Boxels table's Bodies cell. */
export interface HeliumRichDTO extends BoxelHelium {
  /** How often a system there with a gas giant has a helium-rich one. */
  ggShare: number;
  /** With the system's own chance of a gas giant (its planet odds) where known: how often it has a helium-rich one. */
  share: number;
}

/** The helium mark for a system: its words in the Bodies cell, the CSV, and the hover text. */
export function heliumRichWords(h: HeliumRichDTO): { text: string; csv: string; title: string } {
  const pct = (x: number) => `${Math.max(1, Math.round(x * 100))} %`;
  if (h.from === "metal")
    return {
      text: `He-rich ${pct(h.share)}`,
      csv: `He-rich ${pct(h.share)}`,
      title:
        `Helium-rich gas giants likely: no gas giant of this boxel has been read, but its stars' temperature says it is ` +
        `very metal-rich, and in such boxels ${pct(h.ggShare)} of systems with a gas giant have a helium-rich one` +
        (h.share < h.ggShare ? `; with this system's own chance of a gas giant, ${pct(h.share)}.` : "."),
    };
  const read =
    h.from === "scan"
      ? `you scanned ${h.systems === 1 ? "a gas giant in one of its systems" : `gas giants in ${h.systems} of its systems`}`
      : `EDAstro has ${h.systems === 1 ? "one of its systems" : `${h.systems >= 255 ? "255 or more" : h.systems} of its systems`}`;
  return {
    text: `He-rich ${pct(h.share)}`,
    csv: `He-rich ${pct(h.share)}`,
    title:
      `Helium-rich gas giants likely: this boxel's gas giants read about ${h.helium.toFixed(1)} % helium (${read}; ` +
      `the share is the boxel's, the same in each of its systems, and above about 30 % gas giants turn helium-rich). ` +
      `${pct(h.ggShare)} of its systems with a gas giant have a helium-rich one` +
      (h.share < h.ggShare ? `; with this system's own chance of a gas giant, ${pct(h.share)}.` : "."),
  };
}
