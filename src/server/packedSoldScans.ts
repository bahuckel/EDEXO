/**
 * The scans of sold systems, packed system by system (packedBySystem.ts).
 *
 * A sale takes a scan's value away, not its physics, so every body ever sold stays here: 82,219 rows in 6,387 systems
 * on the owner's journals, 101 MB of the server's memory as objects and 19 MB packed.
 */
import type { ExplorationScanRecord } from "../shared/types.js";
import { PackedBySystem, type PackedRows } from "./packedBySystem.js";

export type SoldScansPacked = PackedRows;

export class PackedSoldScans extends PackedBySystem<ExplorationScanRecord> {}
