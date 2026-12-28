/** The journal's systems by name (server/snapshotSystemInfo.ts): each list is sorted from the one before it. */
import { expect, it } from "vitest";
import { GameStateStore } from "../src/server/gameState.js";
import { buildJournalSystems } from "../src/server/snapshotSystemInfo.js";

it("are in the order of their names, whatever came, went or was renamed since the last list", () => {
  const s = new GameStateStore();
  const names = () => buildJournalSystems(s).map((x) => x.starSystem);
  const jump = (id: number, name: string) => s.visitedSystems.set(id, name);
  for (const [i, n] of ["Test d1-3", "Alpha", "Test d1-2", "Zeta"].entries()) jump(i + 1, n);
  expect(names()).toEqual(["Alpha", "Test d1-2", "Test d1-3", "Zeta"]);
  const alpha = buildJournalSystems(s)[0];
  jump(5, "Beta");
  expect(names()).toEqual(["Alpha", "Beta", "Test d1-2", "Test d1-3", "Zeta"]);
  expect(buildJournalSystems(s)[0]).toBe(alpha);
  const list = buildJournalSystems(s);
  s.explorationScans.set("5:1", { systemAddress: 5, bodyId: 1, starSystem: "Beta" } as never);
  expect(buildJournalSystems(s)).toBe(list);
  s.visitedSystems.delete(4);
  jump(1, "Aaa");
  jump(6, "Test d1-1");
  jump(7, "Omega");
  expect(names()).toEqual(["Aaa", "Alpha", "Beta", "Omega", "Test d1-1", "Test d1-2"]);
  // Another commander's or folder's journals.
  const other = new GameStateStore();
  other.visitedSystems.set(9, "Solo");
  expect(buildJournalSystems(other)).toEqual([{ systemAddress: 9, starSystem: "Solo" }]);
});
