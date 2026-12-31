/**
 * Neutron stars that are not where the ship arrives: a second star of the system, within 500 ls (23,608 systems; GitHub
 * issue 5). neutrons.bin has the main stars only, and near the bubble, where neutron stars are few, one 6 ls from a
 * scoopable main star saves several jumps. `data/boxel/second-neutrons.json.gz` ships with the app (half a MB, built by
 * docs/perf/build_second_neutrons.py from Spansh's dump); the planner takes one where it saves more than the flight to
 * it costs (neutronRouteModel.ts `secondStarCost`), and says which star it is.
 */
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { gunzipSync } from "node:zlib";
import { proceduralSystemName } from "../shared/id64.js";
import { loadSectorNames } from "./expedition.js";
import type { NeutronIndex, NeutronStar } from "./neutronIndex.js";
import { getProjectRoot } from "./paths.js";
import { predictedGrid } from "./starGrid.js";

/** Record numbers of these stars in the planner's index start here: above the known ones, below the predicted ones. */
export const SECOND_FROM = 1 << 29;
const GRID_LY = 80;

/** Address, place (1/32 ly), distance from arrival (ls), the star's letter, the scoopable star's distance (-1: none), name. */
type Row = [string, number, number, number, number, string, number, string?];
interface Second {
  rows: Row[];
  grid: ReturnType<typeof predictedGrid<NeutronStar>>;
}

export const secondNeutronsPath = (root: string): string => path.join(root, "data", "boxel", "second-neutrons.json.gz");

export function readSecondNeutrons(gz: Buffer): Second {
  const rows = (JSON.parse(gunzipSync(gz).toString("utf8")) as { stars: Row[] }).stars;
  const stars = rows.map(
    ([, x, y, z, ls, body, scoop], k): NeutronStar => ({
      i: SECOND_FROM + k,
      x: x / 32,
      y: y / 32,
      z: z / 32,
      scoopLs: scoop < 0 ? null : scoop,
      second: { ls, body },
    }),
  );
  return { rows, grid: predictedGrid(stars, GRID_LY) };
}

let cached: { root: string; second: Second | null } | null = null;

function load(root: string): Second | null {
  if (cached?.root === root) return cached.second;
  let second: Second | null = null;
  try {
    const file = secondNeutronsPath(root);
    if (existsSync(file)) second = readSecondNeutrons(readFileSync(file));
  } catch (e) {
    console.warn("[edexo-compare] second neutron stars not read:", e);
  }
  cached = { root, second };
  return second;
}

type Known = Pick<NeutronIndex, "within" | "nameOf"> & Partial<Pick<NeutronIndex, "eachToward" | "addressOf" | "starCounts">>;

/** The known neutron stars with these beside them; as it was where the file is missing. */
export function withSecond(known: Known, root = getProjectRoot(), second = load(root)): Known {
  if (!second) return known;
  const { rows, grid } = second;
  const { eachToward, addressOf, starCounts } = known;
  const sectors = loadSectorNames(root);
  return {
    within(p, r) {
      const out = known.within(p, r);
      grid.within(p, r, (s) => out.push(s));
      return out;
    },
    // Absent where the index has none: the planner then goes by `within`.
    ...(eachToward
      ? {
          eachToward(p, r, to, visit, floor) {
            eachToward.call(known, p, r, to, visit, floor);
            grid.eachToward(p, r, to, visit, floor);
          },
        }
      : {}),
    // The main stars alone: these are a hundredth of them.
    ...(starCounts ? { starCounts: (signal) => starCounts.call(known, signal) } : {}),
    nameOf(i) {
      if (i < SECOND_FROM) return known.nameOf(i);
      const [id64, , , , , , , name] = rows[i - SECOND_FROM]!;
      return name ?? proceduralSystemName(BigInt(id64), (x, y, z) => sectors.byCell.get(`${x},${y},${z}`)?.name ?? null) ?? `System ${id64}`;
    },
    addressOf: (i) => (i < SECOND_FROM ? (addressOf?.call(known, i) ?? 0) : Number(rows[i - SECOND_FROM]![0])),
  };
}
