/**
 * Access key for LAN-bound instances.
 *
 * The default bind is `0.0.0.0`, so every device on the network could reach the mutating endpoints
 * — `POST /api/exobiology/reset`, `/api/settings/*`, `/api/ui/view-system`, `/api/exomastery/reload`,
 * `/api/hud/*`
 * — with no credential at all. On a home LAN that is mostly a nuisance rather than a breach, but
 * "mostly" is not a security model, and the reset endpoint destroys journal-derived state.
 *
 * The rule here is deliberately narrow:
 *
 *   - loopback is always allowed, so the app on this PC (and Electron) behaves exactly as before;
 *   - every other remote address must present the key, once, and then holds a cookie;
 *   - a client that fails the check gets 401 and never reaches the route handlers or the JSON body
 *     parser, because the guard is the first middleware.
 *
 * The key lives next to the user settings so a phone's bookmark keeps working across restarts.
 * Delete that file to invalidate every paired device.
 */
import { randomBytes, timingSafeEqual } from "node:crypto";
import { chmodSync, existsSync, readFileSync, statSync } from "node:fs";
import type { IncomingMessage } from "node:http";
import type { RequestHandler } from "express";
import { writeFileAtomic } from "./atomicWrite.js";

/** `?k=` in a LAN URL — short, because it is typed by hand off a phone screen often enough. */
export const LAN_KEY_QUERY = "k";
export const LAN_KEY_COOKIE = "edexo_lan_key";
export const LAN_KEY_HEADER = "x-edexo-lan-key";

/** 16 bytes of base64url. Long enough that guessing is hopeless, short enough to retype. */
const LAN_KEY_BYTES = 16;

export function generateLanKey(): string {
  return randomBytes(LAN_KEY_BYTES).toString("base64url");
}

/**
 * Loopback covers IPv4 `127.0.0.0/8`, IPv6 `::1`, and the IPv4-mapped form Node reports on a
 * dual-stack listener (`::ffff:127.0.0.1`).
 */
export function isLoopbackAddress(addr: string | null | undefined): boolean {
  if (!addr) return false;
  const a = addr.trim().toLowerCase();
  if (a === "::1" || a === "::ffff:127.0.0.1") return true;
  const v4 = a.startsWith("::ffff:") ? a.slice("::ffff:".length) : a;
  return /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(v4);
}

/** Headers a proxy adds to say who the real client is. */
const PROXY_HEADERS = ["x-forwarded-for", "x-real-ip", "cf-connecting-ip", "true-client-ip", "forwarded"] as const;

/**
 * From this PC itself: a loopback peer that is not a proxy relaying someone else (review 2026-11-10 C2). A tunnel or
 * reverse proxy on this PC (the Cloudflare tunnel service, for one) connects over loopback, so every request through
 * it read as this PC's own: no access key, and every PC-only route. A request naming another client in a proxy
 * header is another device, whatever socket it came in on.
 */
export function requestIsFromThisPc(req: {
  socket?: { remoteAddress?: string | null } | null;
  headers?: Record<string, string | string[] | undefined>;
}): boolean {
  if (!isLoopbackAddress(req.socket?.remoteAddress)) return false;
  return !requestCameThroughProxy(req);
}

/** A request a proxy or tunnel relayed: it names the real client in a header. */
export function requestCameThroughProxy(req: { headers?: Record<string, string | string[] | undefined> }): boolean {
  return PROXY_HEADERS.some((h) => req.headers?.[h] !== undefined);
}

export function parseCookieHeader(raw: string | undefined | null): Record<string, string> {
  const out: Record<string, string> = {};
  if (!raw) return out;
  for (const part of raw.split(";")) {
    const eq = part.indexOf("=");
    if (eq < 0) continue;
    const name = part.slice(0, eq).trim();
    if (!name || name in out) continue;
    try {
      out[name] = decodeURIComponent(part.slice(eq + 1).trim());
    } catch {
      out[name] = part.slice(eq + 1).trim();
    }
  }
  return out;
}

/** Constant-time compare; `timingSafeEqual` throws on a length mismatch, which is itself a leak. */
export function keysMatch(a: string | null | undefined, b: string | null | undefined): boolean {
  if (!a || !b) return false;
  const ba = Buffer.from(a, "utf8");
  const bb = Buffer.from(b, "utf8");
  if (ba.length !== bb.length) return false;
  return timingSafeEqual(ba, bb);
}

/** Query string first (the pairing link), then the header (scripts), then the cookie (paired). */
export function readLanKeyFromRequest(req: IncomingMessage): { key: string | null; fromQuery: boolean } {
  // A request-target URL cannot read (`//[`) carries no key: it threw, a 500 with a stack instead of the 401 (C9).
  let q: string | null = null;
  try {
    q = new URL(req.url ?? "/", "http://127.0.0.1").searchParams.get(LAN_KEY_QUERY);
  } catch {
    q = null;
  }
  if (q) return { key: q, fromQuery: true };
  const header = req.headers[LAN_KEY_HEADER];
  const headerValue = Array.isArray(header) ? header[0] : header;
  if (headerValue) return { key: headerValue, fromQuery: false };
  const cookie = parseCookieHeader(req.headers.cookie)[LAN_KEY_COOKIE];
  return { key: cookie ?? null, fromQuery: false };
}

/** Relayed by a proxy on this PC: a loopback socket naming another client (see {@link requestIsFromThisPc}). */
function relayedByProxy(req: Parameters<typeof requestIsFromThisPc>[0]): boolean {
  return isLoopbackAddress(req.socket?.remoteAddress) && !requestIsFromThisPc(req);
}

export function requestIsAuthorized(req: IncomingMessage, lanKey: string | null): boolean {
  // LAN access off: the server listens on this PC only, and a tunnel on this PC must not reopen it (review C2).
  if (!lanKey) return !relayedByProxy(req);
  if (requestIsFromThisPc(req)) return true;
  return keysMatch(readLanKeyFromRequest(req).key, lanKey);
}

/** `http://192.168.1.10:7111` → `http://192.168.1.10:7111/?k=…`, the form a phone can bookmark. */
export function lanUrlWithKey(baseUrl: string, lanKey: string | null): string {
  if (!lanKey) return baseUrl;
  const u = new URL(baseUrl);
  if (!u.pathname || u.pathname === "") u.pathname = "/";
  u.searchParams.set(LAN_KEY_QUERY, lanKey);
  return u.toString();
}

/*
  The key file readable by its owner only (review 2026-11-07 §7): it was written with the default mode, 0644 on Linux,
  so any account on the machine could read the key. Windows keeps the user profile's own ACL either way.
*/
const KEY_FILE_MODE = 0o600;

/** The file calls tightenKeyFile makes, swappable so its mode logic is tested on Windows too (plan 2.8). */
type KeyFileOps = { platform: NodeJS.Platform; modeOf: (file: string) => number; chmod: (file: string, mode: number) => void };
const realKeyFileOps: KeyFileOps = {
  platform: process.platform,
  modeOf: (file) => statSync(file).mode,
  chmod: (file, mode) => chmodSync(file, mode),
};

/** A key file from before is narrowed to the owner too; best-effort. */
export function tightenKeyFile(file: string, ops: KeyFileOps = realKeyFileOps): void {
  if (ops.platform === "win32") return;
  try {
    if ((ops.modeOf(file) & 0o077) !== 0) ops.chmod(file, KEY_FILE_MODE);
  } catch {
    /* the key still works */
  }
}

/**
 * Read the stored key, or mint and store one. Best-effort: if the file cannot be written the key
 * still works for this run, it just will not survive a restart.
 */
export function loadOrCreateLanKey(file: string): string {
  try {
    if (existsSync(file)) {
      const stored = readFileSync(file, "utf8").trim();
      if (stored.length >= 16) {
        tightenKeyFile(file);
        return stored;
      }
    }
  } catch {
    /* fall through and mint a new one */
  }
  const key = generateLanKey();
  try {
    writeFileAtomic(file, `${key}\n`, { encoding: "utf8", mode: KEY_FILE_MODE });
  } catch {
    /* in-memory only for this run */
  }
  return key;
}

const UNAUTHORIZED_HTML = `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>EDEXO — access key required</title>
<style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#0b0a0d;color:#e8e2da;font:15px/1.5 system-ui,sans-serif}
main{max-width:30rem;padding:1.5rem;border:1px solid rgba(255,106,26,.35);border-radius:10px;background:#12121a}
h1{margin:0 0 .6rem;font-size:1.1rem;color:#ff6a1a}p{margin:.6rem 0}code{color:#ffb27a}</style>
<main><h1>Access key required</h1>
<p>This EDEXO is running on a local network. Devices other than the host PC need the
access key that the launcher shows under <strong>Settings &rarr; Network settings &rarr; LAN</strong>.</p>
<p>Open the full link from there — it ends in <code>?k=…</code> — and this device stays paired.</p></main>`;

/** A host name (no port) that means this PC. */
export function isLoopbackHostName(host: string): boolean {
  const h = host.trim().toLowerCase().replace(/^\[|\]$/g, "");
  return h === "localhost" || h.endsWith(".localhost") || isLoopbackAddress(h);
}

/** The host name of a `Host` header or an origin URL, without the port; null when unreadable. */
export function hostNameOf(value: string): string | null {
  const v = value.trim();
  if (!v) return null;
  try {
    return new URL(v.includes("://") ? v : `http://${v}`).hostname.replace(/^\[|\]$/g, "").toLowerCase();
  } catch {
    return null;
  }
}

/**
 * Whether a request may come from where it says it comes from (combined plan 1.4, 2026-10-01).
 *
 * Loopback is trusted, and a web page the commander opens can reach loopback: by DNS rebinding (a
 * name that resolves to 127.0.0.1 makes the page same-origin with the app, so it can read answers,
 * the LAN key included), by plain cross-site POSTs (no preflight for a body-less or text/plain
 * POST), and by opening the WebSocket (browsers apply no same-origin rule to it). So:
 * - from this PC, where trust is unconditional, `Host` must name this PC or one of its LAN addresses,
 *   any port (the dev server proxies through another); a rebinding page sends its own name. Other
 *   devices need the access key anyway and may use any name (a public URL, a DDNS name);
 * - a state-changing request (anything but GET/HEAD/OPTIONS) and every WebSocket handshake with an
 *   `Origin` must be same-origin (the Origin's host is the request's Host) or come from one of ours.
 *   No `Origin` is allowed: Electron's own requests, scripts.
 */
export function requestOriginIsAllowed(
  req: IncomingMessage,
  allowedHost: (hostName: string) => boolean,
  opts: { checkOrigin: boolean },
): boolean {
  /*
    Never through a proxy or tunnel (owner 2026-11-13: EDEXO is not to be reached that way, the Cloudflare tunnel service
    on this PC included). Before, such a request only counted as another device's and passed with the access key.
  */
  if (requestCameThroughProxy(req)) return false;
  const ours = (name: string | null) => name !== null && (isLoopbackHostName(name) || allowedHost(name));
  const host = req.headers.host ? hostNameOf(req.headers.host) : null;
  if (req.headers.host && requestIsFromThisPc(req) && !ours(host)) return false;
  if (!opts.checkOrigin) return true;
  const origin = req.headers.origin;
  if (origin === undefined) return true;
  if (origin === "null") return false;
  const originHost = hostNameOf(origin);
  /*
    The port and the scheme count (review 2026-11-10 C9): any page on `localhost:<any port>` had this PC's full trust
    for body-less POSTs. Same-origin is the request's own host and port over http; one of our names, on the port the
    request came in on. The dev server keeps its own Host when it proxies (vite.config.ts), so its pages are
    same-origin.
  */
  const o = urlOf(origin);
  const originPort = o ? o.port || (o.protocol === "https:" ? "443" : "80") : null;
  const hostPort = req.headers.host ? (urlOf(`http://${req.headers.host}`)?.port || "80") : null;
  const ownPort = typeof req.socket?.localPort === "number" ? String(req.socket.localPort) : hostPort;
  const sameOrigin = originHost !== null && originHost === host && o?.protocol === "http:" && originPort === hostPort;
  return sameOrigin || (ours(originHost) && originPort !== null && (originPort === ownPort || originPort === hostPort));
}

function urlOf(value: string): URL | null {
  try {
    return new URL(value.trim());
  } catch {
    return null;
  }
}

export function createOriginGuard(allowedHost: (hostName: string) => boolean): RequestHandler {
  return (req, res, next) => {
    /*
      No API answer to a page of another site (review 2026-11-10 C1), GETs included, which the Origin test below lets
      through: an `<img>` on any web page could make a GET route stat a network path on this PC. Browsers send
      `Sec-Fetch-Site`; the app's windows, the phone and OBS are same-origin or "none", and scripts send nothing.
    */
    if (req.headers["sec-fetch-site"] === "cross-site" && (req.path === "/api" || req.path.startsWith("/api/"))) {
      res.status(403).json({ error: "foreign_origin" });
      return;
    }
    const m = req.method.toUpperCase();
    const checkOrigin = m !== "GET" && m !== "HEAD" && m !== "OPTIONS";
    if (requestOriginIsAllowed(req, allowedHost, { checkOrigin })) {
      next();
      return;
    }
    res.status(403).json({ error: "foreign_origin" });
  };
}

/**
 * For routes that act on this PC or on the commander's consent: folders and files on disk, stored
 * credentials, switches that send data to other services, large downloads, resets (combined plan
 * 1.4). A paired phone or tablet can still read and use everything else.
 */
export const localOnly: RequestHandler = (req, res, next) => {
  if (requestIsFromThisPc(req)) {
    next();
    return;
  }
  res.status(403).json({ ok: false, error: "This can only be changed on the PC running the app." });
};

/**
 * Express guard. Pass `null` to disable it entirely (loopback-only binds, where there is nothing
 * to protect against that a local process could not already do).
 */
export function createLanAuthGuard(lanKey: string | null): RequestHandler {
  return (req, res, next) => {
    if (!lanKey) {
      // LAN access off: the server listens on this PC only, and a tunnel on this PC must not reopen it (review C2).
      if (relayedByProxy(req)) res.status(403).json({ error: "lan_access_off" });
      else next();
      return;
    }
    if (requestIsFromThisPc(req)) {
      next();
      return;
    }
    const { key, fromQuery } = readLanKeyFromRequest(req);
    if (!keysMatch(key, lanKey)) {
      res.status(401);
      if (String(req.headers.accept ?? "").includes("text/html")) {
        res.type("text/html; charset=utf-8").send(UNAUTHORIZED_HTML);
      } else {
        res.json({ error: "lan_key_required" });
      }
      return;
    }
    if (fromQuery) {
      // One year: the phone pairs once. Not `Secure` — this is plain HTTP on a home LAN.
      res.setHeader(
        "Set-Cookie",
        `${LAN_KEY_COOKIE}=${encodeURIComponent(lanKey)}; Path=/; Max-Age=31536000; SameSite=Lax; HttpOnly`,
      );
      // Redirect the pairing navigation to the clean URL so the key stops riding in the address
      // bar, browser history and any Referer the page later sends.
      if (req.method === "GET" && String(req.headers.accept ?? "").includes("text/html")) {
        const url = new URL(req.originalUrl || req.url || "/", "http://127.0.0.1");
        url.searchParams.delete(LAN_KEY_QUERY);
        res.redirect(302, `${url.pathname}${url.search}`);
        return;
      }
    }
    next();
  };
}
