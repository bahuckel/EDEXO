import path from "node:path";
import { gzip as gzipCb } from "node:zlib";
import express from "express";
import { localOnly, requestIsFromThisPc } from "../lanAuth.js";
import { forOtherDevices } from "../otherDevices.js";

/** Below this, framing and CPU cost more than the bytes saved. */
export const GZIP_MIN_BYTES = 8192;

/**
 * Send an already-serialized JSON body, gzipped when the client accepts it.
 *
 * The snapshot is ~630 KB of highly repetitive JSON and compresses ~85%. Compression runs on the
 * zlib threadpool, not the event loop, so a poll no longer costs the main thread anything beyond
 * the serialize it already did. `onSent` reports both sizes for the perf log.
 *
 * Not for this PC's own windows (load-time audit 2026-10-22): over loopback the bytes cost nothing
 * and the gzip and the window's gunzip are pure cost (0.8-10 MB on each window's first load).
 *
 * Another device gets it without the home folder (otherDevices.ts), as every `res.json` answer.
 */
export function sendJson(
  req: express.Request,
  res: express.Response,
  body: string,
  onSent?: (rawBytes: number, sentBytes: number) => void,
): void {
  const local = requestIsFromThisPc(req);
  const raw = Buffer.from(local ? body : forOtherDevices(body), "utf8");
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Vary", "Accept-Encoding");
  const acceptsGzip = String(req.headers["accept-encoding"] ?? "").includes("gzip");
  if (!acceptsGzip || raw.length < GZIP_MIN_BYTES || local) {
    onSent?.(raw.length, raw.length);
    res.end(raw);
    return;
  }
  gzipCb(raw, { level: 6 }, (err, gz) => {
    if (err || res.writableEnded) {
      onSent?.(raw.length, raw.length);
      if (!res.writableEnded) res.end(raw);
      return;
    }
    res.setHeader("Content-Encoding", "gzip");
    onSent?.(raw.length, gz.length);
    res.end(gz);
  });
}

export function assertInsideDir(dir: string, candidate: string): boolean {
  const base = path.resolve(dir);
  const abs = path.resolve(candidate);
  const rel = path.relative(base, abs);
  return (rel === "" || !rel.startsWith("..")) && !path.isAbsolute(rel);
}

type SwitchResult = { ok: boolean; error?: string };

/**
 * A switch the launcher or a window flips: 501 when this build has no such setting, 400 unless the body holds a true
 * or false, then set it and push. The setter is read per request. One that answers `{ ok, error }` is passed on.
 */
export function switchRoute(
  app: express.Express,
  route: string,
  opts: { scheduleBroadcast?: () => void },
  setter: () => ((value: boolean) => SwitchResult | void) | undefined,
  /** Community switches send `enabled` and answer this PC only; the others send `value`. */
  field: "value" | "enabled" = "value",
): void {
  const handler: express.RequestHandler = (req, res) => {
    const set = setter();
    if (typeof set !== "function") {
      res.status(501).json({ ok: false, error: "Not available" });
      return;
    }
    const value: unknown = req.body?.[field];
    if (typeof value !== "boolean") {
      const error = field === "value" ? 'JSON body must include boolean "value".' : "enabled must be a boolean.";
      res.status(400).json({ ok: false, error });
      return;
    }
    const answer = set(value);
    const r = field === "enabled" && answer ? answer : { ok: true };
    if (r.ok) opts.scheduleBroadcast?.();
    res.status(r.ok ? 200 : 400).json(r);
  };
  if (field === "enabled") app.post(route, localOnly, handler);
  else app.post(route, handler);
}

type Point = { x: number; y: number; z: number };
/** What a route answers when {@link pointFromQuery} has nothing. */
export const NO_POSITION = "No position: give x, y, z, or fly a jump so the journals have one.";

/** The point a query asks from (`x`, `y`, `z`), else `fallback`: where the ship is. */
export function pointFromQuery(q: express.Request["query"], fallback: Point | null | undefined): Point | null {
  const [x, y, z] = [q.x, q.y, q.z].map(Number) as [number, number, number];
  return q.x !== undefined && [x, y, z].every(Number.isFinite) ? { x, y, z } : (fallback ?? null);
}
