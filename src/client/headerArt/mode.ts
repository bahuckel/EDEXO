/**
 * Options › Look › Header picture: how much of the header artwork shows, and in whose colours. Kept per PC, like the
 * colour scheme and the motion level; every window of the app follows.
 *   turning  the whole picture, the sky turning once in 30 minutes (only while Motion is Full)
 *   still    the whole picture, the sky standing where the turn starts
 *   calm     stars and a low line of ground, nothing else
 *   off      no picture
 */
import { useSyncExternalStore } from "react";
import type { HeaderArtColours } from "./looks";

export type HeaderArtMode = "turning" | "still" | "calm" | "off";

export const HEADER_ART_MODES: { mode: HeaderArtMode; label: string; note: string }[] = [
  { mode: "turning", label: "Turning", note: "the planet's surface under a sky that turns once in 30 minutes" },
  { mode: "still", label: "Still", note: "the same picture, the sky standing still" },
  { mode: "calm", label: "Calm", note: "stars and a low line of ground, nothing else" },
  { mode: "off", label: "Off", note: "no picture behind the header" },
];

/** Whose colours the picture wears: the place's own, or the colour scheme's. */
export const HEADER_ART_COLOURS: { colours: HeaderArtColours; label: string; note: string }[] = [
  { colours: "real", label: "Real colours", note: "the system's own: its star's light, the body's air and ground, each plant in its own colour" },
  { colours: "scheme", label: "Colour scheme", note: "everything in the colours of the scheme you chose" },
];

const KEY = "edexo.headerArt";
const COLOURS_KEY = "edexo.headerArt.colours";
export const HEADER_ART_EVENT = "edexo:header-art";

export function headerArtMode(): HeaderArtMode {
  try {
    const v = localStorage.getItem(KEY);
    if (v === "turning" || v === "still" || v === "calm" || v === "off") return v;
  } catch {
    /* storage blocked: the default */
  }
  return "turning";
}

export function headerArtColours(): HeaderArtColours {
  try {
    if (localStorage.getItem(COLOURS_KEY) === "scheme") return "scheme";
  } catch {
    /* storage blocked: the default */
  }
  return "real";
}

function keep(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    /* storage blocked: this window, this session */
  }
  window.dispatchEvent(new CustomEvent(HEADER_ART_EVENT));
}

export const setHeaderArtMode = (mode: HeaderArtMode): void => keep(KEY, mode);
export const setHeaderArtColours = (colours: HeaderArtColours): void => keep(COLOURS_KEY, colours);

function subscribe(cb: () => void): () => void {
  // Another window of the app changed it.
  const onStorage = (e: StorageEvent) => {
    if (e.key === KEY || e.key === COLOURS_KEY || e.key === null) cb();
  };
  window.addEventListener(HEADER_ART_EVENT, cb);
  window.addEventListener("storage", onStorage);
  return () => {
    window.removeEventListener(HEADER_ART_EVENT, cb);
    window.removeEventListener("storage", onStorage);
  };
}

export function useHeaderArtMode(): HeaderArtMode {
  return useSyncExternalStore(subscribe, headerArtMode, () => "turning");
}

export function useHeaderArtColours(): HeaderArtColours {
  return useSyncExternalStore(subscribe, headerArtColours, () => "real");
}
