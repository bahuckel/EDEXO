// @vitest-environment jsdom
/** The second screen's one line names the body worth most, whatever its rows are sorted by. */
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { SecondScreen } from "../src/client/SecondScreen";
import { screen, type Screen } from "./helpers/screen";

const body = (key: string, distanceFromArrivalLs: number, priceCredits: number) => ({
  state: { key, bodyName: key, biologicalSignals: 1, organicGenusLocks: [] },
  tabLabel: key,
  mergedScan: { distanceFromArrivalLs },
  matches: [{ entry: { id: key, displayName: `Plant of ${key}`, genus: "Plant" }, presenceProbabilityPercent: 100, priceCredits }],
});
const snapshot = { currentSystem: "Smoke Colony", bodies: [body("A 1", 50, 2_000_000), body("B 7", 90_000, 19_000_000)] };
vi.mock("../src/client/useLiveSnapshot", () => ({ useLiveSnapshot: () => ({ snapshot, connected: true }) }));

let s: Screen;
beforeEach(() => void (s = screen()));
afterEach(() => {
  s.close();
  localStorage.clear();
});

it.each(["value", "distance"])("sorted by %s", async (sort) => {
  localStorage.setItem("edexo.secondscreen.sort", sort);
  await s.show(<SecondScreen />);
  expect(s.host.querySelector(".ss-verdict")!.textContent).toContain("best B 7");
});
