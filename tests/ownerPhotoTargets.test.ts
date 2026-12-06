/**
 * Gas giants worth a System map photo (owner 2026-12-05: "build the photo list, only my exe"; src/shared and
 * src/server ownerPhotoTargets.ts): the open windows, the journal's screenshot counts, and the list for the boxel he
 * is in, here first.
 */
import { mkdtempSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { photoNoticeOf, photoWindowOf } from "../src/shared/ownerPhotoTargets.js";
import { journalScreenshots, photoTargets, screenshotSystems } from "../src/server/ownerPhotoTargets.js";

describe("the open windows", () => {
  it("a class nobody shot is always worth it; an edge only at its temperatures", () => {
    expect(photoWindowOf("Sudarsky class I gas giant", 90)?.priority).toBe(1);
    expect(photoWindowOf("Gas giant with water based life", null)?.priority).toBe(1);
    expect(photoWindowOf("Sudarsky class III gas giant", 590)?.why).toMatch(/blue → grey/);
    expect(photoWindowOf("Sudarsky class III gas giant", 660)?.why).toMatch(/maroon/);
    expect(photoWindowOf("Sudarsky class III gas giant", 450)).toBeNull();
    expect(photoWindowOf("Sudarsky class III gas giant", null)).toBeNull();
    expect(photoWindowOf("Sudarsky class IV gas giant", 900)).toBeNull();
    expect(photoWindowOf("Sudarsky class IV gas giant", 1250)?.priority).toBe(2);
    // The bounds are the shots themselves: a body already shot there is not listed again.
    expect(photoWindowOf("Sudarsky class III gas giant", 603)).toBeNull();
    expect(photoWindowOf("Sudarsky class IV gas giant", 1230)).toBeNull();
    expect(photoWindowOf("Sudarsky class III gas giant", 602)?.priority).toBe(2);
    // Shots 0157 (641 K, pale), 0163 (265 K, blue) and 0171 (256 K, blue) closed those ends.
    expect(photoWindowOf("Sudarsky class III gas giant", 641)).toBeNull();
    expect(photoWindowOf("Sudarsky class III gas giant", 256)).toBeNull();
    expect(photoWindowOf("Sudarsky class III gas giant", 250)?.priority).toBe(2);
    expect(photoWindowOf("Icy body", 100)).toBeNull();
  });

  it("the nudge test makes every class II a target; a class II at an open edge keeps its edge", () => {
    expect(photoWindowOf("Sudarsky class II gas giant", 200)).toBeNull();
    expect(photoWindowOf("Sudarsky class II gas giant", 200, true)?.priority).toBe(3);
    expect(photoWindowOf("Sudarsky class II gas giant", null, true)?.priority).toBe(3);
    expect(photoWindowOf("Sudarsky class II gas giant", 160, true)?.priority).toBe(2);
    expect(photoWindowOf("Sudarsky class III gas giant", 450, true)).toBeNull();
    // Every nudge range, always and maybe; outside them nothing (bounds [from, to)).
    expect(photoWindowOf("Sudarsky class III gas giant", 300, true)?.why).toMatch(/always nudged/);
    expect(photoWindowOf("Sudarsky class III gas giant", 300)).toBeNull();
    expect(photoWindowOf("Sudarsky class III gas giant", 390, true)?.why).toMatch(/maybe nudged/);
    expect(photoWindowOf("Sudarsky class III gas giant", 415, true)).toBeNull();
    expect(photoWindowOf("Sudarsky class I gas giant", 90, true)?.priority).toBe(1); // class I: nobody shot one yet (★ wins)
    expect(photoWindowOf("Sudarsky class III gas giant", null, true)).toBeNull();
    // The nudge ranges read the real temperature, the edge windows the shown one (review 2026-12-05 night).
    expect(photoWindowOf("Sudarsky class III gas giant", 364.6, true)?.why).toMatch(/under 365 K/);
    expect(photoWindowOf("Sudarsky class III gas giant", 602.7)).toBeNull();
    expect(photoNoticeOf({ planetClass: "Sudarsky class II gas giant", surfaceTemperature: 199.6 }, true)?.title).toBe("Nudge test photo: Class II 200 K");
    expect(photoNoticeOf({ planetClass: "Sudarsky class II gas giant", surfaceTemperature: 199.6 })).toBeNull();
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
    [1, [gg(1, "Test AB-C e5-1 1", "Sudarsky class III gas giant", 450, 25.9, 900), gg(2, "Test AB-C e5-1 2", "Sudarsky class III gas giant", 595, 25.9, 1500)]],
    [2, [gg(1, "Test AB-C e5-2 1", "Sudarsky class I gas giant", 90, 26.1, 4000), { bodyId: 2, bodyName: "Test AB-C e5-2 2", planetClass: "Icy body" }]],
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
