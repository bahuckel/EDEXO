/**
 * The page's side of the sky worker (skyWorker.ts): one sky picture at a time, the last one kept, so a change that
 * leaves the sky as it is (another body of the same star, a card that comes or goes) paints nothing.
 */
import type { AnyCanvas } from "./canvas";
import type { ArtLook } from "./looks";
import { paintSky, type SkyGeometry } from "./sky";
import type { SkyDone, SkyJob } from "./skyWorker";

type Painted = AnyCanvas | ImageBitmap;

export interface SkyPicture {
  key: string;
  image: Painted;
  geometry: SkyGeometry;
}

/** Gets the sky, and the picture that was kept before it: that one is to be freed once nobody shows it. */
type Done = (sky: SkyPicture, before: Painted | null) => void;

let last: SkyPicture | null = null;
let worker: Worker | null | undefined;
let jobs = 0;
/** The one being painted. Only the newest wish counts, and only the last one who asked for it hears of it. */
let coming: { id: number; key: string; job: SkyJob; since: number; done: Done } | null = null;

function arrived(id: number, image: Painted): void {
  if (coming?.id !== id) {
    closeSky(image);
    return;
  }
  const { key, job, since, done } = coming;
  coming = null;
  performance.measure?.("edexo-header-art-sky", { start: since, end: performance.now() });
  const before = last?.image ?? null;
  last = { key, image, geometry: job.geometry };
  done(last, before);
}

/** Painted on the page: there is no worker, or it died. */
const paintHere = (job: SkyJob): void => arrived(job.id, paintSky(job.geometry, job.look, job.seed, job.calm));

export const openSkyWorker = (): Worker => new Worker(new URL("./skyWorker.ts", import.meta.url), { type: "module" });

function skyWorker(): Worker | null {
  if (worker !== undefined) return worker;
  worker = null;
  try {
    if (typeof Worker === "undefined" || typeof OffscreenCanvas === "undefined") return null;
    const w = openSkyWorker();
    w.onmessage = (e: MessageEvent<SkyDone>) => arrived(e.data.id, e.data.bitmap);
    // The worker failed to load or died: what waits is painted on the page, and so is every later sky.
    w.onerror = () => {
      worker = null;
      if (coming) paintHere(coming.job);
    };
    worker = w;
  } catch {
    worker = null;
  }
  return worker;
}

/** What of a look the sky wears: a body's own ground, air and plants leave it as it is. */
const wornBySky = ({ star, nebula, warm, cold, giant, ring, moon }: ArtLook) => [star, nebula, warm, cold, giant, ring, moon];

/** Asks for the sky of this header; `done` gets it at once when it is the one kept, else when it is painted. */
export function askSky(want: Omit<SkyJob, "id">, done: Done): void {
  const key = JSON.stringify([want.geometry, want.seed, want.calm, wornBySky(want.look)]);
  if (last?.key === key) {
    coming = null;
    done(last, null);
    return;
  }
  if (coming?.key === key) {
    coming.done = done;
    return;
  }
  const job: SkyJob = { ...want, look: { ...want.look, plants: [] }, id: ++jobs };
  coming = { id: job.id, key, job, since: performance.now(), done };
  const w = skyWorker();
  if (w) w.postMessage(job);
  else window.setTimeout(() => coming?.id === job.id && paintHere(job), 0);
}

/** The kept sky is not kept any more (it may be blank after a graphics reset): the next one is painted anew. */
export function forgetSky(): Painted | null {
  const old = last?.image ?? null;
  last = null;
  return old;
}

/** Nobody shows one for now (the picture is Off): the worker goes, the kept sky is handed back to be freed. */
export function endSky(): Painted | null {
  worker?.terminate();
  worker = undefined;
  coming = null;
  return forgetSky();
}

export const isLastSky = (image: CanvasImageSource): boolean => last?.image === image;

/** Frees a sky picture nobody shows any more. */
export function closeSky(image: CanvasImageSource): void {
  if ("close" in image) (image as ImageBitmap).close();
}
