/** The files of the server's worker threads. */
import { existsSync } from "node:fs";
import path from "node:path";

/** Where this code runs from: build/app.cjs's folder in the app, src/server under tsx. */
function ownDir(): string {
  if (typeof __dirname === "string" && __dirname.length > 0) return __dirname;
  return process.argv[1] ? path.dirname(process.argv[1]) : process.cwd();
}

/** The worker's file beside the server: the bundle's (scripts/bundle.mjs) or the source under tsx; null without one. */
export function workerFile(bundle: string, source: string, dir = ownDir()): string | null {
  for (const name of [bundle, source]) {
    const p = path.join(dir, name);
    if (existsSync(p)) return p;
  }
  return null;
}
