/**
 * Gas giants worth a System map photo (owner 2026-12-05: "build the photo list, only my exe"; src/shared and
 * src/server ownerPhotoTargets.ts): the open windows, the journal's screenshot counts, and the list for the boxel he
 * is in, here first.
 */
import { mkdtempSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { PHOTO_ALERTS_ON, photoNoticeOf, photoWindowOf, repeatShotOf, repeatShotsIn, starSide } from "../src/shared/ownerPhotoTargets.js";
import { brightestStarClass, journalScreenshots, photoTargets, screenshotSystems } from "../src/server/ownerPhotoTargets.js";

describe("the open windows", () => {
  it("are switched off: the owner DLL's palettes took over (owner 2026-12-19); the windows stay for later", () => {
    expect(PHOTO_ALERTS_ON).toBe(false);
  });

  it("open only where ringless shots are still few (re-done 2026-12-08 from 929 shots)", () => {
    expect(photoWindowOf("Helium gas giant", null)).toBeNull();
    expect(photoWindowOf("Water giant", 300)?.priority).toBe(1);
    // Closed 2026-12-11: helium-rich giants draw at their own temperature (Fable review §15, 15 of 15).
    expect(photoWindowOf("Helium rich gas giant", 500)).toBeNull();
    expect(photoWindowOf("Sudarsky class V gas giant", 1420)?.why).toMatch(/olive/);
    expect(photoWindowOf("Sudarsky class V gas giant", 1600)).toBeNull();
    expect(photoWindowOf("Sudarsky class IV gas giant", 1415)?.priority).toBe(1);
    expect(photoWindowOf("Sudarsky class I gas giant", 78)?.why).toMatch(/ceiling jump/);
    expect(photoWindowOf("Sudarsky class I gas giant", 50)).toBeNull();
    // Closed 2026-12-08 (enough shots): class IV 887-925 and 1,137-1,215 K, class I under 36 and 137-150 K,
    // ammonia-based life, water-based life 223-250 K, the class III rung crossings of 700 K.
    expect(photoWindowOf("Sudarsky class IV gas giant", 910)).toBeNull();
    expect(photoWindowOf("Sudarsky class IV gas giant", 1140)).toBeNull();
    expect(photoWindowOf("Sudarsky class I gas giant", 33)).toBeNull();
    expect(photoWindowOf("Sudarsky class I gas giant", 140)).toBeNull();
    expect(photoWindowOf("Gas giant with ammonia based life", null)).toBeNull();
    expect(photoWindowOf("Gas giant with water based life", 230)).toBeNull();
    for (const c of [520, 640, 670, 700]) expect(photoWindowOf("Sudarsky class III gas giant", c)).toBeNull();
    // Exclusive bounds on the shown temperature: 74 and 81 K are outside the 75-80 K window.
    expect(photoWindowOf("Sudarsky class I gas giant", 74.4)).toBeNull();
    expect(photoWindowOf("Sudarsky class I gas giant", 80.4)?.priority).toBe(2);
    expect(photoWindowOf("Sudarsky class I gas giant", 81)).toBeNull();
    // A bounded window needs a temperature.
    expect(photoWindowOf("Sudarsky class V gas giant", null)).toBeNull();
    expect(photoWindowOf("Icy body", 100)).toBeNull();
  });

  it("asks for class III near the blue -> neutral switch only under the star that is still open (plan §76)", () => {
    const III = "Sudarsky class III gas giant";
    // 545-562 K: only under a cooler star (or an unknown one).
    expect(photoWindowOf(III, 550, false, "K1")?.why).toMatch(/cooler star/);
    expect(photoWindowOf(III, 550, false, "A8")?.why).toMatch(/cooler star/);
    expect(photoWindowOf(III, 550, false, null)?.why).toMatch(/cooler star/);
    expect(photoWindowOf(III, 550, false, "B0")).toBeNull();
    expect(photoWindowOf(III, 550, false, "A0")).toBeNull();
    expect(photoWindowOf(III, 544, false, "K1")).toBeNull();
    // 563-572 K: both known now.
    expect(photoWindowOf(III, 566, false, "K1")).toBeNull();
    expect(photoWindowOf(III, 566, false, "B0")).toBeNull();
    // 573-577 K: only under a B / early-A star.
    expect(photoWindowOf(III, 575, false, "B0")?.why).toMatch(/hot edge/);
    expect(photoWindowOf(III, 575, false, "G2")).toBeNull();
    expect(photoWindowOf(III, 578, false, "B0")).toBeNull();
    expect(photoNoticeOf({ planetClass: III, surfaceTemperature: 575, star: "B1" })?.title).toBe("Photo ★: Class III 575 K");
    expect(photoNoticeOf({ planetClass: III, surfaceTemperature: 575, star: "K3" })).toBeNull();
  });

  it("asks for class III at the edges of the wisp bands (plan §77)", () => {
    const III = "Sudarsky class III gas giant";
    expect(photoWindowOf(III, 603)?.why).toMatch(/top edge of the 582-603 K wisp band/);
    expect(photoWindowOf(III, 610.4)?.why).toMatch(/603-610 K/);
    expect(photoWindowOf(III, 611)?.why).toMatch(/always clear/);
    expect(photoWindowOf(III, 633)?.why).toMatch(/611-633 K/);
    expect(photoWindowOf(III, 634)).toBeNull();
    expect(photoWindowOf(III, 650, false, "B0")?.why).toMatch(/rung 2/);
    expect(photoWindowOf(III, 661)).toBeNull();
    expect(photoWindowOf(III, 718)?.why).toMatch(/681-718 K wisp band/);
    expect(photoWindowOf(III, 741)?.priority).toBe(1);
    expect(photoWindowOf(III, 742)).toBeNull();
    expect(photoWindowOf(III, 602)).toBeNull();
  });

  it("sorts star classes into hot and cool, and finds the brightest star", () => {
    // The look's own switchSide (review 2026-12-10): giant forms are "other" (null) there, an A without subclass cool.
    expect(["O5", "B0", "A0", "A3"].map(starSide)).toEqual(["hot", "hot", "hot", "hot"]);
    expect(["A", "A4", "A8", "F5", "G2", "K", "M4", "TTS4", "L3"].map(starSide)).toEqual(Array(9).fill("cool"));
    expect(["AeBe6", "N0", "DA4", "H", "B_BlueWhiteSuperGiant", "M_RedGiant", "", null].map(starSide)).toEqual(Array(8).fill(null));
    expect(
      brightestStarClass([
        { starType: "AeBe", subclass: 6, radius: 1.5e9, surfaceTemperature: 9_000 },
        { starType: "B", subclass: 0, radius: 2e9, surfaceTemperature: 30_000 },
        { starType: undefined, radius: 9e9, surfaceTemperature: 100_000 },
      ]),
    ).toBe("B0");
    expect(brightestStarClass([])).toBeNull();
  });

  it("keeps class IV round the 1,400 K crossings", () => {
    const IV = "Sudarsky class IV gas giant";
    expect(photoWindowOf(IV, 838)?.why).toMatch(/rung 2 crosses the 900 K border/);
    expect(photoWindowOf(IV, 870)).toBeNull();
    expect(photoWindowOf(IV, 1225)).toBeNull();
    expect(photoWindowOf(IV, 1262)?.why).toMatch(/rung 4 crosses the 1,400 K border at 1250 K, 4 shots/);
    expect(photoWindowOf(IV, 1300)?.why).toMatch(/rung 3/);
    expect(photoWindowOf(IV, 1350)?.why).toMatch(/rung 2/);
    expect(photoWindowOf(IV, 1390)?.why).toMatch(/1,365 K and up/);
  });

  it("the nudge test makes every class II a target, and only class II", () => {
    expect(photoWindowOf("Sudarsky class II gas giant", 200)).toBeNull();
    expect(photoWindowOf("Sudarsky class II gas giant", 200, true)?.priority).toBe(3);
    expect(photoWindowOf("Sudarsky class II gas giant", null, true)?.priority).toBe(3);
    expect(photoWindowOf("Sudarsky class II gas giant", 160, true)?.why).toMatch(/class II seed research/);
    expect(photoWindowOf("Sudarsky class III gas giant", 300, true)).toBeNull();
    expect(photoWindowOf("Sudarsky class I gas giant", 90, true)).toBeNull();
    // An open window wins over the nudge test.
    expect(photoWindowOf("Sudarsky class I gas giant", 78, true)?.priority).toBe(2);
    expect(photoNoticeOf({ planetClass: "Sudarsky class II gas giant", surfaceTemperature: 199.6 }, true)?.title).toBe("Class II photo: Class II 200 K");
    expect(photoNoticeOf({ planetClass: "Sudarsky class II gas giant", surfaceTemperature: 199.6 })).toBeNull();
  });

  it("never asks for a ringed body (not measured: owner 2026-12-08), and the repeat list is done", () => {
    expect(photoNoticeOf({ planetClass: "Sudarsky class III gas giant", surfaceTemperature: 575, ringed: true })).toBeNull();
    expect(photoNoticeOf({ planetClass: "Sudarsky class II gas giant", surfaceTemperature: 200, ringed: true }, true)).toBeNull();
    expect(photoNoticeOf({ planetClass: "Sudarsky class III gas giant", surfaceTemperature: 575 })?.title).toBe("Photo ★: Class III 575 K");
    expect(repeatShotOf("dryi aoc no-q e5-123 2")).toBeNull();
    expect(repeatShotsIn("Sifi VP-O d6-10")).toEqual([]);
  });
});

describe("the journal's screenshots", () => {
  it("counts the shots per system, every journal", async () => {
    const line = (sys: string) => `{ "timestamp":"2026-12-05T17:22:06Z", "event":"Screenshot", "Filename":"\\\\ED_Pictures\\\\Screenshot_0150.bmp", "System":"${sys}", "Body":"${sys}" }`;
    expect(screenshotSystems([line("A"), '{ "event":"FSDJump" }', line("B"), line("A")].join("\r\n"))).toEqual(["A", "B", "A"]);
    const dir = mkdtempSync(path.join(os.tmpdir(), "edexo-shots-"));
    writeFileSync(path.join(dir, "Journal.2026-12-04T100000.01.log"), line("Dryi Aoc NO-Q e5-123"));
    writeFileSync(path.join(dir, "Journal.2026-12-05T100000.01.log"), `${line("Dryi Aoc NO-Q e5-123")}\n${line("Other")}\n`);
    expect([...(await journalScreenshots(dir))]).toEqual([
      ["dryi aoc no-q e5-123", 2],
      ["other", 1],
    ]);
  });
});

describe("the list", () => {
  const gg = (bodyId: number, bodyName: string, planetClass: string, t: number, he: number, ls: number) => ({
    bodyId,
    bodyName,
    planetClass,
    surfaceTemperature: t,
    distanceFromArrivalLs: ls,
    atmosphereComposition: [
      { Name: "Hydrogen", Percent: 100 - he },
      { Name: "Helium", Percent: he },
    ],
  });
  const scans = new Map<number, unknown[]>([
    [1, [gg(1, "Test AB-C e5-1 1", "Sudarsky class III gas giant", 450, 25.9, 900), gg(2, "Test AB-C e5-1 2", "Sudarsky class I gas giant", 78, 25.9, 1500)]],
    [2, [gg(1, "Test AB-C e5-2 1", "Sudarsky class V gas giant", 1420, 26.1, 4000), { bodyId: 2, bodyName: "Test AB-C e5-2 2", planetClass: "Icy body" }]],
  ]);
  const store = {
    currentSystemAddress: 2,
    currentSystem: "Test AB-C e5-2",
    visitedSystems: new Map([
      [1, "Test AB-C e5-1"],
      [2, "Test AB-C e5-2"],
      [3, "Elsewhere AB-C e5-9"],
    ]),
    liveScansInSystem: (a: number) => scans.get(a) ?? [],
    soldScansInSystem: () => [],
  } as never;

  it("lists the boxel's gas giants in an open window, the system he is in first, a low-helium boxel marked", () => {
    const r = photoTargets(store, new Map([["test ab-c e5-1", 3]]));
    expect(r).toMatchObject({ boxel: "Test AB-C e5", system: "Test AB-C e5-2", gasGiants: 3, lowHelium: true });
    expect(r.boxelHelium).toBe(26);
    expect(r.rows.map((x) => [x.body, x.priority, x.here, x.shots])).toEqual([
      ["Test AB-C e5-2 1", 1, true, 0],
      ["Test AB-C e5-1 2", 2, false, 3],
    ]);
  });

  it("with the nudge test on, the boxel's class II join the list and are counted", () => {
    const withII = new Map(scans);
    withII.set(2, [...(scans.get(2) ?? []), gg(3, "Test AB-C e5-2 3", "Sudarsky class II gas giant", 205, 26.1, 2500)]);
    const s = { ...(store as object), liveScansInSystem: (a: number) => withII.get(a) ?? [] } as never;
    expect(photoTargets(s, new Map())).toMatchObject({ nudgeTest: false, classII: 1 });
    expect(photoTargets(s, new Map()).rows.map((x) => x.body)).not.toContain("Test AB-C e5-2 3");
    const r = photoTargets(s, new Map(), true);
    expect(r).toMatchObject({ nudgeTest: true, classII: 1 });
    expect(r.rows.find((x) => x.body === "Test AB-C e5-2 3")).toMatchObject({ priority: 3, here: true });
    // A ringed one is counted but not listed (not measured).
    withII.set(2, [...(withII.get(2) ?? []), { ...gg(4, "Test AB-C e5-2 4", "Sudarsky class II gas giant", 190, 26.1, 2600), rings: [{ Name: "A Ring" }] }]);
    const r2 = photoTargets(s, new Map(), true);
    expect(r2.classII).toBe(2);
    expect(r2.rows.map((x) => x.body)).not.toContain("Test AB-C e5-2 4");
  });

  it("nothing without a current system", () => {
    expect(photoTargets({ ...(store as object), currentSystemAddress: null, currentSystem: null } as never, new Map()).rows).toEqual([]);
  });
});
