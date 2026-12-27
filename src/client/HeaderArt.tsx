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
 * and the header can be seen.
 *
 * Land and sky are painted in two workers and kept between rebuilds, so the page only copies finished pictures:
 *   sky     headerArt/sky.ts, once per size, system and colours; moved every frame
 *   ground  headerArt/ground3d.ts and groundGl.ts (WebGL2), once per size, body and colours, and lit again four times
 *           a second while the sky turns
 * Calm, and a computer without WebGL2, get the flat land of headerArt/scene.ts, painted on the page.
 *
 * Another body, system or colour is a new picture: it is made aside, land and sky both, while the last one stays and
 * keeps turning, and then takes its place in one slow fade (headerArt/stage.ts), its plants growing out of the ground.
 */
import { memo, useLayoutEffect, useRef } from "react";
import { APP_THEME_EVENT } from "./appTheme";
import { askGround, closeGround, groundPossible } from "./headerArt/groundPage";
import { groundRoom, groundScene, type GroundScenePage } from "./headerArt/groundScene";
import { GROWN_S, groundView } from "./headerArt/ground3d";
import { landStyleOf } from "./headerArt/land";
import { drawnRects, type Layout } from "./headerArt/layout";
import { artLook, plantWishes } from "./headerArt/looks";
import { seedOf } from "./headerArt/maths";
import { useHeaderArtColours, useHeaderArtMode } from "./headerArt/mode";
import { turningScene, type TurningScene } from "./headerArt/scene";
import { ROTATION_S, skyGeometry, sunAt, type SkyGeometry } from "./headerArt/sky";
import { askSky, closeSky, endSky, forgetSky, isLastSky } from "./headerArt/skyPage";
import { artStage, type ArtStage } from "./headerArt/stage";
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
/** And while the plants grow. */
const GROW_MS = 1000 / 30;
/** One picture gives way to the next: another place, and the same place in a header of another size. */
const FADE_MS = 900;
const REFIT_MS = 300;
/** A body arrives in several steps (its data, its species, the cards): the picture is made when they are done. */
const QUIET_MS = 100;
const QUIET_MOST_MS = 600;
/** One clock for the page, so a rebuilt picture carries on where the last one was. */
const STARTED = performance.now();
/** The desktop app marks a minimised window on the page (electron/preload.cjs) and says when that changes. */
const MINIMISED_EVENT = "edexo:window-minimised";
const minimised = () => document.documentElement.classList.contains("window-minimised");
const turnNow = () => ((performance.now() - STARTED) / 1000 / ROTATION_S) % 1;

/** A picture of the header: on show, or on its way. */
interface Picture {
  layers: HTMLElement;
  scene: TurningScene;
  /** Only with the ground in 3D: the flat land is painted with the scene. */
  ground: GroundScenePage | null;
  geometry: SkyGeometry;
  /** Where straight ahead is, in header pixels. */
  ahead: number;
  /** System, body and plants: the same place in another header size does not grow again. */
  place: string;
  hasGround: boolean;
  /** The worker's number for that ground. */
  groundId: number | null;
  hasSky: boolean;
  /** Its plants are to grow, and since when they do; null when they are grown. */
  grows: boolean;
  since: number | null;
}

/** What the header keeps while the body on show changes. */
interface Art {
  stage: ArtStage;
  shown: Picture | null;
  coming: Picture | null;
  /** Everything the newest picture was made from. */
  key: string;
  /** The one whose ground the worker has, so it can be lit again. */
  onCard: Picture | null;
  size: string;
  /** Makes the picture of what is on show now: a late answer to an older body must not bring that one back. */
  build: () => void;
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
  const kept = useRef<Art | null>(null);
  const mode = useHeaderArtMode();
  const colours = useHeaderArtColours();
  useLayoutEffect(() => {
    const box = ref.current;
    const host = box?.parentElement;
    if (!box || !host) return;
    const art = (kept.current ??= {
      stage: artStage(box, (sky) => freeSky(sky)),
      shown: null,
      coming: null,
      key: "",
      onCard: null,
      size: `${host.clientWidth}x${host.clientHeight}`,
      build: () => {},
    });
    const { stage } = art;
    const freeSky = (sky: CanvasImageSource) => {
      if (!stage.uses(sky) && !isLastSky(sky)) closeSky(sky);
    };
    // Whatever was on its way is out of date; what is on show stays until the new picture is ready.
    const forget = () => {
      if (art.coming) art.key = "";
      art.coming = null;
    };
    forget();
    if (mode === "off") {
      stage.clear();
      Object.assign(art, { shown: null, onCard: null, key: "", build: () => {} });
      closeGround();
      const sky = endSky();
      if (sky) freeSky(sky);
      return;
    }
    const calm = mode === "calm";
    if (calm) {
      art.onCard = null;
      closeGround();
    }
    // Moving at all: the setting and Motion Full. It keeps turning while the game is in front.
    const moving = () => mode === "turning" && motionLevel() === "full";
    const seed = seedOf(system);
    const plantSeed = seedOf(`${system ?? ""}|${bodyKey ?? ""}`);
    const wishes = plantWishes(plants);
    const style = landStyleOf(planetClass);
    let lit = 0;
    /** The ground is to be lit again as soon as the one being drawn is here. */
    let owed = false;

    /** Its land and its sky are both here: it takes the place of the one on show. */
    const present = (p: Picture) => {
      if (art.coming !== p || !p.hasGround || !p.hasSky) return;
      const before = art.shown;
      art.coming = null;
      art.shown = p;
      p.since = p.grows ? performance.now() : null;
      p.scene.step(moving() ? turnNow() : 0);
      // A window nobody sees draws no frames, so a fade would not end there: the old picture goes at once.
      stage.show(p.layers, p.scene, motionLevel() === "off" || document.hidden || minimised() ? 0 : before?.place === p.place ? REFIT_MS : FADE_MS);
      // Asked for while the sky still turned, its plants not up yet: nothing will grow them now.
      if (p.grows && !moving()) relight(performance.now(), true);
    };
    /** A picture of its ground is here, or null: this computer cannot draw one after all. */
    const gotGround = (p: Picture) => (picture: ImageBitmap | null, id: number) => {
      const wanted = art.coming === p || art.shown === p;
      if (!picture) {
        if (!wanted) return;
        art.key = "";
        art.build();
        return;
      }
      if (!wanted) {
        picture.close();
        return;
      }
      p.ground?.setGround(picture);
      if (!p.hasGround) p.groundId = id;
      p.hasGround = true;
      present(p);
      if (owed && art.shown === p) relight(performance.now(), true);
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
      const look = artLook({ colours, accent, starType, atmosphere, planetClass, seed, bodySeed: plantSeed, plants: wishes });
      const place = JSON.stringify([seed, plantSeed, plants]);
      const key = JSON.stringify([L.w, L.h, dpr, mode, flat ? [colours, accent, shade] : "", blocks, place, style, look]);
      if (key === art.key) return;
      art.key = key;
      const geometry = skyGeometry(L.w, L.h, dpr);
      const layers = document.createElement("div");
      const t0 = performance.now();
      const measured = () => performance.measure?.("edexo-header-art-land", { start: t0, end: performance.now() });
      const common = { layers, geometry, place, groundId: null, hasSky: false, since: null };
      let made: Picture;
      if (room) {
        const { w, h } = L;
        const ground = groundScene(layers, w, h, dpr, look, room.free ? room.free[0] : w);
        const grows = moving() && art.shown?.place !== place;
        made = { ...common, scene: ground, ground, ahead: groundView(w, h).cx, hasGround: false, grows };
        // Never past 4 M pixels: a wide window on a sharp screen needs no finer edges.
        const scale = Math.min(dpr * FINER, Math.max(dpr, Math.sqrt(4e6 / (w * h))));
        art.coming = art.onCard = made;
        const got = gotGround(made);
        askGround(
          { scene: { w, h, ...room, seed, plantSeed, style, look }, scale, after: art.shown?.groundId ?? null },
          sunAt(geometry, moving() ? turnNow() : 0, made.ahead),
          (picture, id) => {
            measured();
            got(picture, id);
          },
          grows ? 0 : undefined,
        );
      } else {
        // The flat land has one hue: the scheme's, or the ground's own.
        const hue = colours === "scheme" ? accent : look.rock.map((v) => Math.round(v)).join(", ");
        const kinds = [...new Set(wishes.map((p) => p.kind))];
        const scene = turningScene(layers, L, { accent: hue, shade, seed, plantSeed, dpr, style, plants: kinds, calm });
        made = { ...common, scene, ground: null, ahead: 0, hasGround: true, grows: false };
        art.coming = made;
        measured();
      }
      askSky({ geometry, look, seed, calm }, (sky, before) => {
        made.scene.setSky(sky.image, sky.geometry);
        if (before) freeSky(before);
        made.hasSky = true;
        present(made);
      });
    };
    art.build = build;
    /** Lights the ground again where the star has moved to, and shows how far its plants have grown; `force`: at once. */
    const relight = (now: number, force = false) => {
      const p = art.shown;
      if (!p?.ground || art.onCard !== p) return;
      if (!moving()) p.since = null;
      const grown = p.since === null ? GROWN_S : (now - p.since) / 1000;
      if (!force && now - lit < (p.since === null ? LIGHT_MS : GROW_MS)) return;
      if (!askGround(null, sunAt(p.geometry, moving() ? turnNow() : 0, p.ahead), gotGround(p), grown)) {
        owed ||= force;
        return;
      }
      owed = false;
      lit = now;
      if (grown >= GROWN_S) p.since = null;
    };

    let timer = 0;
    let first = 0;
    const schedule = () => {
      const now = performance.now();
      if (!timer) first = now;
      window.clearTimeout(timer);
      const wait = stage.empty() ? 0 : Math.max(0, Math.min(QUIET_MS, first + QUIET_MOST_MS - now));
      timer = window.setTimeout(() => {
        timer = 0;
        build();
      }, wait);
    };
    schedule();
    /*
      The header itself resized (the window dragged wider or narrower, a card more or less): the picture on show takes
      the new size in the same frame, so it never lags behind the cards, and the one made for that size follows.
    */
    const onResize = () => {
      const size = `${host.clientWidth}x${host.clientHeight}`;
      if (size !== art.size) {
        art.size = size;
        forget();
        stage.fit(host.clientWidth, host.clientHeight);
      }
      schedule();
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
      stage.step(moving() ? turnNow() : 0);
      relight(performance.now(), true);
      run();
    };
    window.addEventListener(MOTION_EVENT, onMotion);

    /*
      Nothing is drawn while nobody can see it: another tab in front (Main is not laid out then), the header scrolled
      away, the window minimised. In the desktop app a minimised window still gets its frames, so it says so itself.
    */
    let onScreen = true;
    const io =
      typeof IntersectionObserver === "undefined"
        ? null
        : new IntersectionObserver((list) => {
            onScreen = list.at(-1)!.isIntersecting;
            run();
          });
    io?.observe(host);
    window.addEventListener(MINIMISED_EVENT, run);
    /*
      The graphics driver was restarted: the canvases come back empty, and the kept pictures may be blank. All of it is
      made again. (The event does not bubble; caught on its way down to the canvas.)
    */
    const onRestored = () => {
      const sky = forgetSky();
      if (sky) freeSky(sky);
      forget();
      art.key = "";
      schedule();
    };
    box.addEventListener("contextrestored", onRestored, true);

    // The loop stops when the sky stops turning or is out of sight.
    let frame = 0;
    let last = 0;
    const tick = (now: number) => {
      frame = 0;
      if (!moving() || !onScreen || minimised()) return;
      // A little early still counts, or a 60 Hz screen would skip every other frame; counted from when the last one
      // was due, so a 164 Hz screen averages 60 too, not 55.
      if (now - last >= STEP_MS - 2) {
        last = now - last > 100 ? now : last + STEP_MS;
        stage.step(turnNow());
        relight(now);
      }
      frame = requestAnimationFrame(tick);
    };
    function run() {
      if (!frame && moving() && onScreen && !minimised()) frame = requestAnimationFrame(tick);
    }
    run();

    return () => {
      window.clearTimeout(timer);
      cancelAnimationFrame(frame);
      ro.disconnect();
      mo.disconnect();
      io?.disconnect();
      window.removeEventListener(MINIMISED_EVENT, run);
      box.removeEventListener("contextrestored", onRestored, true);
      window.removeEventListener(APP_THEME_EVENT, schedule);
      window.removeEventListener(MOTION_EVENT, onMotion);
    };
  }, [mode, colours, system, bodyKey, planetClass, atmosphere, starType, plants]);
  useLayoutEffect(
    () => () => {
      kept.current?.stage.clear();
      kept.current = null;
    },
    [],
  );
  return <div ref={ref} className="header-art" aria-hidden="true" />;
});
