/**
 * The System card's metallicity chip (owner 2026-12-05; plan-1.4.5 §1d): what `/api/boxel/metal` answers for
 * the system on show. Mass codes b to e: his arrival-star scans in the boxel, else the EDDN year's file; a, f, g, h:
 * his gas giant scans there, else EDAstro's helium. His own fully scanned systems join the band's row (ownMetal.ts).
 * A procedural system whose boxel nothing has read gets `noData` (owner: "we need a 'No data' chip, clicking it tells
 * the user that data is not available for this boxel and to see it he needs to scan some systems within it").
 */
import type { GameStateStore } from "./gameState.js";
import { boxelIndexOf, parseBoxel } from "../shared/boxel.js";
import { boxelFrame, type BoxelFrame } from "../shared/stellarPlacement.js";
import type { ArrivalStarScan } from "../shared/stellarScoop.js";
import type { Vec3 } from "../shared/boxelOrder.js";
import { heliumRowOf, metalRowOf, systemMetalOf, type BoxelMetal, type SystemMetalAnswer } from "../shared/metallicity.js";
import { fileMetalOf, gasGiantMetalOf, HELIUM_METAL_CODES, loadMetalTable, scansMetalFactor } from "./boxelMetal.js";
import { systemHeliumOf } from "./boxelHelium.js";
import { boxelArrivalScans } from "./boxelStars.js";
import { boxelFrameFor } from "./boxelPositions.js";
import { arrivalStarScan } from "./snapshotSystemInfo.js";
import { ownMetalSums, withOwn } from "./ownMetal.js";

/**
 * The metallicity of a boxel of mass code a, f, g or h, off its gas giants' helium: his scans there, else the shipped
 * file's; null for the other mass codes (their stars show it) and where neither knows it. `visited`: the systems to look
 * through for the boxel's own, every one he has been to unless the caller has them sorted out already.
 */
export function heliumMetalOf(
  store: GameStateStore | null,
  root: string,
  prefix: string,
  code: string,
  base: bigint,
  visited: Iterable<readonly [number, string]> = store ? store.visitedSystems.entries() : [],
): BoxelMetal | null {
  if (!HELIUM_METAL_CODES.includes(code)) return null;
  const mine: number[] = [];
  for (const [a, sys] of visited) {
    if (boxelIndexOf(sys, prefix) == null) continue;
    const he = systemHeliumOf([...store!.liveScansInSystem(a), ...store!.soldScansInSystem(a)]);
    if (he != null) mine.push(he);
  }
  return gasGiantMetalOf(mine) ?? fileMetalOf(loadMetalTable(root, "boxel-metal-he.bin"), "abcdefgh".indexOf(code), Number(base));
}

/**
 * The boxel of a procedural system and its metallicity: his scans there, else the files'. Null for a hand-named system
 * and a boxel that cannot be placed. `visited` as for {@link heliumMetalOf}; `keep` may answer from memory what his
 * star scans read, by a stamp of what they were read from.
 */
export function boxelMetalFor(
  store: GameStateStore | null,
  root: string,
  name: string,
  address: number,
  here: { name: string; pos: Vec3 } | null,
  visited: Iterable<readonly [number, string]> = store ? store.visitedSystems.entries() : [],
  keep: (stamp: string, make: () => BoxelMetal | null) => BoxelMetal | null = (_stamp, make) => make(),
): { frame: BoxelFrame; metal: BoxelMetal | null } | null {
  const b = parseBoxel(name);
  if (!b) return null;
  const own = Number.isSafeInteger(address) && address > 0 ? boxelFrame(address) : null;
  const frame = own?.code === b.massCode ? own : boxelFrameFor(b.prefix);
  if (!frame) return null;
  if (HELIUM_METAL_CODES.includes(frame.code)) return { frame, metal: heliumMetalOf(store, root, b.prefix, frame.code, frame.base, visited) };
  const scans = store ? boxelArrivalScans(b.prefix, visited, (a) => arrivalStarScan(store, a)) : new Map<number, ArrivalStarScan>();
  const mine = scans.size
    ? keep([...scans.keys()].join(), () => {
        const set = scansMetalFactor(b.prefix, Math.max(b.index ?? 0, ...scans.keys()), here, scans);
        return set?.factor != null && set.witnesses > 0 ? { factor: set.factor, witnesses: set.witnesses, from: "scan" } : null;
      })
    : null;
  return { frame, metal: mine ?? fileMetalOf(loadMetalTable(root), "abcdefgh".indexOf(frame.code), Number(frame.base)) };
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
  const got = boxelMetalFor(store, root, name, address, here);
  const code = got?.frame.code ?? b.massCode;
  const dto = got?.metal ? systemMetalOf(code, got.metal) : null;
  if (!got || !dto) return { ok: true, metal: null, noData: { code, kind: HELIUM_METAL_CODES.includes(code) ? "helium" : "factor" } };
  const { frame } = got;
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
