// @vitest-environment jsdom
/** The names in the odds line, what the payout range leaves out, and the bookmark's question before it goes. */
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { BookmarksModal } from "../src/client/Bookmarks";
import { ExoPayoutRangePanel } from "../src/client/ExoPayoutRangePanel";
import { shortKindNames } from "../src/client/speciesMatchHelpers";
import { computeExoPayoutRangeFromMatches } from "../src/server/exoPayoutRange";
import { fmtCrRangeShort } from "../src/shared/format";
import type { SpeciesEntry, SpeciesMatch } from "../src/shared/types";
import { answerWith, screen, settle } from "./helpers/screen";

const short = (...names: string[]) => names.map(shortKindNames(names));

describe("the odds line's names", () => {
  it("tell the species of a genus apart, whichever end the genus stands at", () => {
    expect(short("Bacterium Aurasus", "Bacterium Cerbrus")).toEqual(["Aurasus", "Cerbrus"]);
    expect(short("Blatteum Bioluminescent Anemone", "Rubeum Bioluminescent Anemone")).toEqual(["Blatteum", "Rubeum"]);
    expect(short("Roseum Anemone", "Roseum Bioluminescent Anemone")).toEqual(["Roseum", "Roseum Bioluminescent"]);
    expect(short("Brain Tree Roseum", "Brain Tree Viride")).toEqual(["Roseum", "Viride"]);
  });

  it("keep a name whole when there is nothing to tell it from", () => {
    expect(short("Crystalline Shards")).toEqual(["Crystalline Shards"]);
    expect(short("Anemone", "Roseum Anemone")).toEqual(["Anemone", "Roseum Anemone"]);
  });
});

describe("the payout range", () => {
  const prices = new Map([["roseum anemone", 1_000_000], ["blatteum anemone", 1_500_000], ["bacterium a", 2_000_000], ["bacterium b", 3_000_000]]);
  const m = (displayName: string, genusDataDir: string): Pick<SpeciesMatch, "entry"> => ({
    entry: { id: displayName, displayName, genus: genusDataDir, genusDataDir } as SpeciesEntry,
  });
  const range = (matches: Pick<SpeciesMatch, "entry">[], ff = false) =>
    computeExoPayoutRangeFromMatches(matches, prices, 1, "bio_signals", ff ? 5 : 1, !ff, ff)!;
  const drawn = (pr: ReturnType<typeof range>, variant: "main" | "popup") =>
    renderToStaticMarkup(createElement(ExoPayoutRangePanel, { pr, variant }));
  const anemones = [m("Roseum Anemone", "anemone"), m("Blatteum Anemone", "anemone")];

  it("counts one Anemone and says what each further kind lists at", () => {
    const pr = range(anemones);
    expect([pr.minCr, pr.maxCr]).toEqual([1_000_000, 1_500_000]);
    expect(pr.furtherKinds).toEqual([{ plant: "Anemone", minListCredits: 1_000_000, maxListCredits: 1_500_000 }]);
    for (const variant of ["main", "popup"] as const)
      expect(drawn(pr, variant)).toContain(`More than one Anemone can grow here: +${fmtCrRangeShort(1_000_000, 1_500_000)} CR each, not counted`);
    // At first footfall like the price above it.
    expect(drawn(range(anemones, true), "main")).toContain(`here: +${fmtCrRangeShort(5_000_000, 7_500_000)} CR each`);
  });

  it("says nothing for one Anemone alone, or for a genus that grows one kind a body", () => {
    expect(range(anemones.slice(0, 1)).furtherKinds).toBeUndefined();
    expect(range([m("Bacterium A", "bacterium"), m("Bacterium B", "bacterium")]).furtherKinds).toBeUndefined();
  });
});

describe("Bookmarks, Remove", () => {
  const s = screen();
  afterEach(() => vi.unstubAllGlobals());

  it("asks in the app's own window, and removes only on yes", async () => {
    vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
    const native = vi.spyOn(window, "confirm");
    const asked: string[] = [];
    const items = [{ id: "b1", system: "Test System", systemAddress: 1, note: "come back", tags: [], createdAt: "2026-12-01T00:00:00Z" }];
    answerWith((url: string, init?: RequestInit) => {
      asked.push(`${init?.method ?? "GET"} ${url}`);
      return { items, commander: null };
    });
    await s.show(<BookmarksModal currentSystemAddress={null} onClose={() => {}} />);
    await s.click(s.button("Remove"));
    const dialog = () => [...document.querySelectorAll('[role="alertdialog"], [role="dialog"]')].at(-1)!;
    expect(dialog().textContent).toContain("Test System, with its note “come back”");
    const answer = (label: string) => [...dialog().querySelectorAll("button")].find((b) => b.textContent === label)!;
    await s.click(answer("Cancel"));
    expect(asked.some((a) => a.startsWith("DELETE"))).toBe(false);
    await settle();
    await s.click(s.button("Remove"));
    await s.click(answer("Remove"));
    expect(asked).toContain("DELETE /api/bookmarks/b1");
    expect(native).not.toHaveBeenCalled();
    s.close();
  });
});
