/**
 * Gas giants worth a System map photo (owner 2026-12-05: "build the photo list, only my exe"; src/shared and
 * src/server ownerPhotoTargets.ts): the open windows, the journal's screenshot counts, and the list for the boxel he
 * is in, here first.
 */
import { mkdtempSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { photoNoticeOf, photoWindowOf, repeatShotOf, repeatShotsIn } from "../src/shared/ownerPhotoTargets.js";
import { journalScreenshots, photoTargets, screenshotSystems } from "../src/server/ownerPhotoTargets.js";

describe("the open windows", () => {
  it("open only where shots are still few (re-done 2026-12-06 from 390 shots)", () => {
    expect(photoWindowOf("Helium gas giant", null)?.priority).toBe(1);
    expect(photoWindowOf("Water giant", 300)?.priority).toBe(1);
    expect(photoWindowOf("Sudarsky class V gas giant", 1420)?.why).toMatch(/olive/);
    expect(photoWindowOf("Sudarsky class V gas giant", 1600)).toBeNull();
    expect(photoWindowOf("Sudarsky class IV gas giant", 1415)?.priority).toBe(1);
    expect(photoWindowOf("Sudarsky class IV gas giant", 910)?.why).toMatch(/violet → dark red/);
    expect(photoWindowOf("Sudarsky class IV gas giant", 1000)).toBeNull();
    expect(photoWindowOf("Sudarsky class I gas giant", 78)?.why).toMatch(/ceiling jump/);
    expect(photoWindowOf("Sudarsky class I gas giant", 50)).toBeNull();
    expect(photoWindowOf("Gas giant with ammonia based life", null)?.priority).toBe(2);
    // Closed: class III everywhere, cold class I, water-based life under 223 K.
    expect(photoWindowOf("Sudarsky class III gas giant", 590)).toBeNull();
    expect(photoWindowOf("Sudarsky class I gas giant", 90)).toBeNull();
    expect(photoWindowOf("Gas giant with water based life", 180)).toBeNull();
    expect(photoWindowOf("Gas giant with water based life", 230)?.priority).toBe(2);
    // Exclusive bounds on the shown temperature: 74 and 81 K are outside the 75-80 K window.
    expect(photoWindowOf("Sudarsky class I gas giant", 74.4)).toBeNull();
    expect(photoWindowOf("Sudarsky class I gas giant", 80.4)?.priority).toBe(2);
    expect(photoWindowOf("Sudarsky class I gas giant", 81)).toBeNull();
    // A bounded window needs a temperature.
    expect(photoWindowOf("Sudarsky class V gas giant", null)).toBeNull();
    expect(photoWindowOf("Icy body", 100)).toBeNull();
  });

  it("the nudge test makes every class II a target, and only class II", () => {
    expect(photoWindowOf("Sudarsky class II gas giant", 200)).toBeNull();
    expect(photoWindowOf("Sudarsky class II gas giant", 200, true)?.priority).toBe(3);
    expect(photoWindowOf("Sudarsky class II gas giant", null, true)?.priority).toBe(3);
    expect(photoWindowOf("Sudarsky class II gas giant", 160, true)?.why).toMatch(/class II research/);
    // The other nudge ranges are closed (enough shots).
    expect(photoWindowOf("Sudarsky class III gas giant", 300, true)).toBeNull();
    expect(photoWindowOf("Sudarsky class III gas giant", 390, true)).toBeNull();
    expect(photoWindowOf("Sudarsky class I gas giant", 90, true)).toBeNull();
    // An open window wins over the nudge test.
    expect(photoWindowOf("Sudarsky class I gas giant", 78, true)?.priority).toBe(2);
    expect(photoNoticeOf({ planetClass: "Sudarsky class II gas giant", surfaceTemperature: 199.6 }, true)?.title).toBe("Nudge test photo: Class II 200 K");
    expect(photoNoticeOf({ planetClass: "Sudarsky class II gas giant", surfaceTemperature: 199.6 })).toBeNull();
  });

  it("opens ±6 K round each class III rung crossing of 700 K and ±12 K round class IV's (ladder tests 2026-12-07)", () => {
    const III = "Sudarsky class III gas giant";
    const IV = "Sudarsky class IV gas giant";
    for (const c of [520, 550, 580, 610, 640, 670, 700]) {
      expect(photoWindowOf(III, c - 6)?.priority).toBe(1);
      expect(photoWindowOf(III, c)?.why).toMatch(new RegExp(`at ${c} K`));
      expect(photoWindowOf(III, c + 6.4)?.priority).toBe(1);
      expect(photoWindowOf(III, c + 7)).toBeNull();
    }
    expect(photoWindowOf(III, 580)?.why).toMatch(/rung 5 crosses/);
    expect(photoWindowOf(III, 610)?.why).toMatch(/rung 4 crosses/);
    expect(photoWindowOf(III, 535)).toBeNull();
    expect(photoWindowOf(IV, 838)?.why).toMatch(/rung 2 crosses the 900 K border/);
    expect(photoWindowOf(IV, 870)).toBeNull();
    expect(photoWindowOf(IV, 1140)?.priority).toBe(1);
    expect(photoWindowOf(IV, 1225)).toBeNull();
    expect(photoWindowOf(IV, 1262)?.why).toMatch(/rung 4 crosses the 1,400 K border at 1250 K/);
    expect(photoWindowOf(IV, 1350)?.why).toMatch(/rung 2/);
    expect(photoWindowOf(IV, 1390)?.why).toMatch(/1,365 K and up/);
    expect(photoWindowOf("Sudarsky class I gas giant", 33)?.why).toMatch(/under 36 K/);
    expect(photoWindowOf("Sudarsky class I gas giant", 36)).toBeNull();
  });

  it("marks a ringed body and lists the repeat shots", () => {
    const n = photoNoticeOf({ planetClass: "Sudarsky class III gas giant", surfaceTemperature: 612, ringed: true });
    expect(n?.title).toBe("Photo ★: Class III 612 K");
    expect(n?.why).toMatch(/ringed \(a ringless one counts more\)$/);
    expect(photoNoticeOf({ planetClass: "Sudarsky class III gas giant", surfaceTemperature: 612 })?.why).not.toMatch(/ringed/);
    expect(repeatShotOf("dryi aoc no-q e5-123 2")?.why).toMatch(/shot 0148/);
    expect(repeatShotOf("Dryi Aoc NO-Q e5-123 1")).toBeNull();
    expect(repeatShotsIn("Sifi VP-O d6-10").map((r) => r.body)).toEqual(["Sifi VP-O d6-10 AB 5"]);
    expect(repeatShotsIn("Dryi Aoc NO-Q e5-1")).toEqual([]);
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
  });

  it("nothing without a current system", () => {
    expect(photoTargets({ ...(store as object), currentSystemAddress: null, currentSystem: null } as never, new Map()).rows).toEqual([]);
  });
});
