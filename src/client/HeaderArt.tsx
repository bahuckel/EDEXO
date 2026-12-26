/**
 * The header artwork: a view from the ground of the body on show. Its skyline is the system's own, the land follows
 * the kind of body (icy, rocky, metal-rich), the plants standing on it are the species the app expects or has found
 * there, and a sky with the star, a ringed giant and moons turns over it once in thirty minutes, its light moving over
 * the land. A body without biology is bare ground.
 *
 * Drawn, not a picture, and laid out against what is actually in the header: it runs from 350 × 476 on a phone to
 * 1816 × 135 on a wide screen, and where its cards sit moves with the width and the system. The plants stand where the
 * header is free, and land and sky are quieter behind the cards and the text. `aria-hidden`, under the header's content.
 *
 * Its colours are the place's own (star, air, ground, plants) or the colour scheme's, and how much of it shows is the
 * commander's choice too (Options › Look › Header picture; headerArt/mode.ts). The sky turns only while Motion is Full
 * and the window is on show.
 *
 * Land and sky are painted in two workers and kept between rebuilds, so the page only copies finished pictures:
 *   sky     headerArt/sky.ts, once per size, system and colours; moved every frame
 *   ground  headerArt/ground3d.ts and groundGl.ts (WebGL2), once per size, body and colours, and lit again four times
 *           a second while the sky turns
 * Calm, and a computer without WebGL2, get the flat land of headerArt/scene.ts, painted on the page.
 */
import { memo, useLayoutEffect, useRef } from "react";
import { APP_THEME_EVENT } from "./appTheme";
import { askGround, groundPossible } from "./headerArt/groundPage";
import { groundRoom, groundScene, type GroundScenePage } from "./headerArt/groundScene";
import { groundView, type GroundScene } from "./headerArt/ground3d";
import { landStyleOf } from "./headerArt/land";
import { drawnRects, type Layout } from "./headerArt/layout";
import { artLook, plantWishes } from "./headerArt/looks";
import { seedOf } from "./headerArt/maths";
import { useHeaderArtColours, useHeaderArtMode } from "./headerArt/mode";
import { turningScene, type TurningScene } from "./headerArt/scene";
import { ROTATION_S, paintSky, skyGeometry, sunAt, type SkyGeometry } from "./headerArt/sky";
import type { SkyDone, SkyJob } from "./headerArt/skyWorker";
import { MOTION_EVENT, motionLevel } from "./motionCore";

/**
 * The sky is redrawn 60 times a second, each time at its exact place (a fraction of a pixel on), so it glides: ten
 * steps a second look choppy, a pixel at a time worse. Timed on the screen's frames, so a faster screen still draws
 * it 60 times, not 144 or 164.
 */
const STEP_MS = 1000 / 60;
/** How often the land is lit again while the star moves: a shadow's tip moves less than half a pixel between two. */
const LIGHT_MS = 250;
/** Canvas pixels per screen pixel the ground is drawn at: finer than the screen, so thin leaves keep smooth edges. */
const FINER = 1.5;
/** One clock for the page, so a rebuilt picture carries on where the last one was. */
const STARTED = performance.now();
const turnNow = () => ((performance.now() - STARTED) / 1000 / ROTATION_S) % 1;

/* ---- the sky picture: painted in a worker, the last one kept ---- */

interface SkyPicture {
  key: string;
  image: CanvasImageSource;
  geometry: SkyGeometry;
}
let lastSky: SkyPicture | null = null;
/** The last ground drawn, shown while a new one is on its way. */
let lastGround: { key: string; picture: ImageBitmap; w: number; h: number } | null = null;
let worker: Worker | null | undefined;
let jobs = 0;
const waiting = new Map<number, (image: CanvasImageSource) => void>();
/** The jobs the worker has, so the page can paint them itself if the worker dies. */
const pending = new Map<number, SkyJob>();

function skyWorker(): Worker | null {
  if (worker !== undefined) return worker;
  worker = null;
  try {
    if (typeof Worker === "undefined" || typeof OffscreenCanvas === "undefined") return null;
    const w = new Worker(new URL("./headerArt/skyWorker.ts", import.meta.url), { type: "module" });
    w.onmessage = (e: MessageEvent<SkyDone>) => {
      const done = waiting.get(e.data.id);
      waiting.delete(e.data.id);
      if (done) done(e.data.bitmap);
      else e.data.bitmap.close();
    };
    // The worker failed to load or died: what waits is painted on the page, and so is every later sky.
    w.onerror = () => {
      worker = null;
      for (const [id, done] of [...waiting]) {
        waiting.delete(id);
        const job = pending.get(id);
        if (job) done(paintSky(job.geometry, job.look, job.seed, job.calm));
      }
      pending.clear();
    };
    worker = w;
  } catch {
    worker = null;
  }
  return worker;
}

/** Asks for a sky picture; `done` gets it later (from the worker, or painted here where there is none). */
function requestSky(job: Omit<SkyJob, "id">, done: (image: CanvasImageSource) => void): () => void {
  const id = ++jobs;
  const w = skyWorker();
  const t0 = performance.now();
  const finish = (image: CanvasImageSource) => {
    pending.delete(id);
    performance.measure?.("edexo-header-art-sky", { start: t0, end: performance.now() });
    done(image);
  };
  if (w) {
    waiting.set(id, finish);
    pending.set(id, { id, ...job });
    w.postMessage({ id, ...job } satisfies SkyJob);
    return () => {
      // Not wanted any more: when it arrives it is closed, not shown.
      waiting.delete(id);
      pending.delete(id);
    };
  }
  const timer = window.setTimeout(() => finish(paintSky(job.geometry, job.look, job.seed, job.calm)), 0);
  return () => window.clearTimeout(timer);
}

function measure(host: HTMLElement, art: Element): Layout {
  const text: Layout["taken"] = [];
  return { w: host.clientWidth, h: host.clientHeight, taken: drawnRects(host, art, text), text };
}

interface Props {
  /** The system on show: its name is the skyline's seed. */
  system?: string | null;
  /** The body on show in the Body panel: its plants' line-up, its kind of land. */
  bodyKey?: string | null;
  planetClass?: string | null;
  /** The journal's AtmosphereType of that body, and the class of the star that lights it. */
  atmosphere?: string | null;
  starType?: string | null;
  /** The species the app shows for that body, likeliest first: "tussock/divisa:Yellow,…" (headerArt/looks.ts). */
  plants?: string;
}

export const HeaderArt = memo(function HeaderArt({ system, bodyKey, planetClass, atmosphere, starType, plants = "" }: Props) {
  const ref = useRef<HTMLDivElement | null>(null);
  const mode = useHeaderArtMode();
  const colours = useHeaderArtColours();
  useLayoutEffect(() => {
    const box = ref.current;
    const host = box?.parentElement;
    if (!box || !host) return;
    if (mode === "off") {
      box.replaceChildren();
      return;
    }
    const calm = mode === "calm";
    // Moving at all: the setting and Motion Full. It keeps turning while the game is in front.
    const moving = () => mode === "turning" && motionLevel() === "full";
    const seed = seedOf(system);
    const plantSeed = seedOf(`${system ?? ""}|${bodyKey ?? ""}`);
    const wishes = plantWishes(plants);
    const style = landStyleOf(planetClass);
    let scene: TurningScene | null = null;
    let ground: { scene: GroundScenePage; geometry: SkyGeometry; ahead: number; key: string; ready: boolean } | null = null;
    let key = "";
    let wanted = "";
    let timer = 0;
    let alive = true;
    let lit = 0;
    let cancelSky: (() => void) | null = null;

    /** The ground's picture is here (or this computer cannot draw one): on show, and kept for the next header. */
    const gotGround = (mine: NonNullable<typeof ground>, w: number, h: number) => (picture: ImageBitmap | null) => {
      if (!alive || ground !== mine) {
        picture?.close();
        return;
      }
      if (!picture) {
        key = "";
        build();
        return;
      }
      lastGround?.picture.close();
      lastGround = { key: mine.key, picture, w, h };
      mine.ready = true;
      mine.scene.setGround(picture, w, h);
    };

    const build = () => {
      const L = measure(host, box);
      if (L.w < 2 || L.h < 2) return;
      const cs = getComputedStyle(host);
      const accent = cs.getPropertyValue("--accent-rgb").trim() || "255, 138, 31";
      const shade = cs.getPropertyValue("--shade-top-rgb").trim() || "12, 7, 4";
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const flat = calm || !groundPossible();
      const room = flat ? null : groundRoom(L);
      // A block that moved by a pixel or two (a counter gaining a digit) is the same layout. The ground in 3D only
      // cares for the header's free part, the flat land follows every block.
      const blocks = room ? [room.free?.map((v) => Math.round(v / 8)), Math.round(room.roof / 8), room.text.map((r) => r.map((v) => Math.round(v / 24)))] : L.taken.map((r) => r.map((v) => Math.round(v / 4)));
      const colour = colours === "scheme" ? accent : "real";
      const next = JSON.stringify([L.w, L.h, dpr, colour, flat ? shade : "", blocks]);
      if (next === key) return;
      key = next;
      const look = artLook({ colours, accent, starType, atmosphere, planetClass, seed, bodySeed: plantSeed, plants: wishes });
      const geometry = skyGeometry(L.w, L.h, dpr);
      const turn = moving() ? turnNow() : 0;
      // Built aside and swapped in whole, so the header never shows a half-drawn picture.
      const layers = document.createElement("div");
      if (room) {
        const { w, h } = L;
        const made = groundScene(layers, w, h, dpr, look, room.free ? room.free[0] : w);
        const ahead = groundView(w, h).cx;
        const mine = { scene: made, geometry, ahead, key: JSON.stringify([next, system, bodyKey, planetClass, atmosphere, starType, plants]), ready: false };
        ground = mine;
        scene = made;
        if (lastGround) made.setGround(lastGround.picture, lastGround.w, lastGround.h);
        mine.ready = lastGround?.key === mine.key;
        const land: GroundScene = { w, h, ...room, seed, plantSeed, style, look };
        // Never past 4 M pixels: a wide window on a sharp screen needs no finer edges.
        const scale = Math.min(dpr * FINER, Math.max(dpr, Math.sqrt(4e6 / (w * h))));
        const t0 = performance.now();
        lit = t0;
        const got = gotGround(mine, w, h);
        askGround({ scene: land, scale }, sunAt(geometry, turn, ahead), (picture) => {
          performance.measure?.("edexo-header-art-land", { start: t0, end: performance.now() });
          got(picture);
        });
      } else {
        const t0 = performance.now();
        ground = null;
        // The flat land has one hue: the scheme's, or the ground's own.
        const hue = colours === "scheme" ? accent : look.rock.map((v) => Math.round(v)).join(", ");
        const kinds = [...new Set(wishes.map((p) => p.kind))];
        scene = turningScene(layers, L, { accent: hue, shade, seed, plantSeed, dpr, style, plants: kinds, calm });
        performance.measure?.("edexo-header-art-land", { start: t0, end: performance.now() });
      }
      const made = scene;
      // The sky: the one kept if it is this header's, else the last one until the new one is painted.
      const skyLook = { ...look, plants: [] };
      const skyKey = JSON.stringify([L.w, L.h, dpr, seed, calm, skyLook]);
      if (lastSky) made.setSky(lastSky.image, lastSky.geometry);
      if (lastSky?.key !== skyKey && wanted !== skyKey) {
        wanted = skyKey;
        cancelSky?.();
        cancelSky = requestSky({ geometry, look: skyLook, seed, calm }, (image) => {
          const old = lastSky;
          lastSky = { key: skyKey, image, geometry };
          if (old && old.image !== image && "close" in old.image) old.image.close();
          if (alive && wanted === skyKey) scene?.setSky(image, geometry);
        });
      }
      // A rebuild keeps the sky where it is turning.
      made.step(turn);
      box.replaceChildren(layers);
    };
    /** Lights the ground again where the star has moved to; `force` for a star that jumped (Motion switched). */
    const relight = (now: number, force = false) => {
      const mine = ground;
      if (!mine?.ready || (!force && now - lit < LIGHT_MS)) return;
      lit = now;
      askGround(null, sunAt(mine.geometry, moving() ? turnNow() : 0, mine.ahead), gotGround(mine, mine.geometry.w, mine.geometry.h));
    };
    const schedule = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(build, scene ? 250 : 0);
    };
    schedule();
    /*
      The header itself resized (the window dragged wider or narrower): built again on the next frame, not 250 ms
      later, so the picture never lags behind the cards.
    */
    let sizeFrame = 0;
    let size = "";
    const onResize = () => {
      const next = `${host.clientWidth}x${host.clientHeight}`;
      if (next === size || !scene) {
        size = next;
        schedule();
        return;
      }
      size = next;
      window.clearTimeout(timer);
      if (!sizeFrame)
        sizeFrame = requestAnimationFrame(() => {
          sizeFrame = 0;
          build();
        });
    };

    // The header's size, each of its blocks, and blocks coming and going (a Notable card, a route card).
    const ro = new ResizeObserver(onResize);
    ro.observe(host);
    for (const child of host.children) if (child !== box) ro.observe(child);
    const mo = new MutationObserver((records) => {
      if (records.some((r) => !box.contains(r.target))) schedule();
    });
    mo.observe(host, { childList: true, subtree: true });
    window.addEventListener(APP_THEME_EVENT, schedule);
    // Motion switched: the sky goes back to where the turn starts, or carries on.
    const onMotion = () => {
      scene?.step(moving() ? turnNow() : 0);
      relight(performance.now(), true);
      run();
    };
    window.addEventListener(MOTION_EVENT, onMotion);

    // Frames stop by themselves while the window is hidden; the loop stops when the sky stops turning.
    let frame = 0;
    let last = 0;
    const tick = (now: number) => {
      frame = 0;
      if (!moving()) return;
      // A little early still counts, or a 60 Hz screen would skip every other frame; counted from when the last one
      // was due, so a 164 Hz screen averages 60 too, not 55.
      if (now - last >= STEP_MS - 2) {
        last = now - last > 100 ? now : last + STEP_MS;
        scene?.step(turnNow());
        relight(now);
      }
      frame = requestAnimationFrame(tick);
    };
    const run = () => {
      if (!frame && moving()) frame = requestAnimationFrame(tick);
    };
    run();

    return () => {
      alive = false;
      window.clearTimeout(timer);
      cancelAnimationFrame(frame);
      cancelAnimationFrame(sizeFrame);
      cancelSky?.();
      ro.disconnect();
      mo.disconnect();
      window.removeEventListener(APP_THEME_EVENT, schedule);
      window.removeEventListener(MOTION_EVENT, onMotion);
    };
  }, [mode, colours, system, bodyKey, planetClass, atmosphere, starType, plants]);
  return <div ref={ref} className="header-art" aria-hidden="true" />;
});
