/**
 * The owner's nudge test switch (owner 2026-12-05: "yes build the nudge test mode"; shared/ownerPhotoTargets.ts
 * NUDGE_TEST_WINDOWS): with it on, every gas giant he scans in a nudge range is a photo target (notice + banner). His exe
 * only (the route behind it answers 404 elsewhere). Kept in `owner-reports/nudge-test.json` beside his settings, so
 * it survives a restart.
 */
import { mkdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { resolveUserSettingsJsonPath } from "./paths.js";
import { writeFileAtomic } from "./atomicWrite.js";

let on: boolean | null = null;

const filePath = () => path.join(path.dirname(resolveUserSettingsJsonPath()), "owner-reports", "nudge-test.json");

export function nudgeTestOn(): boolean {
  if (on == null) {
    try {
      on = (JSON.parse(readFileSync(filePath(), "utf8")) as { on?: unknown }).on === true;
    } catch {
      on = false;
    }
  }
  return on;
}

export function setNudgeTest(v: boolean): boolean {
  on = v;
  const file = filePath();
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileAtomic(file, `${JSON.stringify({ on: v })}\n`, "utf8");
  return v;
}

/** Tests: forget the cached switch (the next read goes to the file). */
export function resetNudgeTest(): void {
  on = null;
}
