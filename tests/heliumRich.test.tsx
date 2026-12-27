/**
 * @vitest-environment jsdom
 *
 * The helium mark (owner 2026-12-01: "build the helium mark"; research-edastro-01122026 item 1): a boxel's
 * gas giants share one helium share, and above about 30 % they turn helium-rich. Shares from EDAstro's metallicity
 * file (src/shared/heliumRich.ts), the shipped boxel table (server/boxelHelium.ts), his own gas giant scans over it,
 * and the Boxels table's Bodies cell.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createRoot, type Root } from "react-dom/client";
import { act } from "react";
import path from "node:path";
import { HELIUM_RICH_FROM, heliumRichShare, heliumRichWords } from "../src/shared/heliumRich.js";
import { boxelHeliumOf, loadHeliumTable, parseHeliumTable, systemHeliumOf } from "../src/server/boxelHelium.js";
import { boxelFrame } from "../src/shared/stellarPlacement.js";
import { boxelTable } from "../src/server/boxel.js";
import { boxelColumns } from "../src/client/boxel/boxelColumns";
import type { BoxelTableRowDTO } from "../src/shared/boxel.js";

describe("the chance of a helium-rich gas giant, by the boxel's helium", () => {
  it("is none under 29.5 %, rises to nine in ten from 33 %, and is a little less sharp from one system", () => {
    expect(HELIUM_RICH_FROM).toBe(29.5);
    expect(heliumRichShare(29.4, 10)).toBeNull();
    expect(heliumRichShare(26.3, 1)).toBeNull();
    expect([29.5, 30, 30.5, 31, 31.5, 32, 32.5, 33, 35].map((h) => heliumRichShare(h, 5))).toEqual([
      0.04, 0.14, 0.3, 0.44, 0.58, 0.77, 0.83, 0.9, 0.9,
    ]);
    expect(heliumRichShare(31.2, 1)).toBe(0.47);
    expect(heliumRichShare(33.2, 1)).toBe(0.82);
    expect(heliumRichShare(35.4, 1)).toBe(0.92);
  });

  it("says where it comes from in the words", () => {
    const w = heliumRichWords({ helium: 32.4, systems: 14, from: "edastro", ggShare: 0.77, share: 0.3 });
    expect(w.text).toBe("He-rich 30 %");
    expect(w.title).toContain("this boxel's gas giants read about 32.4 % helium (EDAstro has 14 of its systems;");
    expect(w.title).toContain("77 % of its systems with a gas giant have a helium-rich one; with this system's own chance of a gas giant, 30 %.");
    // The file counts systems up to 255.
    expect(heliumRichWords({ helium: 33.4, systems: 255, from: "edastro", ggShare: 0.9, share: 0.26 }).title).toContain("EDAstro has 255 or more of its systems");
    expect(heliumRichWords({ helium: 31.1, systems: 1, from: "scan", ggShare: 0.47, share: 0.47 }).title).toContain(
      "you scanned a gas giant in one of its systems",
    );
  });
});

describe("the boxel table and his own scans", () => {
  it("reads the shipped file: the helium-rich boxels EDAstro knows, and none of the plain ones", () => {
    const table = loadHeliumTable(path.join(__dirname, ".."))!;
    expect(table.boxels.size).toBe(84_814);
    expect(table.meta.from).toBe(29.5);
    // Aemonz FM-M d7 (347 systems, 33.35 %) and Aemonz AA-Q d5 (18 systems, 26.31 %), by one system's address each.
    const rich = boxelFrame(114445571779n)!;
    expect(table.boxels.get(Number(rich.base))).toEqual({ helium: 33.35, systems: 255 });
    expect(table.boxels.get(Number(boxelFrame(71170434848435n)!.base))).toBeUndefined();
  });

  it("rejects a file that is not one, or is cut short", () => {
    expect(() => parseHeliumTable(Buffer.from("NOTAFILE00000000"))).toThrow("not a boxel-helium file");
    const meta = Buffer.from("{}");
    const head = Buffer.alloc(16);
    head.write("EDEXOHEL", 0, "latin1");
    head.writeUInt32LE(1, 8);
    head.writeUInt32LE(meta.length, 12);
    const one = Buffer.from([3, 1, 0, 0, 0, 5, 0x9c, 0x0c, 2]); // mass code d, one boxel: key 5, 32.28 %, 2 systems
    expect(parseHeliumTable(Buffer.concat([head, meta, one])).boxels.get(5 * 8 + 3)).toEqual({ helium: 32.28, systems: 2 });
    expect(() => parseHeliumTable(Buffer.concat([head, meta, one.subarray(0, 7)]))).toThrow("truncated");
  });

  it("takes a system's helium from his gas giant scans, the lowest of them", () => {
    const gg = (cls: string, he: number) => ({ planetClass: cls, atmosphereComposition: [{ Name: "Hydrogen", Percent: 100 - he }, { Name: "Helium", Percent: he }] });
    expect(systemHeliumOf([gg("Sudarsky class I gas giant", 32.1), gg("Helium rich gas giant", 32.5)])).toBe(32.1);
    expect(systemHeliumOf([{ planetClass: "Icy body", atmosphereComposition: [{ Name: "Helium", Percent: 90 }] }])).toBeNull();
    expect(systemHeliumOf([{ planetClass: "Sudarsky class II gas giant" }])).toBeNull();
  });

  it("puts his scans in the boxel over the file's", () => {
    const table = { meta: {}, boxels: new Map([[43, { helium: 30.2, systems: 3 }]]) };
    expect(boxelHeliumOf(43, [], table)).toEqual({ helium: 30.2, systems: 3, from: "edastro" });
    expect(boxelHeliumOf(43, [26.1, 26.3], table)).toEqual({ helium: 26.200000000000003, systems: 2, from: "scan" });
    expect(boxelHeliumOf(51, [], table)).toBeNull();
  });
});

describe("the Boxels table's Bodies cell", () => {
  let host: HTMLDivElement;
  let root: Root;
  beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
  });
  afterEach(() => {
    act(() => root.unmount());
    host.remove();
  });

  it("marks the systems nobody scanned in a helium-rich boxel, with their own gas giant chance", () => {
    const odds = { n: 1, bodies: 10, gasGiants: 0.6, gasGiantShare: 0.4, landable: 3, ringed: 1, valuableShare: 0.05, path: "A", richness: 5, average: { n: 1, bodies: 9, gasGiants: 0.5, gasGiantShare: 0.38, landable: 3, ringed: 1, valuableShare: 0.05 } } as const;
    const asked: number[][] = [];
    const t = boxelTable({
      boxels: [{ id: "a", prefix: "Eol Prou AB-C d1-", end: 2, skipped: [], boxel: "AB-C d1", sector: "Eol Prou" } as never],
      index: null,
      visited: [[11, "Eol Prou AB-C d1-0"]],
      speciesName: (id) => id,
      journal: () => ({ mainStar: "F5 V", otherStars: [], starClasses: ["F"], bodies: { scanned: 3, total: 3 }, notables: [], bodyTypes: [], bio: { signals: 0, species: [] } }),
      planetOdds: () => () => odds,
      systemHelium: (addr) => (addr === 11 ? 32.3 : null),
      boxelHelium: (_b, mine) => {
        asked.push([...mine]);
        return { helium: mine[0]!, systems: mine.length, from: "scan" };
      },
    });
    expect(asked).toEqual([[32.3]]);
    const byN = new Map(t.rows.map((r) => [r.n, r]));
    // His flown system has its bodies: no mark. The others: 71 % of such systems with a gas giant, 40 % have one.
    expect(byN.get(0)!.heliumRich).toBeUndefined();
    expect(byN.get(1)!.heliumRich).toEqual({ helium: 32.3, systems: 1, from: "scan", ggShare: 0.71, share: 0.28 });

    const bodies = boxelColumns({ byId: new Map(), orders: new Map(), order: new Map(), knownMax: new Map(), openRow: () => undefined, patch: async () => undefined, setCutAsk: () => undefined }).find((c) => c.key === "bodies")!;
    const row = byN.get(1)! as BoxelTableRowDTO;
    act(() => root.render(<>{bodies.render(row)}</>));
    // His one scanned system there (3 bodies, few for an F star's) sharpens the body count (shared/planetOdds.ts
    // sharpenByBoxel); in a helium-rich boxel not the gas giant share (a helium-rich gas giant has no body trait).
    expect(host.textContent).toBe("planets 72 % · ≈ 14 GG 40 %He-rich 28 %");
    const mark = host.querySelector(".boxel-helium-rich")!;
    expect(mark.className).toContain("boxel-helium-rich--likely");
    expect(mark.getAttribute("title")).toContain("you scanned a gas giant in one of its systems");
    expect(bodies.value(row)).toBe("planets 72 % · ≈ 14 bodies with them (gas giant 40 %) · He-rich 28 %");
    // A boxel under the mark: nothing.
    const plain = boxelTable({
      boxels: [{ id: "a", prefix: "Eol Prou AB-C d1-", end: 1, skipped: [], boxel: "AB-C d1", sector: "Eol Prou" } as never],
      index: null,
      visited: [],
      speciesName: (id) => id,
      boxelHelium: () => ({ helium: 26.4, systems: 9, from: "edastro" }),
    });
    expect(plain.rows.every((r) => r.heliumRich === undefined)).toBe(true);
  });
});
