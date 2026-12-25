/**
 * The System card's metallicity chip (owner 2026-12-05; plan-1.4.5 §1d): what `/api/boxel/metal` answers for
 * the system on show. Mass codes b to e: his arrival-star scans in the boxel, else the EDDN year's file; a, f, g, h:
 * his gas giant scans there, else EDAstro's helium. His own fully scanned systems join the band's row (ownMetal.ts).
 * A procedural system whose boxel nothing has read gets `noData` (owner: "we need a 'No data' chip, clicking it tells
 * the user that data is not available for this boxel and to see it he needs to scan some systems within it").
 */
import type { GameStateStore } from "./gameState.js";
import { boxelIndexOf, parseBoxel } from "../shared/boxel.js";
import { boxelFrame } from "../shared/stellarPlacement.js";
import type { Vec3 } from "../shared/boxelOrder.js";
import { heliumRowOf, metalRowOf, systemMetalOf, type BoxelMetal, type SystemMetalAnswer } from "../shared/metallicity.js";
import { boxelMetalOf, fileMetalOf, gasGiantMetalOf, HELIUM_METAL_CODES, loadMetalTable, scansMetalFactor } from "./boxelMetal.js";
import { systemHeliumOf } from "./boxelHelium.js";
import { boxelArrivalScans } from "./boxelStars.js";
import { boxelFrameFor } from "./boxelPositions.js";
import { arrivalStarScan } from "./snapshotSystemInfo.js";
import { ownMetalSums, withOwn } from "./ownMetal.js";

/**
 * The metallicity of a boxel of mass code a, f, g or h, off its gas giants' helium: his scans there, else the shipped
 * file's; null for the other mass codes (their stars show it) and where neither knows it.
 */
export function heliumMetalOf(store: GameStateStore | null, root: string, prefix: string, code: string, base: bigint): BoxelMetal | null {
  if (!HELIUM_METAL_CODES.includes(code)) return null;
  const mine: number[] = [];
  for (const [a, sys] of store ? store.visitedSystems.entries() : []) {
    if (boxelIndexOf(sys, prefix) == null) continue;
    const he = systemHeliumOf([...store!.liveScansInSystem(a), ...store!.soldScansInSystem(a)]);
    if (he != null) mine.push(he);
  }
  return gasGiantMetalOf(mine) ?? fileMetalOf(loadMetalTable(root, "boxel-metal-he.bin"), "abcdefgh".indexOf(code), Number(base));
}

export function systemMetalAnswer(
  store: GameStateStore | null,
  root: string,
  name: string,
  address: number,
  here: { name: string; pos: Vec3 } | null,
): SystemMetalAnswer {
  const b = parseBoxel(name);
  if (!b) return { ok: true, metal: null };
  const own = Number.isSafeInteger(address) && address > 0 ? boxelFrame(address) : null;
  const frame = own?.code === b.massCode ? own : boxelFrameFor(b.prefix);
  const code = frame?.code ?? b.massCode;
  const heliumCode = HELIUM_METAL_CODES.includes(code);
  const noData: SystemMetalAnswer = { ok: true, metal: null, noData: { code, kind: heliumCode ? "helium" : "factor" } };
  if (!frame) return noData;
  const mc = "abcdefgh".indexOf(frame.code);
  let metal: BoxelMetal | null;
  if (heliumCode) {
    metal = heliumMetalOf(store, root, b.prefix, frame.code, frame.base);
  } else {
    const scans = store ? boxelArrivalScans(b.prefix, store.visitedSystems.entries(), (a) => arrivalStarScan(store, a)) : new Map();
    const set = scansMetalFactor(b.prefix, Math.max(b.index ?? 0, ...scans.keys()), here, scans);
    metal = boxelMetalOf(set, loadMetalTable(root), mc, Number(frame.base));
  }
  const dto = metal ? systemMetalOf(frame.code, metal) : null;
  if (!dto) return noData;
  if (store) {
    // His own fully scanned systems of this mass code and band (outside the table's EDDN year: no double count).
    const sums = ownMetalSums(store, root);
    const band = (dto.kind === "helium" ? heliumRowOf(frame.code, dto.metal.factor) : metalRowOf(frame.code, dto.metal.factor))?.band;
    const mineHere = band != null ? sums.get(`${frame.code}|${band}`) : undefined;
    dto.here = withOwn(dto.here, mineHere);
    dto.all = withOwn(dto.all, sums.get(`${frame.code}|all`));
    dto.mine = mineHere?.systems ?? 0;
  }
  return { ok: true, metal: dto };
}
