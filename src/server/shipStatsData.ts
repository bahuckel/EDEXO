/** The ships' and modules' base values (data/engineering/shipstats.json, see shared/shipStats.ts) on the server, read when first needed. */
import { readFileSync } from "node:fs";
import path from "node:path";
import type { ShipStatsData } from "../shared/shipStats.js";
import { getProjectRoot } from "./paths.js";

let data: ShipStatsData | null | undefined;

/** Null when the file is missing or cannot be read. */
export function shipStatsData(): ShipStatsData | null {
  if (data === undefined) {
    try {
      data = JSON.parse(readFileSync(path.join(getProjectRoot(), "data", "engineering", "shipstats.json"), "utf8")) as ShipStatsData;
    } catch {
      data = null;
    }
  }
  return data;
}
