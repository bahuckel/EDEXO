/**
 * The commander's own key for Inara's API (inaraUpload.ts), in a file of its own in their folder: never in the
 * settings file, which gets pasted into bug reports, never logged, and sent to inara.cz only. The page gets its last
 * four characters, enough to recognise it.
 *
 * It is stored with the account it was entered for (the journal's Frontier ID), and sends for that one alone: a second
 * commander on this PC never lands in the first one's profile. The Send switch stands beside it for the same reason:
 * the settings file is one for all commanders.
 */
import { chmodSync, existsSync, readFileSync, unlinkSync } from "node:fs";
import { writeFileAtomic } from "./atomicWrite.js";
import { resolveInaraCredentialsPath } from "./paths.js";

export interface InaraCredentials {
  apiKey: string;
  fid: string;
  commanderName: string;
  /** Whether Send is ticked. */
  send: boolean;
}

const KEY_PATTERN = /^[A-Za-z0-9]{16,128}$/;

let cached: InaraCredentials | null | undefined;

export function readInaraCredentials(): InaraCredentials | null {
  if (cached !== undefined) return cached;
  cached = null;
  try {
    const file = resolveInaraCredentialsPath();
    if (!existsSync(file)) return cached;
    const j = JSON.parse(readFileSync(file, "utf8")) as Partial<InaraCredentials>;
    const [apiKey, fid, commanderName] = [j.apiKey, j.fid, j.commanderName].map((v) => (typeof v === "string" ? v.trim() : ""));
    if (apiKey && fid && commanderName) cached = { apiKey, fid, commanderName, send: j.send === true };
  } catch {
    // A damaged file means no key, not that the app fails to start.
  }
  return cached;
}

export function saveInaraCredentials(apiKey: string, commander: { fid: string | null; name: string | null }): { ok: true } | { ok: false; error: string } {
  const key = apiKey.trim();
  if (!key) return { ok: false, error: "Enter your Inara API key." };
  if (!KEY_PATTERN.test(key)) return { ok: false, error: "That does not look like an Inara API key. Copy it from your Inara settings, API keys." };
  if (!commander.fid || !commander.name) return { ok: false, error: "EDEXO does not know your commander yet. Start the game once, then add the key." };
  const had = readInaraCredentials();
  return write({ apiKey: key, fid: commander.fid, commanderName: commander.name, send: had?.fid === commander.fid && had.send });
}

/** Tick or untick Send for the key's commander. */
export function setInaraSend(send: boolean): { ok: true } | { ok: false; error: string } {
  const had = readInaraCredentials();
  if (!had) return send ? { ok: false, error: "Store your Inara API key first." } : { ok: true };
  const r = write({ ...had, send });
  // Off is off at once, also when the file cannot be written: then until the next start, and the error says so.
  if (!r.ok && !send) cached = { ...had, send };
  return r;
}

function write(next: InaraCredentials): { ok: true } | { ok: false; error: string } {
  const file = resolveInaraCredentialsPath();
  try {
    writeFileAtomic(file, `${JSON.stringify(next, null, 2)}\n`, { encoding: "utf8", mode: 0o600 });
    try {
      chmodSync(file, 0o600);
    } catch {
      /* Windows has no such modes; the profile folder is the boundary there. */
    }
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Could not write the key's file." };
  }
  cached = next;
  return { ok: true };
}

export function forgetInaraCredentials(): void {
  cached = null;
  try {
    const file = resolveInaraCredentialsPath();
    if (existsSync(file)) unlinkSync(file);
  } catch {
    /* nothing to remove */
  }
}

/** For tests: read the file again. */
export function clearInaraCredentialsCacheForTests(): void {
  cached = undefined;
}
