/**
 * How often a predicted arrival star can be scooped (src/shared/scoopShare.ts; docs/plan-01122026-queue.md item 2):
 * read off the prediction, with the shares the app's own check measured on EDDN-scanned boxels.
 */
import { describe, expect, it } from "vitest";
import { scoopShare, withScoop } from "../src/shared/scoopShare.js";
import type { PredictedStarDTO } from "../src/shared/boxel.js";

const star = (p: Partial<PredictedStarDTO>): PredictedStarDTO => ({ cls: "B", right: 0.99, ...p });

describe("the scoop share of a predicted star", () => {
  it("is the star still being itself, and some of the rest, for a class with no stage", () => {
    // Mass code e, age not told, in the old zone: a quarter still themselves, few of the rest scoopable.
    expect(scoopShare("e", star({ alive: 0.26 }))).toBeCloseTo(0.26 + 0.74 * 0.06, 12);
    // With the age told, a star that is not itself is mostly a class told wrong: still scoopable.
    expect(scoopShare("e", star({ alive: 0.93, aged: "base" }))).toBeCloseTo(0.93 + 0.07 * 0.93, 12);
    expect(scoopShare("d", star({ cls: "F", alive: 0.97, aged: "height" }))).toBeCloseTo(0.97 + 0.03 * 0.38, 12);
    expect(scoopShare("c", star({ cls: "K", alive: 0.99 }))).toBeCloseTo(0.99 + 0.01 * 0.85, 12);
    expect(scoopShare("b", star({ cls: "M" }))).toBe(1);
    // Mass code b's L dwarfs cannot be scooped: only a star that is not itself may be.
    expect(scoopShare("b", star({ cls: "L", alive: 0.98 }))).toBeCloseTo(0.02 * 0.5, 12);
  });

  it("is the share measured for a stage, and for the types with odds of f to h, not what their odds promise", () => {
    expect(scoopShare("d", star({ stage: "neutron", aged: "base" }))).toBe(0);
    expect(scoopShare("d", star({ stage: "small", aged: "kind" }))).toBe(0.91);
    expect(scoopShare("e", star({ stage: "collapsed", aged: "base" }))).toBe(0.01);
    expect(scoopShare("e", star({ stage: "small", aged: "place" }))).toBe(0.91);
    // f's likeliest O / B star: its odds give scoopable 90 % and more, its stars are 73 %.
    expect(scoopShare("f", star({ odds: [{ key: "B", share: 0.6 }, { key: "O", share: 0.35 }] }))).toBe(0.73);
    expect(scoopShare("h", star({ stage: "wolfRayet", odds: [{ key: "W", share: 0.6 }] }))).toBe(0.24);
    // A dead or young stage no table has: not scoopable.
    expect(scoopShare("b", star({ stage: "tTauri" }))).toBe(0);
  });

  it("follows a young b or c star's T Tauri odds, and mass code a's mark", () => {
    const young = star({ cls: "M", youngTTauri: true, odds: [{ key: "M", share: 0.7 }, { key: "TTS", share: 0.2 }] });
    expect(scoopShare("b", young)).toBeCloseTo(0.8, 12);
    // A young L star with T Tauri odds: a third turn out M stars.
    expect(scoopShare("b", { ...young, cls: "L", odds: [{ key: "L", share: 0.7 }, { key: "TTS", share: 0.2 }] })).toBe(0.33);
    expect(scoopShare("a", star({ cls: "L/T/Y", right: 0.87, noScoop: true }))).toBeCloseTo(0.13, 12);
  });

  it("goes on the prediction with two decimals, and leaves a mass code without a rule alone", () => {
    expect(withScoop("e", star({ alive: 0.26 }))!.scoop).toBe(0.3);
    expect(withScoop("e", null)).toBeNull();
    expect(withScoop("f", star({ alive: 0.5 }))).toEqual(star({ alive: 0.5 }));
  });
});
