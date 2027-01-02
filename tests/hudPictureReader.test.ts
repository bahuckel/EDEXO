/**
 * The reader of the game's HUD as EDEXO's DLL hands it over (shared/hudPictureReader.ts), on a HUD drawn for it with
 * made-up numbers. On recordings of the game itself it read 67 headings and 65 pitches checked by eye, all right.
 */
import { describe, expect, it } from "vitest";
import { readHudPicture } from "../src/shared/hudPictureReader.js";
import { drawHud, type DrawnHud } from "./drawHudPicture.js";

const HUD: DrawnHud = {
  pitchDeg: -12.3,
  rollDeg: 8,
  pitchBox: "-12",
  headingDeg: 247.4,
  headingBox: "247",
  height: "1.23km",
  latitude: "-12.3456°",
  longitude: "98.7651°",
  gravity: "0.21G",
};
const NOTHING = { pitch: null, heading: null, latitude: null, longitude: null, altitudeM: null, gravityG: null };
const near = (got: number | undefined, want: number, give = 0.2) => expect(Math.abs((got ?? NaN) - want), `${got}, wanted ${want}`).toBeLessThanOrEqual(give);

describe("the numbers on the game's HUD", () => {
  it("reads all of them, the pitch and the heading to a fraction of a degree", () => {
    const r = readHudPicture(drawHud(HUD));
    near(r.pitch?.pitchDeg, -12.3);
    near(r.pitch?.rollDeg, 8, 0.5);
    expect(r.pitch?.boxDeg).toBe(-12);
    near(r.heading?.headingDeg, 247.4);
    expect(r).toMatchObject({ latitude: -12.3456, longitude: 98.7651, altitudeM: 1230, gravityG: 0.21 });
  });

  it("says where the nose points and how large a degree is, for the marks over the game", () => {
    const { pitch } = readHudPicture(drawHud(HUD));
    near(pitch?.centre.fx, 0.5, 0.002);
    near(pitch?.centre.fy, 0.51, 0.002);
    near(pitch?.pxPerDeg ?? undefined, 1224 * 0.049 * 3.72 * 0.0984, 0.3);
  });

  it.each([
    { pitchDeg: 34.6, pitchBox: "34", rollDeg: -41, headingDeg: 3.2, headingBox: "3" },
    { pitchDeg: -58.1, pitchBox: "-58", rollDeg: 172, headingDeg: 358.9, headingBox: "359" },
    { pitchDeg: 0.4, pitchBox: "0", rollDeg: 0, headingDeg: 90, headingBox: "90" },
    { pitchDeg: 68.5, pitchBox: "68", rollDeg: -15, headingDeg: 180.5, headingBox: "181" },
  ])("at a pitch of $pitchDeg, rolled by $rollDeg, heading $headingDeg", (pose) => {
    const r = readHudPicture(drawHud({ ...HUD, ...pose }));
    near(r.pitch?.pitchDeg, pose.pitchDeg);
    near(r.pitch?.rollDeg, pose.rollDeg, 0.5);
    near(r.heading?.headingDeg, pose.headingDeg);
  });

  it.each([
    { pitchDeg: 58.7, pitchBox: "58", rollDeg: 179 },
    { pitchDeg: 81.2, pitchBox: "81", rollDeg: -165 },
    { pitchDeg: -74.4, pitchBox: "-74", rollDeg: 128 },
    { pitchDeg: 2.6, pitchBox: "2", rollDeg: 180 },
    // The box still says what was: the ladder's numbers tell.
    { pitchDeg: 76.1, pitchBox: "73", rollDeg: -176 },
    { pitchDeg: 76.1, pitchBox: "73", rollDeg: 4 },
  ])("upside down the ladder counts the other way: $pitchDeg, rolled by $rollDeg", ({ rollDeg, ...pose }) => {
    const r = readHudPicture(drawHud({ ...HUD, ...pose, rollDeg }));
    near(r.pitch?.pitchDeg, pose.pitchDeg);
    near(Math.abs((((r.pitch?.rollDeg ?? NaN) - rollDeg + 540) % 360) - 180), 0, 0.5);
  });

  it("with the HUD hanging lower, as it does when the ship climbs hard", () => {
    const r = readHudPicture(drawHud(HUD, { sway: 0.12 }));
    near(r.pitch?.pitchDeg, -12.3);
    expect(r).toMatchObject({ latitude: -12.3456, longitude: 98.7651, altitudeM: 1230, gravityG: 0.21 });
  });

  it("on other screens, and with the HUD turned down in the game", () => {
    for (const screen of [{ screenW: 1920, screenH: 1080 }, { screenW: 3840, screenH: 2160 }, { bright: 0.45 }]) {
      const r = readHudPicture(drawHud(HUD, screen));
      near(r.pitch?.pitchDeg, -12.3);
      near(r.heading?.headingDeg, 247.4);
      expect(r, JSON.stringify(screen)).toMatchObject({ latitude: -12.3456, longitude: 98.7651, altitudeM: 1230, gravityG: 0.21 });
    }
  });

  it("reads the place on the planet wherever it is, or says nothing", () => {
    let read = 0;
    for (let i = 0; i < 14; i++) {
      const latitude = Number((-61.2345 + i * 9.1739).toFixed(4));
      const longitude = Number((-171.7312 + i * 23.3391).toFixed(4));
      const r = readHudPicture(drawHud({ height: "845m", latitude: `${latitude.toFixed(4)}°`, longitude: `${longitude.toFixed(4)}°` }));
      if (r.latitude == null) continue;
      expect(r).toMatchObject({ latitude, longitude, altitudeM: 845 });
      read++;
    }
    expect(read).toBeGreaterThan(11);
  });

  it("gives what is there, and nothing of what is not", () => {
    expect(readHudPicture(drawHud({}))).toEqual(NOTHING);
    const inSpace = readHudPicture(drawHud({ headingDeg: 40, headingBox: "40" }));
    expect({ ...inSpace, heading: null }).toEqual(NOTHING);
    near(inSpace.heading?.headingDeg, 40);
    expect(readHudPicture(drawHud({ ...HUD, latitude: undefined }))).toMatchObject({ latitude: null, longitude: null, altitudeM: 1230 });
  });

  it("does not take a latitude no planet has", () => {
    expect(readHudPicture(drawHud({ ...HUD, latitude: "-92.3456°" }))).toMatchObject({ latitude: null, longitude: null, altitudeM: 1230 });
  });

  it("reads nothing where a map or a menu fills the picture with light", () => {
    const pic = drawHud(HUD);
    for (let i = 0; i < pic.ink.length; i++) if ((i % pic.w) % 8 < 4 && Math.floor(i / pic.w) % 8 < 4) pic.ink[i] = 230;
    expect(readHudPicture(pic)).toEqual(NOTHING);
  });
});
