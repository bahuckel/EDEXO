/**
 * A boxel's catalogue stars carry their catalogue names in the game: no system is called by their numbers, so the saved
 * boxels, the run and what they copy never name one (src/server/savedBoxels.ts, boxelRun.ts).
 */
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { setBoxelCatalogueSource, setBoxelLookupSource, setBoxelSectorSource, unnamedNumbersIn } from "../src/server/boxelPositions.js";
import { createBoxelRun } from "../src/server/boxelRun.js";
import { createSavedBoxels } from "../src/server/savedBoxels.js";
import { boxelDone } from "../src/shared/boxel.js";

const P = "Testo EX-A d1-";
/** Numbers 0 and 1 are catalogue stars. */
const unnamed = () => new Set([0, 1]);

function flying(filePath: string | null = null) {
  const saved = createSavedBoxels({ filePath, unnamed });
  const visited: string[] = [];
  let current: string | null = null;
  const copied: string[] = [];
  const run = createBoxelRun({ saved, visited: () => visited, sightings: () => [], currentSystem: () => current, deliver: (n) => copied.push(n) });
  const jump = (to: string) => {
    visited.push(to);
    current = to;
    return run.onJump();
  };
  const row = () => saved.list(visited, undefined, current)[0]!;
  return { saved, run, copied, jump, row };
}

describe("a saved boxel with catalogue stars", () => {
  it("starts with its first own system and is fully explored without them", () => {
    const t = flying();
    const { id } = t.saved.add(`${P}4`)!;
    expect(t.row()).toMatchObject({ next: `${P}2`, total: 3, catalogue: 2, flown: 0 });
    t.saved.setRun(id);
    expect(t.run.copyNext()).toBe(`${P}2`);
    t.saved.confirmEnd(id, 4);
    expect(t.jump(`${P}2`)).toBe(`${P}3`);
    expect(t.jump(`${P}3`)).toBe(`${P}4`);
    // The last one flown and the end known: the run is over, nothing is left.
    expect(t.jump(`${P}4`)).toBeNull();
    expect(t.saved.runId()).toBeNull();
    expect(t.row()).toMatchObject({ next: null, total: 3, flown: 3 });
    expect(boxelDone(t.row())).toBe(true);
    expect(t.copied).not.toContain(`${P}0`);
    expect(t.copied).not.toContain(`${P}1`);
  });

  it("steps past them, and looks for the boxel's end at a number a system can have", () => {
    const t = flying();
    const { id } = t.saved.add(`${P}0`)!;
    expect(t.row().probe).toBe(`${P}2`);
    t.saved.add(`${P}3`);
    t.saved.setRun(id);
    t.run.copyNext();
    expect(t.run.step(-1)).toBe(`${P}2`);
    expect(t.run.step(1)).toBe(`${P}3`);
  });

  it("is done when one saved by an earlier version has only such numbers open, skipped by hand or not", () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), "edexo-catalogue-"));
    try {
      const file = path.join(dir, "edexo-boxels.json");
      const item = (id: string, skipped?: number[]) => ({ id, lastSystem: `${P}3`, addedAt: "2026-01-01T00:00:00Z", endKnown: true, ...(skipped ? { skipped } : {}) });
      for (const skipped of [undefined, [0], [0, 1]]) {
        writeFileSync(file, JSON.stringify({ formatVersion: 1, items: [item("a", skipped)] }));
        const [b] = createSavedBoxels({ filePath: file, unnamed }).list([`${P}2`, `${P}3`]);
        expect(b).toMatchObject({ flown: 2, total: 2, skipped: [], catalogue: 2, next: null });
        expect(boxelDone(b!)).toBe(true);
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("keeps a number that was flown or plotted under the boxel's own name", () => {
    const s = createSavedBoxels({ filePath: null, unnamed });
    s.add(`${P}3`);
    expect(s.list([`${P}0`])[0]).toMatchObject({ flown: 1, total: 3, catalogue: 1 });
    expect(s.list([], undefined, null, [{ name: `${P}1` }])[0]).toMatchObject({ next: `${P}1`, total: 3, catalogue: 1 });
  });
});

describe("the numbers no system is called by", () => {
  afterEach(() => {
    setBoxelCatalogueSource(null);
    setBoxelSectorSource(null);
    setBoxelLookupSource(null);
  });

  it("come from the Boxels table's own list, asked once per boxel, less what a look-up lists by name", () => {
    let asked = 0;
    setBoxelSectorSource((sector) => (sector === "Testo" ? [30, 31, 20] : null));
    setBoxelCatalogueSource(() => {
      asked++;
      return new Map([[0, [0, 0, 0]], [1, [1, 1, 1]]]);
    });
    for (let i = 0; i < 3; i++) expect([...unnamedNumbersIn(P)]).toEqual([0, 1]);
    expect(asked).toBe(1);
    setBoxelLookupSource(() => ({ systems: { "1": {}, "2": {} } }) as never);
    expect([...unnamedNumbersIn(P)]).toEqual([0]);
  });

  it("are none while the boxel's place is not known, and there once it is", () => {
    setBoxelCatalogueSource(() => new Map([[0, [0, 0, 0]]]));
    expect(unnamedNumbersIn(P).size).toBe(0);
    setBoxelSectorSource(() => [30, 31, 20]);
    expect(unnamedNumbersIn(P).size).toBe(1);
  });
});
