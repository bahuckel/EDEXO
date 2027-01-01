/*
  Screenshots (plan-1.4.8 item 14): a picture in, the chosen format out, in the launcher (launcher/screenshots.js) with Chromium's own codecs (no
  new dependency). Measured in Chromium 2026-12-18: webp at quality 1.0 is lossless (0 of 12,288 values differ), jpeg
  1.0 is not, png is; createImageBitmap reads the game's BMP. Only BMP is written here (24-bit, bottom-up).
*/

import { stampTime, type Strip } from "./pictureStamp";

export type ShotFormat = "jpg" | "png" | "webp" | "webp-lossless" | "bmp";

export const FORMATS: Record<ShotFormat, { label: string; ext: string; mime: string; quality: boolean }> = {
  jpg: { label: "JPEG", ext: ".jpg", mime: "image/jpeg", quality: true },
  webp: { label: "WebP", ext: ".webp", mime: "image/webp", quality: true },
  "webp-lossless": { label: "WebP lossless", ext: ".webp", mime: "image/webp", quality: false },
  png: { label: "PNG (lossless)", ext: ".png", mime: "image/png", quality: false },
  bmp: { label: "BMP (as the game writes)", ext: ".bmp", mime: "image/bmp", quality: false },
};

export function cleanFormat(f: unknown): ShotFormat {
  return typeof f === "string" && Object.prototype.hasOwnProperty.call(FORMATS, f) ? (f as ShotFormat) : "jpg";
}

/**
 * A 24-bit BMP of RGBA pixels (alpha dropped): rows bottom-up, each padded to 4 bytes, as the game writes them.
 */
export function bmpBytes(img: { width: number; height: number; data: Uint8ClampedArray | Uint8Array }): Uint8Array {
  const { width: w, height: h, data } = img;
  const row = (w * 3 + 3) & ~3;
  const size = 54 + row * h;
  const out = new Uint8Array(size);
  const v = new DataView(out.buffer);
  out[0] = 0x42;
  out[1] = 0x4d;
  v.setUint32(2, size, true);
  v.setUint32(10, 54, true);
  v.setUint32(14, 40, true);
  v.setInt32(18, w, true);
  v.setInt32(22, h, true);
  v.setUint16(26, 1, true);
  v.setUint16(28, 24, true);
  v.setUint32(34, row * h, true);
  v.setInt32(38, 2835, true); // 72 dpi
  v.setInt32(42, 2835, true);
  for (let y = 0; y < h; y++) {
    let o = 54 + (h - 1 - y) * row;
    let i = y * w * 4;
    for (let x = 0; x < w; x++, i += 4, o += 3) {
      out[o] = data[i + 2] ?? 0;
      out[o + 1] = data[i + 1] ?? 0;
      out[o + 2] = data[i] ?? 0;
    }
  }
  return out;
}

/** The most pixels a side a WebP file can hold. */
const WEBP_MAX = 16_383;

/**
 * Encodes a decoded picture, with a strip under it when there is one. `quality` 0-1 for jpg and webp.
 */
export async function encodePicture(bitmap: ImageBitmap, format: ShotFormat, quality: number, strip?: Strip): Promise<Blob> {
  const { width } = bitmap;
  const height = bitmap.height + (strip?.height ?? 0);
  if (format.startsWith("webp") && Math.max(width, height) > WEBP_MAX)
    throw new Error(`${width} × ${height} is more than a WebP can hold (${WEBP_MAX.toLocaleString("en-US")} a side): choose JPEG or PNG`);
  const canvas = new OffscreenCanvas(width, height);
  const g = canvas.getContext("2d", { alpha: false });
  if (!g) throw new Error("No canvas to draw on");
  g.drawImage(bitmap, 0, 0);
  strip?.draw(g, bitmap.height);
  if (format === "bmp") {
    const id = g.getImageData(0, 0, width, height);
    return new Blob([bmpBytes(id) as BlobPart], { type: "image/bmp" });
  }
  const f = FORMATS[format];
  const q = format === "webp-lossless" ? 1 : Math.min(1, Math.max(0.01, quality));
  const blob = await canvas.convertToBlob({ type: f.mime, quality: f.quality || format === "webp-lossless" ? q : undefined });
  // Chromium falls back to PNG for a type it cannot write: never save PNG bytes under another name.
  if (blob.type !== f.mime) throw new Error(`This app cannot write ${f.label}`);
  return blob;
}

/** A JPEG with the time it was taken in its EXIF data ("Date taken"), which Chromium leaves out; other formats as they are. */
export function dated(blob: Blob, mtimeMs: number): Blob {
  if (blob.type !== "image/jpeg") return blob;
  const d = new Date(mtimeMs);
  const p2 = (n: number) => String(n).padStart(2, "0");
  const taken = `${d.getFullYear()}:${p2(d.getMonth() + 1)}:${p2(d.getDate())} ${p2(d.getHours())}:${p2(d.getMinutes())}:${p2(d.getSeconds())}\0`;
  const out = new Uint8Array(74);
  const v = new DataView(out.buffer);
  const put = (at: number, s: string) => out.set(new TextEncoder().encode(s), at);
  /** A directory of one entry: its tag, type, count and value. */
  const directory = (at: number, tag: number, type: number, count: number, value: number) => {
    v.setUint16(at, 1, true);
    v.setUint16(at + 2, tag, true);
    v.setUint16(at + 4, type, true);
    v.setUint32(at + 6, count, true);
    v.setUint32(at + 10, value, true);
  };
  v.setUint16(0, 0xffe1);
  v.setUint16(2, out.length - 2);
  put(4, "Exif\0\0II*\0");
  v.setUint32(14, 8, true); // offsets count from the "II"
  directory(18, 0x8769, 4, 1, 26);
  directory(36, 0x9003, 2, taken.length, 44); // DateTimeOriginal
  put(54, taken);
  return new Blob([blob.slice(0, 2), out as BlobPart, blob.slice(2)], { type: blob.type });
}

/** What the journal says of a shot (`Screenshot`, and whose journal it is). */
export interface ShotDetails {
  commander: string | null;
  system: string | null;
  body: string | null;
  lat: number | null;
  lon: number | null;
  /** When it was taken. */
  atMs: number;
  /** The last plant scanned there before it; at a phenomenon, what was scanned of it. */
  plant?: string | null;
  /** The notable stellar phenomenon it was taken at. */
  nsp?: string | null;
  /** For the marked pictures' folders. */
  sector?: string | null;
}

/** Which of them go under the picture. */
export interface ShotDetailPrefs {
  commander: boolean;
  place: boolean;
  time: boolean;
  coords: boolean;
}

/** The lines of a marked shot: who and when, then where; above them the phenomenon it was taken at and a plant shot's plant. */
export function shotLines(d: ShotDetails, want: ShotDetailPrefs, plantShot = false): string[] {
  // A body's name has its system's in front; a station's, or Earth's, has not.
  const place = d.system && d.body && !d.body.startsWith(d.system) ? `${d.system} · ${d.body}` : d.body || d.system;
  const line = (...parts: (string | null | false)[]) => parts.filter(Boolean).join(" · ");
  return [
    line(d.nsp ?? null, plantShot && d.plant !== d.nsp && (d.plant ?? null)),
    line(want.commander && d.commander && `CMDR ${d.commander}`, want.time && stampTime(new Date(d.atMs))),
    line(want.place && place, want.coords && d.lat != null && d.lon != null && `${d.lat.toFixed(4)} / ${d.lon.toFixed(4)}`),
  ].filter(Boolean);
}

const safe = (s: string) => s.replace(CONTROL, "").replace(BAD, "_").trim().replace(/[. ]+$/, "");

/** Where a marked shot goes under the output folder: `Marked`, or `Marked\<sector>`. */
export function markedFolders(bySector: boolean, sector: string | null | undefined): string[] {
  const own = bySector && sector ? safe(sector) : "";
  return own ? ["Marked", own] : ["Marked"];
}

// What Windows refuses in a file name; control characters are taken out first (CONTROL).
const BAD = /[<>:"/\\|?*]/g;
const CONTROL = new RegExp("[" + String.fromCharCode(0) + "-" + String.fromCharCode(31) + "]", "g");

/**
 * The output file's name from the pattern: {system} {body} {date} {time} {orig} {n}. A token with nothing to put in
 * (no journal line for an old shot) goes with the spaces, dashes and underscores beside it; an empty result is the
 * original's name.
 */
export function outputName(
  pattern: string,
  shot: { orig: string; mtimeMs: number; system?: string | null; body?: string | null },
  format: ShotFormat,
): string {
  const base = shot.orig.replace(/\.[^.]+$/, "");
  const d = new Date(shot.mtimeMs);
  const p2 = (n: number) => String(n).padStart(2, "0");
  const num = /(\d+)$/.exec(base);
  const vals: Record<string, string> = {
    system: shot.system ?? "",
    // The body's name without the system's in front ("Dehau CG-V d3-1126 A" -> "A"); none when it is the system's own
    // name (the main star of a one-star system), which {system} already says.
    body:
      shot.body && shot.system && shot.body.startsWith(shot.system + " ")
        ? shot.body.slice(shot.system.length + 1)
        : shot.body && shot.body !== shot.system
          ? shot.body
          : "",
    date: `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`,
    time: `${p2(d.getHours())}-${p2(d.getMinutes())}-${p2(d.getSeconds())}`,
    orig: base,
    n: num ? num[1] ?? "" : "",
  };
  let name = (pattern || "{orig}").replace(/\{(\w+)\}/g, (m, k: string) => (k in vals ? (vals[k] ?? "").replace(BAD, "_") : m));
  name = name
    .replace(CONTROL, "")
    .replace(BAD, "_")
    .replace(/([ _-])[ _-]+/g, "$1")
    .replace(/^[ ._-]+|[ ._-]+$/g, "")
    .slice(0, 180);
  return (name || base) + FORMATS[format].ext;
}

/**
 * The name of a marked picture that shows a plant or a phenomenon: where it was taken first, so that a folder by name has
 * it beside the other pictures of its system, then what it shows. Null for any other picture. No date: the file has it.
 */
export function namedFor(d: ShotDetails, plantShot: boolean, format: ShotFormat): string | null {
  const what = (plantShot && d.plant) || d.nsp;
  if (!what) return null;
  const place = d.system && d.body && !d.body.startsWith(d.system) ? `${d.system} ${d.body}` : (d.body ?? d.system);
  return [place, what].filter(Boolean).map((s) => safe(s!)).join(" - ").slice(0, 180) + FORMATS[format].ext;
}

export function sizeText(n: number): string {
  if (n >= 1e9) return `${(n / 1e9).toFixed(2)} GB`;
  if (n >= 1e6) return `${(n / 1e6).toFixed(1)} MB`;
  if (n >= 1e3) return `${Math.round(n / 1e3)} KB`;
  return `${n} B`;
}
