// @vitest-environment jsdom
/** Plants to photograph on screen: the mark on a candidate, the menu entry and tab with Photo mode on only, and the list. */
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { PhotoPlantsAnswer } from "../src/shared/photoPlants";
import type { BodyComputed } from "../src/shared/types";
import { GenusMatchGroup } from "../src/client/GenusMatchGroup";
import { AppMenuEntries } from "../src/client/header/AppMenuEntries";
import { PhotoPlantsScreen } from "../src/client/PhotoPlantsScreen";
import { SimpleLook } from "../src/client/SimpleLook";
import { screenFitsHere, setPhotoMode, tabStore } from "../src/client/tabs/tabStore";
import { UiFeedbackProvider } from "../src/client/ui/feedback";
import { slimBodyForHud } from "../src/server/wsChannels";
import { answerWith, screen, type Screen } from "./helpers/screen";

let s: Screen | null = null;
afterEach(() => {
  s?.close();
  s = null;
  vi.unstubAllGlobals();
  setPhotoMode(false);
  tabStore.resetForTests();
});

const match = (name: string, extra: Record<string, unknown> = {}) => ({
  entry: { id: name.toLowerCase().replace(/ /g, "_"), displayName: name, genus: "brain-tree", genusDataDir: "brain-tree", criteria: {} },
  presenceProbabilityPercent: 40,
  genusSharePercent: 50,
  priceCredits: 1_000_000,
  reasons: [],
  photoUrl: "",
  photoNote: null,
  ...extra,
});
const items = [match("Brain Tree Roseum", { photoWanted: "none" }), match("Brain Tree Gypseeum", { photoWanted: "ed-dsn" }), match("Brain Tree Aureum")] as unknown as BodyComputed["matches"];
const body = { state: { key: "1:2", bodyName: "Sys 2", biologicalSignals: 2, genusHints: null, organicGenusLocks: [], scan: null }, mergedScan: null, tabLabel: "2", matches: items } as unknown as BodyComputed;

describe("the mark", () => {
  it("stands on each candidate that needs a photo: list, cards and Simple look; the HUD gets it too", () => {
    const group = (compactCandidateView: boolean) =>
      renderToStaticMarkup(
        createElement(
          UiFeedbackProvider,
          null,
          createElement(GenusMatchGroup, { group: { groupKey: "g", title: "Brain Trees", items }, scan: null, estimatedSurfaceTempK: null, comparisonBodySummary: "", compactCandidateView }),
        ),
      );
    for (const html of [group(true), group(false), renderToStaticMarkup(createElement(SimpleLook, { bodies: [body], onOpenBody: () => {} }))]) {
      expect(html.split("[PHOTO]")).toHaveLength(3);
      expect(html).toContain("No photo of this plant yet");
      expect(html).toContain("Only ED-DSN&#x27;s photo so far");
    }
    expect(slimBodyForHud(body).matches!.map((m) => m.photoWanted)).toEqual(["none", "ed-dsn", undefined]);
  });
});

describe("the menu", () => {
  it("has the entry and the tab with Photo mode on only", () => {
    const opened: boolean[] = [];
    const draw = (photoMode: boolean) =>
      renderToStaticMarkup(createElement(AppMenuEntries, { feederAvailable: false, photoMode, open: { setPhotoPlantsOpen: (v: boolean) => opened.push(v) } as never, asMenu: false } as never));
    expect(draw(true)).toContain('aria-label="Plants to photograph"');
    expect(draw(false)).not.toContain("photograph");
    expect(screenFitsHere("photoPlants")).toBe(false);
    setPhotoMode(true);
    expect(screenFitsHere("photoPlants")).toBe(true);
    // A tab left open closes when the mode goes off, and in a public build.
    tabStore.resetForTests({ tabs: ["photoPlants"], active: "photoPlants" });
    setPhotoMode(false);
    expect(tabStore.get()).toMatchObject({ tabs: [], active: "main" });
  });
});

describe("the list", () => {
  const place = (system: string, body: string | null, x: number, spots: { lat: number; lon: number }[], also: { name: string; body: string | null }[] = []) => ({
    system, addr: "1", body, x, y: 0, z: 0, distanceLy: x, distanceLs: 500, gravityG: 0.21, tempK: 212.4, atmosphere: "No atmosphere", spots, also,
  }); // prettier-ignore
  const answer: PhotoPlantsAnswer = {
    ok: true,
    from: { x: 0, y: 0, z: 0 },
    plants: [
      { id: "ros", name: "Brain Tree Roseum", have: "none", places: [place("Far", "Far 2 a", 60, [{ lat: 1.234, lon: -2 }], [{ name: "Brain Tree Gypseeum", body: "Far 3" }]), place("Near", "Near 1", 5, [])] },
      { id: "amp", name: "Amphora Plant", have: "ed-dsn", places: [], error: "timed out" },
    ],
  };

  it("searches once when it opens, shows the place, the spot and what else is there, and the other places on a press", async () => {
    const asked = answerWith((url) => (url.startsWith("/api/owner/photo-plants") ? answer : {}));
    s = screen();
    await s.show(<PhotoPlantsScreen onClose={() => {}} />);
    expect(asked.filter((a) => a.url.includes("photo-plants"))).toHaveLength(1);
    const text = s.text();
    expect(text).toContain("2 to go: 1 without a photo, 1 with ED-DSN's.");
    expect(text).toContain("60.0 ly");
    expect(text).toContain("2 a");
    expect(text).toContain("1.23, -2.00");
    expect(text).toContain("0.21 g · 212 K · No atmosphere");
    expect(text).toContain("Brain Tree Gypseeum · on 3");
    expect(text).toContain("The search failed: timed out");
    expect(text).not.toContain("not noted");
    await s.click([...document.querySelectorAll("button")].find((b) => b.textContent?.includes("1 more place")));
    expect(s.text()).toContain("not noted");
    await s.click(s.button("Search again from here"));
    expect(asked.filter((a) => a.url.includes("photo-plants"))).toHaveLength(2);
  });

  it("puts a plant ticked as photographed at the end, out of the count and the other plants' places, and back", async () => {
    const sent: unknown[] = [];
    let ok = true;
    const both: PhotoPlantsAnswer = {
      ...answer,
      plants: [...answer.plants, { id: "gyp", name: "Brain Tree Gypseeum", have: "ed-dsn", places: [place("Far", "Far 3", 60, [{ lat: 3, lon: 4 }])] }],
    };
    answerWith((url, init) => {
      if (!url.endsWith("/taken")) return url.startsWith("/api/owner/photo-plants") ? both : {};
      sent.push(JSON.parse(String(init!.body)));
      return ok ? { ok: true } : 500;
    });
    s = screen();
    await s.show(<PhotoPlantsScreen onClose={() => {}} />);
    const names = () => [...document.querySelectorAll("tbody tr td:first-child")].map((td) => td.firstChild?.textContent).filter(Boolean);
    const tick = () => s!.button("Brain Tree Gypseeum: photographed")!;
    expect(names()).toEqual(["Brain Tree Roseum", "Amphora Plant", "Brain Tree Gypseeum"]);
    expect(tick().getAttribute("aria-pressed")).toBe("false");
    await s.click(tick());
    expect(sent).toEqual([{ id: "gyp", on: true }]);
    expect(names()).toEqual(["Brain Tree Roseum", "Amphora Plant", "Photographed, not in the app yet", "Brain Tree Gypseeum"]);
    expect(tick().getAttribute("aria-pressed")).toBe("true");
    expect(s.text()).toContain("2 to go: 1 without a photo, 1 with ED-DSN's. 1 photographed.");
    expect(s.text()).not.toContain("Brain Tree Gypseeum · on 3");
    // One that was not saved goes back to what it was, and says so.
    ok = false;
    await s.click(tick());
    expect(sent[1]).toEqual({ id: "gyp", on: false });
    expect(tick().getAttribute("aria-pressed")).toBe("true");
    expect(s.text()).toContain("The tick was not saved");
    ok = true;
    await s.click(tick());
    expect(s.text()).toContain("3 to go");
    expect(s.text()).not.toContain("not in the app yet");
  });

  it("says why when there is no position yet", async () => {
    answerWith((url) => (url.startsWith("/api/owner/photo-plants") ? { ok: false, error: "No position: give x, y, z" } : {}));
    s = screen();
    await s.show(<PhotoPlantsScreen onClose={() => {}} />);
    expect(s.text()).toContain("No position");
  });
});
