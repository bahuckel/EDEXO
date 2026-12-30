/**
 * Full garbage collections at the moments V8 does not choose itself.
 *
 * V8 lets a heap grow while the server is busy and tidies up when it is idle. With the game running the server is never
 * idle: it reads the ship's status several times a second, and looking at a few dozen systems left it at 650 MB with
 * 320 MB in use. So a big job that lets go of its leftovers asks for a collection ({@link collectGarbageSoon}), and
 * {@link keepHeapTidy} looks every minute whether the heap has grown well past what the last collection left. Buffers
 * count too: they lie outside the heap, and V8 lets used ones lie there (1.9 GB of them beside 275 MB in the heap).
 *
 * The collection is V8's "last resort" kind: it packs what is left together and hands the emptied pages back to the
 * system. Measured after the same use: 185 MB handed back in 236 ms on a slow core, against 12 MB in 99 ms for the plain
 * one. The server has a process of its own, so the windows do not wait for it.
 *
 * `gc` is switched on at run time (`--expose-gc` through v8.setFlagsFromString, then taken from a fresh context):
 * Electron's utility process ignores V8 flags in `execArgv`, and this way the console server has it too. Where it
 * cannot be had, this does nothing and V8 collects as it sees fit.
 */
import v8 from "node:v8";
import vm from "node:vm";

type Gc = (how?: { type: "major"; flavor: "last-resort" }) => void;

const DELAY_MS = 3000;
/** How often the heap is looked at, how long after a collection the next may come, and how much it must have grown. */
const LOOK_MS = 60_000;
const REST_MS = 3 * 60_000;
const GROWN_BYTES = 64 * 1048576;

let timer: ReturnType<typeof setTimeout> | null = null;
let exposed: Gc | null | undefined;
/** What the last collection left in use, and when it ran. */
let left = { bytes: 0, at: 0 };

function exposedGc(): Gc | null {
  if (exposed !== undefined) return exposed;
  const own = (globalThis as { gc?: Gc }).gc;
  if (typeof own === "function") return (exposed = own);
  try {
    v8.setFlagsFromString("--expose-gc");
    const gc: unknown = vm.runInNewContext("gc");
    exposed = typeof gc === "function" ? (gc as Gc) : null;
  } catch {
    exposed = null;
  }
  return exposed;
}

const inUse = (): number => v8.getHeapStatistics().used_heap_size + process.memoryUsage().external;

function collect(gc: Gc, used: () => number = inUse): void {
  gc({ type: "major", flavor: "last-resort" });
  left = { bytes: used(), at: Date.now() };
}

/** A full collection a few seconds from now (after the job's last writes and pushes); calls in between share one. */
export function collectGarbageSoon(gc: Gc | null = exposedGc()): void {
  if (typeof gc !== "function" || timer) return;
  timer = setTimeout(() => {
    timer = null;
    collect(gc);
  }, DELAY_MS);
  // Never the reason a process stays alive.
  (timer as { unref?: () => void }).unref?.();
}

/** Looks at the heap now and then, and collects when it has grown past what the last collection left. Returns its stop. */
export function keepHeapTidy(gc: Gc | null = exposedGc(), used: () => number = inUse): () => void {
  if (typeof gc !== "function") return () => undefined;
  const look = setInterval(() => {
    if (Date.now() - left.at < REST_MS || used() < left.bytes + GROWN_BYTES) return;
    collect(gc, used);
  }, LOOK_MS);
  (look as { unref?: () => void }).unref?.();
  return () => clearInterval(look);
}
