/**
 * The owner's research tools (owner 2026-12-05: "Only in my .exe, not shipping to others"; docs/plan-1.4.5.md §4l).
 * On only where `owner-tools.flag` sits in the app's root (the packaged resources folder: scripts/dist-win.mjs writes it
 * into win-unpacked when EDEXO_OWNER_TOOLS=1, never into the installer or the portable exe), or with
 * EDEXO_OWNER_TOOLS=1 in the environment (a developer tree, tests). A release build has neither: its routes answer 404
 * and Options shows nothing.
 */
import { existsSync } from "node:fs";
import path from "node:path";

export const OWNER_TOOLS_FLAG = "owner-tools.flag";

const cache = new Map<string, boolean>();

export function ownerToolsOn(root: string): boolean {
  if (process.env.EDEXO_OWNER_TOOLS === "1") return true;
  let on = cache.get(root);
  if (on == null) {
    on = existsSync(path.join(root, OWNER_TOOLS_FLAG));
    cache.set(root, on);
  }
  return on;
}

/** Tests: forget what was looked up. */
export function resetOwnerToolsGate(): void {
  cache.clear();
}
