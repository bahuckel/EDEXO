/**
 * What the header's picture shows, and how one picture gives way to the next. A finished picture is put on top and
 * comes up while the ones under it go, each adding its share of the light, so nothing jumps and the header never looks
 * through to the bare card between two. A change in the middle of a change starts from what is on the screen then.
 */
import type { TurningScene } from "./scene";

export interface ArtStage {
  /** Puts a finished picture on show; the ones before it are gone after `ms` (0: at once). */
  show(layers: HTMLElement, scene: TurningScene, ms: number): void;
  /** Every picture on show, at one moment of the sky's turn. */
  step(turn: number): void;
  /** The header has another size: what is on show takes it at once, until a picture made for it arrives. */
  fit(w: number, h: number): void;
  /** Nothing is on show yet. */
  empty(): boolean;
  /** One of the pictures on show uses this sky. */
  uses(sky: CanvasImageSource): boolean;
  clear(): void;
}

interface Shown {
  layers: HTMLElement;
  scene: TurningScene;
  fade: Animation | null;
}

/** `gone` hears of the sky of a picture that has left the stage. */
export function artStage(box: HTMLElement, gone: (sky: CanvasImageSource) => void): ArtStage {
  /** The newest is the last one and lies on top. */
  let shown: Shown[] = [];
  const drop = (list: Shown[]): void => {
    if (!list.length) return;
    shown = shown.filter((s) => !list.includes(s));
    for (const s of list) {
      s.fade?.cancel();
      s.layers.remove();
    }
    for (const s of list) {
      const { sky } = s.scene;
      s.scene.end?.();
      if (sky) gone(sky);
    }
  };
  const fade = (s: Shown, from: number, to: number, ms: number): Animation => {
    s.fade?.cancel();
    s.fade = s.layers.animate([{ opacity: from }, { opacity: to }], { duration: ms, easing: "ease-in-out", fill: "both" });
    return s.fade;
  };
  return {
    show(layers, scene, ms) {
      const under = shown;
      const mine: Shown = { layers, scene, fade: null };
      shown = [...under, mine];
      if (ms <= 0 || typeof layers.animate !== "function") {
        box.append(layers);
        drop(under);
        return;
      }
      // How much of each one the screen shows now, read before anything is changed.
      const now = under.map((s) => Number(getComputedStyle(s.layers).opacity));
      // Added, not laid over: half of one and half of the other are a whole picture.
      layers.style.mixBlendMode = "plus-lighter";
      box.append(layers);
      under.forEach((s, i) => fade(s, now[i]!, 0, ms));
      const up = fade(mine, 0, 1, ms);
      up.onfinish = () => {
        if (mine.fade !== up) return;
        drop(under);
        up.cancel();
        mine.fade = null;
        layers.style.mixBlendMode = "";
      };
    },
    step(turn) {
      for (const s of shown) s.scene.step(turn);
    },
    fit(w, h) {
      for (const s of shown) s.scene.fit(w, h);
    },
    empty: () => !shown.length,
    uses: (sky) => shown.some((s) => s.scene.sky === sky),
    clear: () => drop(shown),
  };
}
