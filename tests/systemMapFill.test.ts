/**
 * The System map fills in the bodies his own scans lack from EDSM and Spansh (owner 2026-12-05: "I want systems from
 * Spansh to get filled in with bodies on the Scan route and System map ... Right now its just empty";
 * src/server/systemMapParts.ts explorationRecordsForSystem `fill`, src/server/remoteSystemView.ts).
 */
import { describe, expect, it } from "vitest";
import { explorationRecordsForSystem } from "../src/server/systemMapParts.js";
import { ownScansCoverSystem } from "../src/server/remoteSystemView.js";

const rec = (bodyId: number, extra: Record<string, unknown> = {}) => ({ systemAddress: 7, bodyId, bodyName: `X ${bodyId}`, starSystem: "X", updatedAt: "", ...extra });

function store(own: ReturnType<typeof rec>[], spansh: ReturnType<typeof rec>[], edsm: ReturnType<typeof rec>[] = [], honk: number | null = null) {
  return {
    liveScansInSystem: () => own,
    soldScansInSystem: () => [],
    edsmExplorationByKey: new Map(edsm.map((r) => [`7:${r.bodyId}`, r])),
    remoteSystems: new Map(spansh.length ? [[7, { records: spansh }]] : []),
    fssDiscoveryScanBySystem: new Map(honk != null ? [[7, { bodyCount: honk }]] : []),
    systemBodyCount: (a: number) => (a === 7 && honk != null ? honk : null),
    fssAllBodiesFoundCountBySystem: new Map(),
  } as never;
}

describe("the System map's bodies", () => {
  it("his own first, then EDSM's and Spansh's for the bodies he has not scanned", () => {
    const own = [rec(0, { starType: "K" })];
    const s = store(own, [rec(0, { starType: "M", edsmHydrated: true }), rec(1, { edsmHydrated: true }), rec(2, { edsmHydrated: true })], [rec(1, { edsmHydrated: true, fromEdsm: true })]);
    const got = explorationRecordsForSystem(s, 7, { fill: true });
    expect(got.map((r) => r.bodyId).sort()).toEqual([0, 1, 2]);
    // His own star stays his; body 1 is EDSM's (before Spansh's), body 2 Spansh's.
    expect(got.find((r) => r.bodyId === 0)).toBe(own[0]);
    expect((got.find((r) => r.bodyId === 1) as unknown as { fromEdsm?: boolean }).fromEdsm).toBe(true);
    expect(got.filter((r) => r.edsmHydrated).length).toBe(2);
  });

  it("without fill (the Scan route merges the others itself): his own alone when he has any", () => {
    const own = [rec(0)];
    expect(explorationRecordsForSystem(store(own, [rec(1)]), 7)).toEqual(own);
    // Nothing of his: Spansh's, as before.
    expect(explorationRecordsForSystem(store([], [rec(1)]), 7).map((r) => r.bodyId)).toEqual([1]);
  });
});

describe("when Spansh is asked", () => {
  it("not when his own scans hold every body the discovery scan counted", () => {
    // As journal scans come: a star with its mass, a planet with its class.
    const star = rec(0, { starType: "K", stellarMass: 0.8 });
    const planet = (id: number, extra: Record<string, unknown> = {}) => rec(id, { planetClass: "Icy body", ...extra });
    expect(ownScansCoverSystem(store([star, planet(1)], [], [], 2), 7)).toBe(true);
    expect(ownScansCoverSystem(store([star], [], [], 2), 7)).toBe(false);
    // No discovery scan: not known to be whole, so asked (cached 30 days).
    expect(ownScansCoverSystem(store([star, planet(1)], []), 7)).toBe(false);
    // Placeholders and others' rows do not count as his.
    expect(ownScansCoverSystem(store([star, planet(1, { isSynthetic: true })], [], [], 2), 7)).toBe(false);
    // Nor a belt cluster: the honk does not count those (review 2026-12-05 night).
    expect(ownScansCoverSystem(store([star, rec(1, { bodyName: "X A Belt Cluster 1" })], [], [], 2), 7)).toBe(false);
  });
});
