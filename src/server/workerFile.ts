/** The files of the server's worker threads. */
import { existsSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { Worker } from "node:worker_threads";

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

/** Starts one. From source the thread needs tsx of its own: the one the server runs under does not reach into it. */
export function startWorker(file: string, workerData: unknown): Worker {
  if (!file.endsWith(".ts")) return new Worker(file, { workerData });
  const start = `import("tsx/esm/api").then((t) => (t.register(), import(${JSON.stringify(pathToFileURL(file).href)})))`;
  return new Worker(start, { eval: true, workerData });
}
