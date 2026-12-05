/**
 * The nudge test switch (src/server/ownerNudgeTest.ts; owner 2026-12-05: "yes build the nudge test mode"): off by
 * default, kept in owner-reports/nudge-test.json beside the settings, read back after a restart.
 */
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { nudgeTestOn, resetNudgeTest, setNudgeTest } from "../src/server/ownerNudgeTest.js";
import { resolveUserSettingsJsonPath } from "../src/server/paths.js";

describe("the nudge test switch", () => {
  it("is off until set, and the file keeps it across a restart", () => {
    resetNudgeTest();
    expect(nudgeTestOn()).toBe(false);
    setNudgeTest(true);
    const file = path.join(path.dirname(resolveUserSettingsJsonPath()), "owner-reports", "nudge-test.json");
    expect(existsSync(file)).toBe(true);
    expect(JSON.parse(readFileSync(file, "utf8"))).toEqual({ on: true });
    resetNudgeTest();
    expect(nudgeTestOn()).toBe(true);
    setNudgeTest(false);
    resetNudgeTest();
    expect(nudgeTestOn()).toBe(false);
  });
});
