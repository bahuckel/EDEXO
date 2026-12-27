/**
 * Builds and lights the header's ground off the page (ground3d.ts, groundGl.ts). The page asks for a picture (a new
 * ground, or the last one with the star further on) and gets a finished one to copy, so the window waits for neither
 * the shapes nor the graphics card. `picture` null: this computer has no WebGL2 here, the page paints its flat land.
 */
import { buildGround, plantStarts, type GroundScene, type Stand } from "./ground3d";
import { openGround, type GroundLight, type SunAt } from "./groundGl";

export interface GroundJob {
  id: number;
  /** A new ground; without it the last one is lit again. */
  scene?: GroundScene;
  /** Canvas pixels per header pixel. */
  scale?: number;
  /** The ground on show meanwhile: its plants that stay where they were do not grow again. */
  after?: number | null;
  sun: SunAt;
  /** Seconds since its plants began to grow; without it they are grown. */
  grown?: number;
}
export interface GroundDone {
  id: number;
  picture: ImageBitmap | null;
}

const scope = self as unknown as { onmessage: ((e: MessageEvent<GroundJob>) => void) | null; postMessage(m: GroundDone, transfer: Transferable[]): void };

let light: GroundLight | null = null;
let last: { id: number; after: number | null; scene: GroundScene; scale: number } | null = null;
let shown: GroundScene | null = null;
/** The plants of the newest ground and of the one on show before it, by the job each was made for. */
let stood = new Map<number, Stand[]>();

function picture(job: GroundJob): ImageBitmap | null {
  if (job.scene) last = { id: job.id, after: job.after ?? null, scene: job.scene, scale: job.scale ?? 1 };
  if (!last) return null;
  // The graphics driver was restarted or took the context away: everything on it is gone, so it is opened again.
  if (!light || light.lost()) {
    light = openGround();
    shown = null;
  }
  if (!light) return null;
  if (shown !== last.scene) {
    const mesh = buildGround(last.scene);
    const before = last.after === null ? undefined : stood.get(last.after);
    // This ground again, on a new context: its plants stand already.
    light.load(mesh, last.scene.look, last.scale, plantStarts(mesh.stands, stood.get(last.id) ?? before ?? []));
    // A ground that was never shown is not what the next one follows.
    stood = new Map([[last.id, mesh.stands]]);
    if (before) stood.set(last.after!, before);
    shown = last.scene;
  }
  light.draw(job.sun, job.grown);
  return (light.canvas as OffscreenCanvas).transferToImageBitmap();
}

scope.onmessage = (e) => {
  let done: ImageBitmap | null = null;
  try {
    done = picture(e.data);
  } catch (err) {
    console.warn("[header] ground:", err);
  }
  scope.postMessage({ id: e.data.id, picture: done }, done ? [done] : []);
};
