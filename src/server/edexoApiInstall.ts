/**
 * This EDEXO's install token at EDEXO-API: a random string the service hands out once, not tied to a name, kept in its
 * own file beside the settings, never in the settings JSON. Everything EDEXO sends there goes under it
 * (edexoApiUploader.ts, giantScanUploader.ts), so the senders share one of these.
 */
import path from "node:path";
import { readFileSync } from "node:fs";
import { gzipSync } from "node:zlib";
import { writeFileAtomic } from "./atomicWrite.js";
import { edexoApiUrl } from "./edexoApiAddress.js";
import { resolveUserSettingsJsonPath } from "./paths.js";

/** status 0: the service could not be reached. */
export interface EdexoApiPostResult {
  status: number;
  body: string;
}

export type EdexoApiPost = (url: string, body: Buffer | string, headers: Record<string, string>) => Promise<EdexoApiPostResult>;

async function defaultPost(url: string, body: Buffer | string, headers: Record<string, string>): Promise<EdexoApiPostResult> {
  try {
    const payload = typeof body === "string" ? body : new Uint8Array(body);
    const res = await fetch(url, { method: "POST", headers, body: payload, signal: AbortSignal.timeout(20_000) });
    return { status: res.status, body: await res.text().catch(() => "") };
  } catch {
    return { status: 0, body: "" };
  }
}

export interface EdexoApiInstallDeps {
  /** Injected in tests. */
  post?: EdexoApiPost;
  /** Where the token is kept. Default: `edexo-api-token.json` beside the settings. */
  tokenFile?: string;
}

export class EdexoApiInstall {
  private token: string | null | undefined = undefined;
  private asking: Promise<string | null> | null = null;

  constructor(private readonly deps: EdexoApiInstallDeps = {}) {}

  private file(): string {
    return this.deps.tokenFile ?? path.join(path.dirname(resolveUserSettingsJsonPath()), "edexo-api-token.json");
  }

  private read(): string | null {
    if (this.token !== undefined) return this.token;
    try {
      const t = (JSON.parse(readFileSync(this.file(), "utf8")) as { token?: unknown }).token;
      this.token = typeof t === "string" && t ? t : null;
    } catch {
      this.token = null;
    }
    return this.token;
  }

  private save(t: string | null): void {
    this.token = t;
    try {
      writeFileAtomic(this.file(), `${JSON.stringify({ token: t })}\n`, "utf8");
    } catch {
      /* kept in memory for this session */
    }
  }

  private async ask(): Promise<string | null> {
    const post = this.deps.post ?? defaultPost;
    const r = await post(`${edexoApiUrl()}/v1/install`, "{}", { "content-type": "application/json" });
    let token: string | null = null;
    try {
      token = r.status === 200 ? ((JSON.parse(r.body) as { token?: string }).token ?? null) : null;
    } catch {
      /* no token */
    }
    if (token) this.save(token);
    return token;
  }

  /**
   * Sends `body` as gzipped JSON to a path of the service, asking for a token first when there is none. No token to be
   * had counts as not reached (0). After a 401 (the service forgot the install: a rebuilt state file) the next one asks
   * for a new token.
   */
  async send(route: string, body: unknown): Promise<EdexoApiPostResult> {
    const token = this.read() ?? (await (this.asking ??= this.ask().finally(() => (this.asking = null))));
    if (!token) return { status: 0, body: "" };
    const r = await (this.deps.post ?? defaultPost)(`${edexoApiUrl()}${route}`, gzipSync(JSON.stringify(body)), {
      "content-type": "application/json",
      "content-encoding": "gzip",
      authorization: `Bearer ${token}`,
    });
    if (r.status === 401 && this.token === token) this.save(null);
    return r;
  }
}

const BACKOFF_MIN_MS = 60_000;
const BACKOFF_MAX_MS = 30 * 60_000;

/** How long to wait after a send that did not get through, `last` being the wait before it (0: none): 1 to 30 minutes. */
export function nextBackoff(last: number): number {
  return last ? Math.min(BACKOFF_MAX_MS, last * 2) : BACKOFF_MIN_MS;
}
