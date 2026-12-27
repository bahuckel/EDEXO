/**
 * The header's landscape as a picture of its own, for its camera: the same place under the same moment of the sky, with
 * no cards over it, so its plants stand all along it. It is made aside, by workers of its own that go when it is done:
 * the header's keep the ground they light.
 */
import { newCanvas } from "./canvas";
import { groundView } from "./ground3d";
import type { GroundDone, GroundJob } from "./groundWorker";
import { openGroundWorker } from "./groundPage";
import { airOf } from "./groundScene";
import { groundRise } from "./maths";
import type { HeaderArtColours } from "./looks";
import { placeArt, type ArtPlace } from "./place";
import { turningScene } from "./scene";
import { paintSky, skyGeometry, sunAt } from "./sky";
import { drawSky } from "./skyDraw";
import { openSkyWorker } from "./skyPage";
import type { SkyDone, SkyJob } from "./skyWorker";

/** Its size in header pixels (land and sky are laid out for a header, whose land rises 118 px at most) and how much finer it is. */
export const PHOTO = { w: 960, h: 320, scale: 2 };

/** The mountains begin beside the star, which stands low over the land when the clock starts (sky.ts). */
const HILLS = 0.66;

/**
 * One job for a worker of its own; null when there is none or it fails. It joins `workers`, to be ended once its picture
 * has been copied: in the desktop app a picture is blank as soon as the worker that made it is gone.
 */
function once<Job, Done>(open: () => Worker, job: Job, workers: Worker[]): Promise<Done | null> {
  return new Promise((resolve) => {
    try {
      const w = open();
      workers.push(w);
      w.onmessage = (e: MessageEvent<Done>) => resolve(e.data);
      w.onerror = () => resolve(null);
      w.postMessage(job);
    } catch {
      resolve(null);
    }
  });
}

export async function landscapePhoto(place: ArtPlace, colours: HeaderArtColours, turn: number, host: Element): Promise<HTMLCanvasElement> {
  const workers: Worker[] = [];
  try {
    return await picture(place, colours, turn, host, workers);
  } finally {
    for (const w of workers) w.terminate();
  }
}

async function picture(place: ArtPlace, colours: HeaderArtColours, turn: number, host: Element, workers: Worker[]): Promise<HTMLCanvasElement> {
  const { w, h, scale } = PHOTO;
  const { accent: _, shade, hue, kinds, look, ...art } = placeArt(place, colours, host);
  const geometry = skyGeometry(w, h, scale);
  const sun = sunAt(geometry, turn, groundView(w, h).cx);
  const skyJob: SkyJob = { id: 1, geometry, look: { ...look, plants: [] }, seed: art.seed, calm: false };
  const groundJob: GroundJob = { id: 1, scene: { w, h, free: [0, w], hills: w * HILLS, roof: 0, text: [], look, ...art }, scale: scale * 1.5, sun };
  const [painted, ground] = await Promise.all([
    once<SkyJob, SkyDone>(openSkyWorker, skyJob, workers),
    once<GroundJob, GroundDone>(openGroundWorker, groundJob, workers),
  ]);
  const sky = painted?.bitmap ?? paintSky(geometry, look, art.seed, false);
  const out = newCanvas(w * scale, h * scale) as HTMLCanvasElement;
  const c = out.getContext("2d")!;
  c.imageSmoothingQuality = "high";
  c.scale(scale, scale);
  if (ground?.picture) {
    const [high, low] = airOf(look);
    const air = c.createLinearGradient(0, 0, 0, h - groundRise(h));
    air.addColorStop(0, high);
    air.addColorStop(1, low);
    c.fillStyle = air;
    c.fillRect(0, 0, w, h);
    const above = newCanvas(w * scale, h * scale) as HTMLCanvasElement;
    const a = above.getContext("2d")!;
    a.scale(scale, scale);
    drawSky(a, sky, geometry, turn, w, h, scale);
    c.drawImage(above, 0, 0, w, h);
    // The land fades in over its first pixel (the header has its border there): that one is left outside.
    c.drawImage(ground.picture, -1, 0, w + 1, h);
  } else {
    // The flat land, as the header has it without WebGL2: canvases stacked from the lower edge.
    const layers = document.createElement("div");
    const scene = turningScene(layers, { w, h, taken: [] }, { accent: hue, shade, dpr: scale, plants: kinds, calm: false, ...art });
    scene.setSky(sky, geometry);
    scene.step(turn);
    c.fillStyle = `rgb(${shade})`;
    c.fillRect(0, 0, w, h);
    for (const cv of layers.querySelectorAll("canvas")) c.drawImage(cv, 0, h - cv.height / scale, w, cv.height / scale);
  }
  // Read back, so that all of it is really copied before the pictures and their workers go.
  c.getImageData(0, 0, 1, 1);
  ground?.picture?.close();
  if ("close" in sky) sky.close();
  return out;
}
