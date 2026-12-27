/**
 * The page's side of the ground worker: asks for pictures of the header's ground, one at a time, the newest request
 * first (while the window is dragged wider every size but the last is out of date before it is drawn).
 */
import type { GroundScene } from "./ground3d";
import type { SunAt } from "./groundGl";
import type { GroundDone, GroundJob } from "./groundWorker";

/** `id`: the ground this picture is of, to name it as the one on show when the next is asked for. */
type Done = (picture: ImageBitmap | null, id: number) => void;
interface Ask {
  job: GroundJob;
  done: Done;
}

let worker: Worker | null = null;
/** This computer cannot draw it (no worker, no WebGL2): asked once, then the page keeps to its flat land. */
let never = typeof Worker === "undefined" || typeof OffscreenCanvas === "undefined";
let ids = 0;
let now: Ask | null = null;
let next: Ask | null = null;

export const groundPossible = (): boolean => !never;

function send(): void {
  if (now || !next || !worker) return;
  now = next;
  next = null;
  worker.postMessage(now.job);
}

function giveUp(): void {
  never = true;
  worker?.terminate();
  worker = null;
  const waiting = [now, next];
  now = next = null;
  for (const a of waiting) a?.done(null, a.job.id);
}

/** Nobody shows it for now (the picture is Off or Calm): its worker and all it holds on the graphics card go. */
export function closeGround(): void {
  worker?.terminate();
  worker = null;
  now = next = null;
}

export const openGroundWorker = (): Worker => new Worker(new URL("./groundWorker.ts", import.meta.url), { type: "module" });

function open(): void {
  if (worker || never) return;
  try {
    worker = openGroundWorker();
    worker.onmessage = (e: MessageEvent<GroundDone>) => {
      const { picture } = e.data;
      if (!picture) {
        giveUp();
        return;
      }
      const was = now;
      now = null;
      if (was && was.job.id === e.data.id) was.done(picture, was.job.id);
      else picture.close();
      send();
    };
    worker.onerror = giveUp;
  } catch {
    giveUp();
  }
}

/**
 * Asks for a new ground (`scene`; `after` is the one on show) or for the last one in the star's new light, `grown`
 * seconds after its plants began to grow (without it: grown). `done` gets the picture, or null when this computer cannot
 * draw it. The last ground again, asked for while anything is still being drawn, is left out (false): the next one comes.
 */
export function askGround(what: { scene: GroundScene; scale: number; after: number | null } | null, sun: SunAt, done: Done, grown?: number): boolean {
  // The last ground again, and there is none: its worker was let go.
  if (!what && !worker && !never) return false;
  open();
  if (never) {
    done(null, 0);
    return true;
  }
  if (!what && (now || next)) return false;
  next = { job: { id: ++ids, sun, grown, ...(what ?? {}) }, done };
  send();
  return true;
}
