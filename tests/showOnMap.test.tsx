// @vitest-environment jsdom
/** "Show it on the galaxy map" beside a system's name: straight to a known place, by name otherwise, and says when neither works. */
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ShowOnMapButton } from "../src/client/ShowOnMapButton";
import { onGalaxyFly, type GalaxyFly } from "../src/client/galaxyFlyRequest";
import { tabStore } from "../src/client/tabs/tabStore";
import { answerWith, screen, type Screen } from "./helpers/screen";

let s: Screen;
let shown: GalaxyFly[];
let stop: () => void;
beforeEach(() => {
  tabStore.resetForTests();
  s = screen();
  shown = [];
  stop = onGalaxyFly((at) => shown.push(at));
});
afterEach(() => {
  stop();
  s.close();
  tabStore.resetForTests();
  vi.unstubAllGlobals();
});
const press = () => s.click(s.host.querySelector("button"));

it("opens the map on a place the row knows, without asking the server", async () => {
  const asked = answerWith(() => ({}));
  const closed = vi.fn();
  await s.show(<ShowOnMapButton system="Test System" x={1} y={2} z={3} addr={42} body="Test System 1" source="From a test" closePopup={closed} />);
  await press();
  expect(shown).toMatchObject([{ system: "Test System", body: "Test System 1", addr: "42", x: 1, y: 2, z: 3, source: "From a test" }]);
  expect(tabStore.get().active).toBe("galaxy");
  expect(asked).toHaveLength(0);
  // With Tab view on the list stays open in its tab.
  expect(closed).not.toHaveBeenCalled();
});

it("looks a system up by name, the row's own address deciding between two of one name", async () => {
  const hit = (addr: string, x: number) => ({ name: "Twin", x, y: 0, z: 0, ordinal: null, addr, mine: false });
  answerWith(() => ({ query: "Twin", sectors: [], systems: [hit("1", 10), hit("2", 20), { ...hit("3", 30), name: "Twin B" }], partial: false }));
  await s.show(<ShowOnMapButton system="Twin" addr={2} source="From a test" />);
  await press();
  expect(shown).toMatchObject([{ system: "Twin", body: "Twin", addr: "2", x: 20 }]);
});

it("says how far off a place taken from the name can be", async () => {
  answerWith(() => ({
    query: "",
    sectors: [],
    systems: [{ name: "Test AB-C d1-2", x: 1, y: 1, z: 1, ordinal: null, addr: "7", mine: false, fromName: { how: "boxel", exact: null, withinLy: 34.6 } }],
    partial: false,
  }));
  await s.show(<ShowOnMapButton system="Test AB-C d1-2" source="Heard on EDDN" />);
  await press();
  expect(shown[0]!.source).toBe("Heard on EDDN, placed from its name, up to 35 ly off");
});

it("says so when nobody knows the place, and leaves the map alone", async () => {
  answerWith(() => ({ query: "", sectors: [], systems: [], partial: false }));
  await s.show(<ShowOnMapButton system="Nowhere" source="From a test" />);
  await press();
  expect(shown).toHaveLength(0);
  expect(tabStore.get().active).toBe("main");
  expect(s.text()).toContain("The map does not know where Nowhere is.");
});

it("closes the pop-up it sits in with Tab view off", async () => {
  tabStore.resetForTests({ on: false });
  answerWith(() => ({}));
  const closed = vi.fn();
  await s.show(<ShowOnMapButton system="Test System" x={1} y={2} z={3} source="From a test" closePopup={closed} />);
  await press();
  expect(closed).toHaveBeenCalledTimes(1);
});
