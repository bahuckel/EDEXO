/**
 * The radar between two writes of Status.json, by the numbers on the game's HUD (server/hudPlace.ts), and when a number
 * read off the HUD counts at all (shared/steadyReadings.ts). Places and planets are made up.
 */
import { describe, expect, it } from "vitest";
import type { FootTravelFix } from "../src/server/footTravelStatus.js";
import { noteExactFix, radarFix, setHudPlace, type HudPlace } from "../src/server/hudPlace.js";
import { steadyDistance, steadyPitch } from "../src/shared/steadyReadings.js";

const T = 1_000_000;
const FIX = { latDeg: 10.123456, lonDeg: -20.654321, planetRadiusM: 2_000_000, altitudeM: 800, headingDeg: 90, bodyName: "Made Up 1 a" } as FootTravelFix;
const HUD: HudPlace = { latDeg: null, lonDeg: null, altitudeM: null, headingDeg: null };

function ship(fix: Partial<FootTravelFix> = {}) {
  const store = { exoOrganicLastFix: { ...FIX, ...fix } as FootTravelFix | null };
  noteExactFix(store, store.exoOrganicLastFix, T);
  const status = (f: FootTravelFix | null, atMs: number) => {
    store.exoOrganicLastFix = f;
    noteExactFix(store, f, atMs);
  };
  return { store, status };
}

describe("the radar's place by the HUD", () => {
  it("moves with the HUD's coordinates until Status.json is written again", () => {
    const { store, status } = ship();
    expect(setHudPlace(store, { ...HUD, latDeg: 10.1241, lonDeg: -20.6543, altitudeM: 750 }, T + 300)).toBe(true);
    expect(radarFix(store, T + 350)).toMatchObject({ latDeg: 10.1241, lonDeg: -20.6543, altitudeM: 750, headingDeg: 90 });
    const next = { ...FIX, latDeg: 10.1249 };
    status(next, T + 1000);
    expect(radarFix(store, T + 1010)).toEqual(next);
  });

  it("keeps the exact place while the HUD says the same, rounded", () => {
    const { store, status } = ship();
    expect(setHudPlace(store, { ...HUD, latDeg: 10.1235, lonDeg: -20.6543 }, T + 300)).toBe(false);
    expect(radarFix(store, T + 350)).toEqual(FIX);
    // The same fix read from the file again is no new one: what the HUD said since stays.
    setHudPlace(store, { ...HUD, latDeg: 10.1242, lonDeg: -20.6543 }, T + 500);
    status({ ...FIX }, T + 600);
    expect(radarFix(store, T + 610)?.latDeg).toBe(10.1242);
  });

  it("turns with the heading, over north too", () => {
    const { store } = ship({ headingDeg: 359 });
    expect(setHudPlace(store, { ...HUD, headingDeg: 359.04 }, T + 100)).toBe(false);
    expect(setHudPlace(store, { ...HUD, headingDeg: 1.5 }, T + 200)).toBe(true);
    expect(radarFix(store, T + 250)?.headingDeg).toBe(1.5);
  });

  it("does not take a place nothing flies to that fast, nor a picture older than the file", () => {
    const { store } = ship();
    expect(setHudPlace(store, { ...HUD, latDeg: 70.1241, lonDeg: -20.6543 }, T + 300)).toBe(false);
    expect(setHudPlace(store, { ...HUD, latDeg: 10.1241, lonDeg: -20.6543 }, T - 50)).toBe(false);
    expect(radarFix(store, T + 310)).toEqual(FIX);
  });

  it("holds a place too far to have got there until the next picture agrees, however long the file is old", () => {
    const { store } = ship();
    setHudPlace(store, { ...HUD, latDeg: 10.1235, lonDeg: -20.6543 }, T + 19_900);
    // One digit misread, 17 km away; then as before.
    expect(setHudPlace(store, { ...HUD, latDeg: 10.6235, lonDeg: -20.6543 }, T + 20_000)).toBe(false);
    expect(setHudPlace(store, { ...HUD, latDeg: 10.1235, lonDeg: -20.6543 }, T + 20_100)).toBe(false);
    expect(radarFix(store, T + 20_110)).toEqual(FIX);
    // Nothing read for a while, and fast: the second one says the same.
    expect(setHudPlace(store, { ...HUD, latDeg: 10.2235, lonDeg: -20.6543 }, T + 20_200)).toBe(false);
    expect(setHudPlace(store, { ...HUD, latDeg: 10.2237, lonDeg: -20.6543 }, T + 20_300)).toBe(true);
    expect(radarFix(store, T + 20_310)?.latDeg).toBe(10.2237);
  });

  it("goes back to the file's place when the HUD is not read any more", () => {
    const { store } = ship();
    setHudPlace(store, { ...HUD, latDeg: 10.1241, lonDeg: -20.6543, headingDeg: 95 }, T + 300);
    expect(radarFix(store, T + 1700)?.headingDeg).toBe(95);
    expect(radarFix(store, T + 1900)).toEqual(FIX);
  });

  it("does nothing on foot, where the HUD has none of it, and without a place", () => {
    const foot = ship({ altitudeM: null });
    expect(setHudPlace(foot.store, { ...HUD, headingDeg: 12 }, T + 100)).toBe(false);
    expect(radarFix(foot.store, T + 110)).toMatchObject({ headingDeg: 90 });
    foot.status(null, T + 200);
    expect(setHudPlace(foot.store, { ...HUD, headingDeg: 12 }, T + 300)).toBe(false);
    expect(radarFix(foot.store, T + 310)).toBeNull();
  });
});

describe("when a reading counts", () => {
  it("holds a jump until the next picture agrees", () => {
    const s = steadyPitch();
    expect(s.take({ pitchDeg: -10, headingDeg: 80 }, 0)).toMatchObject({ pitchDeg: -10 });
    expect(s.take({ pitchDeg: -18, headingDeg: 80 }, 100)).toBeNull();
    expect(s.take({ pitchDeg: -10.5, headingDeg: 80 }, 200)).toMatchObject({ pitchDeg: -10.5 });
    expect(s.take({ pitchDeg: -20, headingDeg: 80 }, 300)).toBeNull();
    expect(s.take({ pitchDeg: -21, headingDeg: 81 }, 400)).toMatchObject({ pitchDeg: -21 });
    expect(s.last).toMatchObject({ pitchDeg: -21, atMs: 400 });
  });

  it("lets the last heading stand in for one that was not read, for a while", () => {
    const s = steadyPitch();
    s.take({ pitchDeg: 5, headingDeg: 350 }, 0);
    expect(s.take({ pitchDeg: 5, headingDeg: null }, 500)?.headingDeg).toBe(350);
    expect(s.take(null, 600)).toBeNull();
    expect(s.take({ pitchDeg: 5, headingDeg: null }, 9000)?.headingDeg).toBeNull();
    // 359 to 2 is no jump.
    s.take({ pitchDeg: 5, headingDeg: 359 }, 9100);
    expect(s.take({ pitchDeg: 5, headingDeg: 2 }, 9200)?.headingDeg).toBe(2);
  });

  it("takes a distance that goes on from the last, or comes after a pause", () => {
    expect(steadyDistance(null, { distLs: 300 }, 0)).toBe(true);
    expect(steadyDistance({ distLs: 300, atMs: 0 }, { distLs: 250 }, 250)).toBe(true);
    expect(steadyDistance({ distLs: 300, atMs: 0 }, { distLs: 3000 }, 250)).toBe(false);
    expect(steadyDistance({ distLs: 300, atMs: 0 }, { distLs: 3000 }, 5001)).toBe(true);
  });
});
