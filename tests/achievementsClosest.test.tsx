// @vitest-environment jsdom
/** Achievements, the overview's top: the sets closest to their next medal, here or in every region. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AchievementsModal } from "../src/client/AchievementsModal";
import { achievementStep, achievementThresholds } from "../src/shared/achievements";
import { answerWith, screen, type Screen } from "./helpers/screen";

const set = (id: string, name: string, done: number, total: number, region?: string) => ({
  id, name, kind: region ? "regionGenus" : "colour", ...(region ? { region } : {}), done, total, step: achievementStep(done, total), thresholds: achievementThresholds(total),
}); // prettier-ignore
const galaxy = Array.from({ length: 9 }, (_, i) => set(`galaxy:colour:${i}`, `Colour ${i}`, 10 - i > 0 ? 9 : 1, 40 + 4 * i));
const data = (currentRegion: string | null, achievements = [...galaxy, set("region:here:genus:a", "A here", 7, 8, "Here"), set("region:far:genus:a", "A far", 11, 47, "Far")]) => ({
  available: true, achievements, trackedId: null, currentRegion, poiData: true, source: "",
}); // prettier-ignore

let s: Screen | null = null;
beforeEach(() => localStorage.clear());
afterEach(() => {
  s?.close();
  s = null;
  vi.unstubAllGlobals();
});
const names = () => [...document.querySelectorAll(".ach-closest .ach-row__name")].map((e) => e.childNodes[1]!.textContent);
const show = async (d: unknown) => {
  answerWith((url) => (url === "/api/achievements" ? d : {}));
  s = screen();
  await s.show(<AchievementsModal onClose={() => {}} />);
};

describe("closest to the next medal", () => {
  it("starts with this region and the galaxy-wide sets, six of them, and more on a press", async () => {
    await show(data("here"));
    expect(names()).toEqual(["Colour 0", "A here", "Colour 1", "Colour 2", "Colour 3", "Colour 4"]);
    await s!.click(s!.button("Show 4 more"));
    expect(names()).toHaveLength(10);
    expect(names()).not.toContain("A far");
    await s!.click(s!.button("All regions"));
    expect(names()).toEqual(["A far", "Colour 0", "A here", "Colour 1", "Colour 2", "Colour 3"]);
  });

  it("has nothing to choose before the region is known, and says so when nothing is begun", async () => {
    await show(data(null));
    expect(names()[0]).toBe("A far");
    expect(s!.button("All regions")).toBeUndefined();
    s!.close();
    await show(data("here", [set("galaxy", "End Game", 0, 812)]));
    expect(s!.text()).toContain("No set begun yet.");
  });
});
