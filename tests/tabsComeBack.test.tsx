// @vitest-environment jsdom
/**
 * A screen's tab stays as it was behind the others: on coming back to the front Bookmarks, Achievements and Unfinished
 * business read their list again, and a "could not be loaded" goes once it could.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ReactElement } from "react";
import { AchievementsModal } from "../src/client/AchievementsModal";
import { BookmarksModal } from "../src/client/Bookmarks";
import { FirstDiscoveryBacklogModal } from "../src/client/FirstDiscoveryBacklogModal";
import { answerWith, screen, settle, type Screen } from "./helpers/screen";

const app = vi.hoisted(() => ({ front: true, changed: new Map<string, () => void>() }));
vi.mock("../src/client/tabs/TabHost", async (original) => ({
  ...(await original<typeof import("../src/client/tabs/TabHost")>()),
  useTabInFront: () => app.front,
}));
vi.mock("../src/client/serverChanges", () => ({
  onServerChange: (topic: string, fn: () => void) => {
    app.changed.set(topic, fn);
    return () => void app.changed.delete(topic);
  },
}));

let s: Screen;
beforeEach(() => {
  localStorage.clear();
  app.front = true;
  s = screen();
});
afterEach(() => {
  s.close();
  vi.unstubAllGlobals();
});

const bookmark = (system: string) => ({
  id: system, system, systemAddress: 1, body: null, bodyKey: null, tags: [], note: "", pos: null, distanceLy: null,
  createdAt: "2026-10-22T10:00:00Z", updatedAt: "2026-10-22T10:00:00Z",
}); // prettier-ignore

describe("a tab that comes back to the front", () => {
  const SCREENS: [string, string, () => ReactElement][] = [
    ["Bookmarks", "/api/bookmarks", () => <BookmarksModal onClose={() => {}} currentSystemAddress={null} />],
    ["Achievements", "/api/achievements", () => <AchievementsModal onClose={() => {}} />],
    ["Unfinished business", "/api/first-discovery-backlog", () => <FirstDiscoveryBacklogModal onClose={() => {}} />],
  ];
  it.each(SCREENS)("%s reads its list again, and nothing while it is behind", async (_name, api, el) => {
    const asked = answerWith((url) => (url === "/api/bookmarks" ? { items: [], customTags: [] } : url === "/api/achievements" ? { achievements: [] } : 500));
    const reads = () => asked.filter((a) => a.url.startsWith(api)).length;
    await s.show(el());
    expect(reads()).toBe(1);
    app.front = false;
    await s.show(el());
    expect(reads()).toBe(1);
    app.front = true;
    await s.show(el());
    expect(reads()).toBe(2);
  });
});

it("shows a bookmark set in another window at once", async () => {
  const items = [bookmark("Smoke Colony")];
  answerWith((url) => (url === "/api/bookmarks" ? { items, customTags: [] } : {}));
  await s.show(<BookmarksModal onClose={() => {}} currentSystemAddress={null} />);
  items.push(bookmark("Quiet Harbour"));
  app.changed.get("bookmarks")!();
  await settle();
  expect(s.text()).toContain("Quiet Harbour");
});

it("no longer says the achievements could not be loaded once they are", async () => {
  let up = false;
  answerWith((url) => (url === "/api/achievements" ? (up ? { achievements: [] } : null) : {}));
  const el = () => <AchievementsModal onClose={() => {}} />;
  await s.show(el());
  expect(s.text()).toContain("could not be loaded");
  up = true;
  app.front = false;
  await s.show(el());
  app.front = true;
  await s.show(el());
  expect(s.text()).not.toContain("could not be loaded");
});
