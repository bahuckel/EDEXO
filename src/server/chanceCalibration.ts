/**
 * How often "Chance here" came true, for the "why this chance" popover.
 *
 * Measured on a year of EDDN: the bodies where every species is known (as many logged as there are signals), each
 * listed row counted as true when the species was logged there. The band is looked up by the chance as shown
 * (chanceWhy.ts), the one the table was built on, so a change to the chances needs a new table.
 *
 * Before a DSS and after one are kept apart. Before one (docs/perf/1.4.10/genus/calib.py) each body counts by how often
 * its set of genera is on the DSS lists of bodies like it: people land for Stratum, which is on 41 % of the logged
 * one-signal bodies and on 22 % of the lists. Every band comes true within some two points of what it says. After a DSS
 * rows said 65-80 % come true 69 % of the time, rows said 0-10 % 2 %.
 *
 * Per genus where its band holds at least `minRows` rows, else all genera together. Read-only: this changes no chance.
 */
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

type Cell = [rows: number, cameTrue: number, saidMean: number | null];

interface CalibrationFile {
  bands: number[];
  minRows: number;
  fss: Record<string, Cell[]>;
  dss: Record<string, Cell[]>;
}

let cache: { root: string; file: CalibrationFile | null } | null = null;

export function clearChanceCalibrationCache(): void {
  cache = null;
}

function load(root: string): CalibrationFile | null {
  if (cache?.root === root) return cache.file;
  let file: CalibrationFile | null = null;
  try {
    const p = path.join(root, "data", "exomastery", "chance-calibration.json");
    if (existsSync(p)) {
      const j = JSON.parse(readFileSync(p, "utf8")) as Partial<CalibrationFile>;
      if (Array.isArray(j.bands) && j.fss && j.dss) file = { bands: j.bands, minRows: j.minRows ?? 30, fss: j.fss, dss: j.dss };
    }
  } catch {
    file = null;
  }
  cache = { root, file };
  return file;
}

/** The band a chance falls in: index into `bands` (the last band includes 100). */
function bandIndex(bands: number[], pct: number): number {
  for (let i = 0; i < bands.length - 1; i++) if (pct >= bands[i]! && pct < bands[i + 1]!) return i;
  return bands.length - 2;
}

/**
 * The calibration line for one row, or null (no table, no chance, too few rows even across all genera).
 * `afterDss`: the body's genera are known from a DSS.
 */
export function calibrationLine(root: string, genus: string, pct: number | null | undefined, afterDss: boolean): string | null {
  if (pct == null || !Number.isFinite(pct)) return null;
  const file = load(root);
  if (!file) return null;
  const tab = afterDss ? file.dss : file.fss;
  const i = bandIndex(file.bands, pct);
  const own = tab[genus.trim().toLowerCase()]?.[i];
  const all = tab["*"]?.[i];
  const pick = own && own[0] >= file.minRows ? { cell: own, whose: `${genus} rows` } : all && all[0] >= file.minRows ? { cell: all, whose: "rows of all genera" } : null;
  if (!pick) return null;
  const [n, y] = pick.cell;
  const lo = file.bands[i]!;
  const hi = Math.min(100, file.bands[i + 1]!);
  const real = Math.round((100 * y) / n);
  return `rows said ${lo}-${hi} % ${afterDss ? "after a DSS " : ""}came true ${real} % of the time (${n.toLocaleString("en-US")} ${pick.whose}, EDDN year)`;
}
