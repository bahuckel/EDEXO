/**
 * Screenshots (plan-1.4.8 item 14, owner 2026-12-17): the files the launcher's Screenshots dialog converts. The
 * pictures are decoded and encoded in the launcher (Chromium's canvas: jpg, png, webp, and webp lossless at quality 1;
 * BMP written by launcher/screenshotEncode.js); here only listing a folder, reading one picture, saving one (with its
 * source's date), and the journal's `Screenshot` events, for the system and body in the file name.
 *
 * The game re-uses screenshot numbers after deletes (Screenshot_0001.bmp again): an event is matched to a file by its
 * name and a time within two minutes of the file's write time, never by the name alone.
 */
import { createReadStream, existsSync, mkdirSync, readFileSync, readdirSync, statSync, utimesSync } from "node:fs";
import path from "node:path";
import { writeFileAtomic } from "./atomicWrite.js";

export const IMAGE_EXT = /\.(bmp|png|jpe?g|webp)$/i;
const MIME: Record<string, string> = {
  ".bmp": "image/bmp",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
};
const LIST_MAX = 10_000;
const MATCH_MS = 120_000;

export interface ImageFileDTO {
  name: string;
  bytes: number;
  mtimeMs: number;
}

/** A picture file path from the launcher: absolute, a picture's extension, no `..` games. */
export function pictureFile(p: unknown): string | null {
  if (typeof p !== "string" || !p || !path.isAbsolute(p) || !IMAGE_EXT.test(p)) return null;
  return path.normalize(p);
}

export function mimeOf(file: string): string {
  return MIME[path.extname(file).toLowerCase()] ?? "application/octet-stream";
}

/** The pictures in a folder (not its subfolders), newest first. */
export function listImages(dir: string): { ok: true; dir: string; files: ImageFileDTO[]; more: boolean } | { ok: false; error: string } {
  if (!path.isAbsolute(dir)) return { ok: false, error: "Not a folder path." };
  let names: string[];
  try {
    names = readdirSync(dir);
  } catch (e) {
    return { ok: false, error: (e as NodeJS.ErrnoException)?.code === "ENOENT" ? "That folder is not there." : String(e) };
  }
  const files: ImageFileDTO[] = [];
  for (const name of names) {
    if (!IMAGE_EXT.test(name)) continue;
    try {
      const st = statSync(path.join(dir, name));
      if (st.isFile()) files.push({ name, bytes: st.size, mtimeMs: Math.round(st.mtimeMs) });
    } catch {
      /* gone meanwhile */
    }
  }
  files.sort((a, b) => b.mtimeMs - a.mtimeMs || a.name.localeCompare(b.name));
  return { ok: true, dir, files: files.slice(0, LIST_MAX), more: files.length > LIST_MAX };
}

export function openImage(file: string): { stream: NodeJS.ReadableStream; bytes: number; mime: string } | null {
  try {
    const st = statSync(file);
    if (!st.isFile()) return null;
    return { stream: createReadStream(file), bytes: st.size, mime: mimeOf(file) };
  } catch {
    return null;
  }
}

/** `name (2).ext`, `name (3).ext` ... the first that is free. */
export function freeName(file: string, exists: (f: string) => boolean = existsSync): string {
  if (!exists(file)) return file;
  const ext = path.extname(file);
  const base = file.slice(0, -ext.length);
  for (let i = 2; i < 10_000; i++) {
    const f = `${base} (${i})${ext}`;
    if (!exists(f)) return f;
  }
  throw new Error("No free file name");
}

/**
 * Writes a converted picture: whole or not at all, beside any file of that name unless `replace`, dated as its source
 * (`mtimeMs`), so a folder sorted by date keeps the order the shots were taken in.
 */
export function saveImage(target: string, data: Buffer, mtimeMs: number | null, replace: boolean): string {
  mkdirSync(path.dirname(target), { recursive: true });
  const file = replace ? target : freeName(target);
  writeFileAtomic(file, data);
  if (mtimeMs != null && Number.isFinite(mtimeMs) && mtimeMs > 0) {
    const t = new Date(mtimeMs);
    utimesSync(file, t, t);
  }
  return file;
}

/** One journal `Screenshot` event. */
export interface ShotEvent {
  /** The file's name in the game's folder (`Screenshot_0106.bmp`). */
  name: string;
  atMs: number;
  system: string | null;
  body: string | null;
  width: number | null;
  height: number | null;
  /** Where the commander was over or on a planet; null in space. */
  lat: number | null;
  lon: number | null;
  /** Whose journal it is. */
  commander: string | null;
}

const num = (v: unknown): number | null => (typeof v === "number" ? v : null);
const text = (v: unknown): string | null => (typeof v === "string" && v ? v : null);

/** The `Screenshot` lines of one journal's text. */
export function shotEventsIn(journal: string): ShotEvent[] {
  const out: ShotEvent[] = [];
  let commander: string | null = null;
  for (const line of journal.split("\n")) {
    const shot = line.includes('"event":"Screenshot"');
    if (!shot && !line.includes('"event":"LoadGame"')) continue;
    try {
      const j = JSON.parse(line) as Record<string, unknown>;
      if (!shot) {
        commander = text(j.Commander) ?? commander;
        continue;
      }
      const fn = typeof j.Filename === "string" ? j.Filename : "";
      const at = Date.parse(String(j.timestamp ?? ""));
      if (!fn || !Number.isFinite(at)) continue;
      out.push({
        name: fn.split(/[\\/]/).pop() ?? fn,
        atMs: at,
        system: text(j.System),
        body: text(j.Body),
        width: num(j.Width),
        height: num(j.Height),
        lat: num(j.Latitude),
        lon: num(j.Longitude),
        commander,
      });
    } catch {
      /* a torn line */
    }
  }
  return out;
}

/**
 * When a journal began, from its name (Journal.2026-12-17T005207.01.log, or the old Journal.190101120000.01.log), read
 * as UTC: the game names them in local time, so callers allow a day either way. NaN when the name says nothing.
 */
export function journalStartFromName(name: string): number {
  const m = /^Journal\.(\d{4})-(\d{2})-(\d{2})T(\d{2})(\d{2})(\d{2})/i.exec(name) ?? /^Journal\.(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})\./i.exec(name);
  if (!m) return NaN;
  const y = m[1]!.length === 2 ? 2000 + Number(m[1]) : Number(m[1]);
  return Date.UTC(y, Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5]), Number(m[6]));
}

const DAY_MS = 86_400_000;
const LISTING_MS = 5_000;

/**
 * The journals' Screenshot events, read only from the journals that can hold a shot of that time (review 2026-12-18:
 * every journal was read in full on the first shot, and every one stat'ed on each): written to after the shot (its
 * write time at least the shot's) and begun before it (by its name, a day's slack for local time). A journal is read
 * again only when its size changed; the folder's listing is kept for 5 s across a batch.
 */
export function createShotIndex() {
  const perFile = new Map<string, { size: number; events: ShotEvent[] }>();
  let listing: { dir: string; at: number; files: Array<{ f: string; size: number; mtimeMs: number; startMs: number }> } | null = null;
  function journals(journalDir: string) {
    const t = Date.now();
    if (listing && listing.dir === journalDir && t - listing.at < LISTING_MS) return listing.files;
    let names: string[] = [];
    try {
      names = readdirSync(journalDir).filter((n) => /^Journal\..*\.log$/i.test(n));
    } catch {
      names = [];
    }
    const files: Array<{ f: string; size: number; mtimeMs: number; startMs: number }> = [];
    for (const n of names) {
      const f = path.join(journalDir, n);
      try {
        const st = statSync(f);
        files.push({ f, size: st.size, mtimeMs: st.mtimeMs, startMs: journalStartFromName(n) });
      } catch {
        /* gone */
      }
    }
    listing = { dir: journalDir, at: t, files };
    return files;
  }
  function eventsNear(journalDir: string, mtimeMs: number): ShotEvent[] {
    const all: ShotEvent[] = [];
    for (const j of journals(journalDir)) {
      if (j.mtimeMs < mtimeMs - MATCH_MS) continue;
      if (Number.isFinite(j.startMs) && j.startMs > mtimeMs + DAY_MS) continue;
      let hit = perFile.get(j.f);
      if (!hit || hit.size !== j.size) {
        let journal = "";
        try {
          journal = readFileSync(j.f, "utf8");
        } catch {
          continue;
        }
        hit = { size: j.size, events: journal.includes('"event":"Screenshot"') ? shotEventsIn(journal) : [] };
        perFile.set(j.f, hit);
      }
      all.push(...hit.events);
    }
    return all;
  }
  function closest(journalDir: string, name: string, mtimeMs: number): ShotEvent | null {
    let best: ShotEvent | null = null;
    for (const e of eventsNear(journalDir, mtimeMs)) {
      if (e.name.toLowerCase() !== name.toLowerCase()) continue;
      const d = Math.abs(e.atMs - mtimeMs);
      if (d <= MATCH_MS && (!best || d < Math.abs(best.atMs - mtimeMs))) best = e;
    }
    return best;
  }
  return {
    /** The event for a file: same name, closest in time within two minutes of its write time; null when none. */
    find(journalDir: string, name: string, mtimeMs: number): ShotEvent | null {
      const hit = closest(journalDir, name, mtimeMs);
      if (hit || Date.now() - mtimeMs > MATCH_MS) return hit;
      // Just taken: its line is newer than the listing kept from the shot before it.
      listing = null;
      return closest(journalDir, name, mtimeMs);
    },
  };
}
