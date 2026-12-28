/** The bodies his scans of one system count (server/systemScanFacts.ts), and that both that count them agree. */
import { describe, expect, it } from "vitest";
import { GameStateStore } from "../src/server/gameState.js";
import { bodiesSeen } from "../src/server/procgenChecks.js";
import { scannedBodiesIn } from "../src/server/systemScanFacts.js";
import type { ExplorationScanRecord } from "../src/shared/types.js";

const A = 1234;
const row = (bodyId: number, more: Partial<ExplorationScanRecord>) => ({ systemAddress: A, bodyId, bodyName: `B ${bodyId}`, ...more }) as ExplorationScanRecord;
const sold = [
  row(0, { starType: "K", bodyType: "Star" } as never),
  row(1, { planetClass: "Sudarsky class I gas giant", ringCount: 2 }),
  row(2, { planetClass: "Helium rich gas giant" }),
  row(3, { planetClass: "Icy body", landable: true }),
  row(4, {}), // a belt
  row(5, { planetClass: "Icy body", isBarycentreJournal: true }),
  row(6, { planetClass: "Icy body", isSynthetic: true }),
];

describe("the bodies scanned in a system", () => {
  it("counts stars and planets, and nothing else", () => {
    const s = new GameStateStore();
    for (const r of sold) s.soldExplorationScans.set(`${A}:${r.bodyId}`, r);
    expect(scannedBodiesIn(s, A)).toEqual({ scanned: 4, planets: 3, gasGiant: true, heliumRich: true });
    expect(bodiesSeen(s, A)).toMatchObject({ scanned: 4, stars: { K: 1 }, planets: { "Icy body": 1, "Helium rich gas giant": 1 }, landable: 1, ringed: 1 });
    expect(scannedBodiesIn(s, 99)).toEqual({ scanned: 0, planets: 0, gasGiant: false, heliumRich: false });
  });

  it("counts a body scanned again after its sale once, as it is now", () => {
    const s = new GameStateStore();
    for (const r of sold) s.soldExplorationScans.set(`${A}:${r.bodyId}`, r);
    scannedBodiesIn(s, A);
    s.explorationScans.set(`${A}:2`, row(2, { planetClass: "Water world" }));
    s.explorationScans.set(`${A}:7`, row(7, { planetClass: "Rocky body" }));
    expect(scannedBodiesIn(s, A)).toEqual({ scanned: 5, planets: 4, gasGiant: true, heliumRich: false });
    expect(bodiesSeen(s, A)).toMatchObject({ scanned: 5, planets: { "Water world": 1, "Rocky body": 1 } });
  });
});
