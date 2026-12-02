/**
 * The galaxy map's find box and a system placed from its name (owner 2026-12-01, docs/plan-01122026-queue.md item 5;
 * src/client/galaxy3d/FindBox.tsx): tagged "≈ from its name" with how sure it is, and stepping aside when Spansh's
 * search has the system's real position.
 */
import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { FindBox } from "../src/client/galaxy3d/FindBox.js";
import type { GalaxyFindDTO } from "../src/shared/dto/galaxy.js";

const named: GalaxyFindDTO["systems"][number] = {
  name: "Eol Prou AA-A d55",
  x: -10300,
  y: -1290,
  z: 19400,
  ordinal: null,
  addr: "123",
  mine: false,
  fromName: { how: "predicted", exact: 0.98, withinLy: 0 },
};
const render = (spansh: { systemAddress: number; starSystem: string; x?: number; y?: number; z?: number }[]) =>
  renderToStaticMarkup(
    createElement(FindBox, {
      findText: "Eol Prou AA-A d55",
      setFindText: () => {},
      findOpen: true,
      setFindOpen: () => {},
      find: { query: "Eol Prou AA-A d55", sectors: [], systems: [named], partial: false },
      findRegions: [],
      findLayerHits: [],
      spanshFind: { hits: spansh, busy: false },
      setSpanshPicked: () => {},
      extraSet: {} as never,
      go: () => {},
    }),
  );

describe("a system placed from its name in the find box", () => {
  it("is tagged ≈ with how sure it is", () => {
    const html = render([]);
    expect(html).toContain("Eol Prou AA-A d55");
    expect(html).toContain("≈ from its name");
    expect(html).toContain("exact for about 98 % of such systems");
  });

  it("steps aside when Spansh's search has the system's real position", () => {
    const html = render([{ systemAddress: 123, starSystem: "Eol Prou AA-A d55", x: -10296.6, y: -1296.8, z: 19417.5 }]);
    expect(html).not.toContain("≈ from its name");
    expect(html).toContain("Eol Prou AA-A d55");
  });
});
