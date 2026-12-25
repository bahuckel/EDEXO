/**
 * The System map's generated pictures: each drawn once, after paint and one per task (a map of many bodies never holds
 * a frame), and kept as a PNG data URL, so the snapshot camera's copy of the drawing has them too.
 */
import { useEffect, useState } from "react";

const KEPT_MAX = 400;
const urls = new Map<string, string | null>();

/** A page with a document, not jsdom (tests: its canvas only logs "not implemented"). */
export function canDrawPictures(): boolean {
  return typeof document !== "undefined" && !(typeof navigator !== "undefined" && /jsdom/i.test(navigator.userAgent));
}

function draw(key: string, w: number, h: number, render: () => Uint8ClampedArray | null): void {
  let url: string | null = null;
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d");
  const data = ctx ? render() : null;
  if (ctx && data) {
    const img = ctx.createImageData(w, h);
    img.data.set(data);
    ctx.putImageData(img, 0, 0);
    url = canvas.toDataURL("image/png");
  }
  // The oldest picture out, not all of them.
  if (urls.size >= KEPT_MAX) urls.delete(urls.keys().next().value!);
  urls.set(key, url);
}

/** The picture for `key` (`render`: its RGBA pixels), or null until it is drawn, or where nothing can draw it. */
export function usePicture(key: string | null, w: number, h: number, render: () => Uint8ClampedArray | null): string | null {
  const kept = key == null ? null : urls.get(key);
  const [, setDrawn] = useState(0);
  const missing = kept === undefined;
  useEffect(() => {
    if (key == null || !missing || !canDrawPictures()) return;
    let live = true;
    const t = setTimeout(() => {
      if (!urls.has(key)) draw(key, w, h, render);
      if (live) setDrawn((n) => n + 1);
    }, 0);
    return () => {
      live = false;
      clearTimeout(t);
    };
    // `render`, `w` and `h` belong to the key.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, missing]);
  return kept ?? null;
}
