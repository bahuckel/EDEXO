/**
 * Runs one of the scripts that read the journal merge cache with the app's own Node:
 *
 *   node scripts/in-electron.mjs scripts/rank-probe.ts [arguments]
 *
 * The app writes the cache with Electron's V8, whose format plain Node cannot always read ("invalid or unsupported
 * version"). Electron run as Node reads what the app wrote, whichever version is installed here.
 */
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";

const args = process.argv.slice(2);
if (!args.length) {
  console.error("Usage: node scripts/in-electron.mjs <script.ts> [arguments]");
  process.exit(1);
}
// In plain Node the package is the path of its executable.
const electron = createRequire(import.meta.url)("electron");
const r = spawnSync(electron, ["--import", "tsx", ...args], {
  stdio: "inherit",
  env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" },
});
if (r.error) console.error(r.error.message);
process.exit(r.status ?? 1);
