/** The achievement sets kept while his completions fit them (server/achievements.ts `setsHold`). */
import { afterAll, describe, expect, it, vi } from "vitest";
import * as sets from "../src/shared/achievements.js";
import { achievementsList, clearAchievementsCache } from "../src/server/achievements.js";
import { GameStateStore } from "../src/server/gameState.js";
import { loadSpeciesDatabase } from "../src/server/speciesDb.js";

vi.mock("../src/shared/achievements.js", async (real) => {
  const m = await real<typeof sets>();
  return { ...m, buildAchievementSets: vi.fn(m.buildAchievementSets) };
});

const root = process.cwd();
const species = loadSpeciesDatabase().species;
const build = vi.mocked(sets.buildAchievementSets);
const list = (s: GameStateStore) => achievementsList(root, s, species).achievements;
const fresh = (s: GameStateStore) => {
  clearAchievementsCache();
  return list(s);
};
afterAll(clearAchievementsCache);

describe("the achievement sets", () => {
  const s = new GameStateStore();
  fresh(s);
  const input = build.mock.calls.at(-1)![0];
  const region = input.regions.find((r) => r.entries.size > 50)!;
  const setOf = (key: string) => build.mock.results.at(-1)!.value.find((x: sets.AchievementSet) => x.id === `region:${key}`) as sets.AchievementSet;
  const inside = setOf(region.key).entries;
  const outside = [...input.entries.keys()].find((k) => !inside.includes(k))!;

  it("stay when a plant they hold is done, with its progress counted", () => {
    const built = build.mock.calls.length;
    s.noteAchievementDone(`${region.key}|${inside[0]}`, "2026-01-01T00:00:00Z");
    s.noteAchievementDone(`${region.key}|${inside[1]}`, "2026-01-02T00:00:00Z");
    const now = list(s);
    expect(build.mock.calls.length).toBe(built);
    expect(now.find((a) => a.id === `region:${region.key}`)!.done).toBe(2);
    expect(now).toEqual(fresh(s));
  });

  it("are cut again for a plant nobody was known to have found there", () => {
    const built = build.mock.calls.length;
    s.noteAchievementDone(`${region.key}|${outside}`, "2026-01-03T00:00:00Z");
    const now = list(s);
    expect(build.mock.calls.length).toBe(built + 1);
    expect(now.find((a) => a.id === `region:${region.key}`)).toMatchObject({ done: 3, total: inside.length + 1 });
    expect(now).toEqual(fresh(s));
  });

  it("are cut again when the completions are another commander's", () => {
    const other = new GameStateStore();
    other.noteAchievementDone(`${region.key}|${inside[0]}`, "2026-01-01T00:00:00Z");
    for (let i = 1; i < 5; i++) other.noteAchievementDone(`${region.key}|${inside[i]}`, "2026-01-01T00:00:00Z");
    expect(list(other).find((a) => a.id === `region:${region.key}`)).toMatchObject({ done: 5, total: inside.length });
  });

  it("take a line of no region or plant known here for nothing new", () => {
    list(s);
    const built = build.mock.calls.length;
    s.noteAchievementDone(`nowhere|${inside[2]}`, "2026-01-04T00:00:00Z");
    s.noteAchievementDone(`${region.key}|no such plant`, "2026-01-04T00:00:00Z");
    const now = list(s);
    expect(build.mock.calls.length - built).toBeLessThanOrEqual(1);
    expect(now).toEqual(fresh(s));
  });
});
