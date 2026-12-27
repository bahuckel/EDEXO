/**
 * @vitest-environment jsdom
 *
 * The landscape picture's workers (src/client/headerArt/photo.ts) stay until their pictures are copied: in the desktop
 * app a picture is blank as soon as the worker that made it is gone, and the ground is often ready long before the sky.
 */
import { beforeEach, expect, it, vi } from "vitest";

const s = vi.hoisted(() => ({ log: [] as string[], groundFails: false, skyFails: false }));

/** Stands in for a worker: answers after `ms`, and says when it is ended. */
function worker(name: string, ms: number, answer: () => unknown): Worker {
  const w = {
    onmessage: null as ((e: unknown) => void) | null,
    onerror: null as (() => void) | null,
    postMessage: () => void setTimeout(() => (answer() ? w.onmessage?.({ data: answer() }) : w.onerror?.()), ms),
    terminate: () => void s.log.push(`${name} ended`),
  };
  return w as unknown as Worker;
}
const bitmap = (name: string) => ({ name, close: () => s.log.push(`${name} closed`) });
const ground = bitmap("ground");
const sky = bitmap("sky");

vi.mock("../src/client/headerArt/groundPage", () => ({ openGroundWorker: () => worker("ground worker", 1, () => (s.groundFails ? null : { id: 1, picture: ground })) }));
vi.mock("../src/client/headerArt/skyPage", () => ({ openSkyWorker: () => worker("sky worker", 40, () => (s.skyFails ? null : { id: 1, bitmap: sky })) }));
vi.mock("../src/client/headerArt/skyDraw", () => ({ drawSky: (_: unknown, picture: { name?: string }) => s.log.push(`${picture.name ?? "own sky"} drawn`) }));
vi.mock("../src/client/headerArt/sky", async (orig) => ({ ...(await orig<typeof import("../src/client/headerArt/sky")>()), paintSky: () => ({}) }));
vi.mock("../src/client/headerArt/scene", () => ({ turningScene: () => ({ setSky: () => s.log.push("flat land drawn"), step: () => {} }) }));
vi.mock("../src/client/headerArt/canvas", () => ({
  newCanvas: (width: number, height: number) => ({
    width,
    height,
    getContext: () => ({
      scale: () => {},
      fillRect: () => {},
      createLinearGradient: () => ({ addColorStop: () => {} }),
      drawImage: (of: { name?: string }) => of.name && s.log.push(`${of.name} drawn`),
      getImageData: () => s.log.push("read back"),
    }),
  }),
}));
const { landscapePhoto } = await import("../src/client/headerArt/photo");
const take = () => landscapePhoto({ system: "Somewhere", bodyKey: "1", planetClass: "Rocky body" }, "real", 0, document.body);

beforeEach(() => void Object.assign(s, { log: [], groundFails: false, skyFails: false }));

it("ends its workers only when both pictures are copied", async () => {
  await take();
  expect(s.log).toEqual(["sky drawn", "ground drawn", "read back", "ground closed", "sky closed", "sky worker ended", "ground worker ended"]);
});

it("ends them as well when one of them fails", async () => {
  s.groundFails = true;
  await take();
  expect(s.log).toEqual(["flat land drawn", "read back", "sky closed", "sky worker ended", "ground worker ended"]);
  Object.assign(s, { log: [], groundFails: false, skyFails: true });
  await take();
  expect(s.log).toEqual(["own sky drawn", "ground drawn", "read back", "ground closed", "sky worker ended", "ground worker ended"]);
});
