/**
 * The commander's own EDSM account, and why the feature asks for one.
 *
 * Where the key goes: only to EDSM's own authenticated endpoints, `api-journal-v1` (sending the journal, when
 * switched on: edsmUpload.ts) and `api-commander-v1/get-materials` (colonize/edsmCommanderCargo.ts). The look-ups —
 * `api-system-v1/bodies`, `api-v1/systems`, `api-status-v1/elite-server` — are public and need none.
 *
 * Auto-fetch asks for one all the same, for reasons that have nothing to do with authentication:
 *
 * - **Consent with friction.** A toggle that starts sending a third party your position on every
 *   jump should cost more than one click. Going to
 *   https://www.edsm.net/en/settings/api and fetching your own key is a deliberate act.
 * - **Traffic belongs to a person.** Manual hydration is one request when a commander asks for it.
 *   Auto-fetch is a request every 20-40 seconds for hours. EDSM is a volunteer service; automated
 *   traffic at that rate should be attributable to the account benefiting from it, not to an
 *   anonymous client.
 * - **It is EDSM's own community.** The data this pulls was uploaded by registered commanders.
 *   Requiring membership to consume it automatically is the same bargain the site itself makes.
 *
 * ## Handling
 *
 * The key lives in its own file in the user data directory, **never** in
 * `edexo-compare-user-settings.json` — §21 noted that file gets pasted into bug reports — and never
 * in the repository or anywhere inside the source tree. It is never logged, never broadcast to the
 * UI, and never sent anywhere but `https://www.edsm.net` over TLS. What the UI gets back is
 * {@link EdsmCredentialsStatus}: the commander name, whether a key is present, and its last four
 * characters, which is enough to recognise "yes, that is the key I pasted" and not enough to use.
 *
 * EDSM's three switches stand beside the key: the settings file is one for all commanders on this PC, the key is not,
 * and what one commander switches must not switch the other's.
 */
import { chmodSync, existsSync, readdirSync, readFileSync, unlinkSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { resolveEdsmCredentialsPath, resolveUserSettingsJsonPath } from "./paths.js";
import { writeFileAtomic } from "./atomicWrite.js";

export interface EdsmCredentials {
  commanderName: string;
  apiKey: string;
}

/** All off by default, and off without a key. */
export interface EdsmSwitches {
  /** Look the next system up at every jump: EDSM learns the name of each system entered. */
  autoFetch: boolean;
  /** Send the journal, minus the events EDSM does not want. Apart from looking up: a commander may want only one. */
  upload: boolean;
  /** Keep sending while playing. Only with `upload` on. */
  live: boolean;
}

const ALL_OFF: Readonly<EdsmSwitches> = { autoFetch: false, upload: false, live: false };

/** What the client is allowed to know. Deliberately not the key. */
export interface EdsmCredentialsStatus {
  commanderName: string | null;
  hasKey: boolean;
  /** Last four characters, for recognition only. */
  keyHint: string | null;
}

/**
 * EDSM keys are 40-character lowercase hex, but the site has issued other shapes over the years, so
 * this checks for "a long opaque token" rather than pinning a format the service may change.
 */
const KEY_PATTERN = /^[A-Za-z0-9]{20,80}$/;

export function isPlausibleEdsmApiKey(key: string): boolean {
  return KEY_PATTERN.test(key.trim());
}

interface Stored {
  credentials: EdsmCredentials;
  switches: EdsmSwitches;
  /** False for a file from before the switches stood in it. */
  hasSwitches: boolean;
}

let cached: Stored | null | undefined;

/** Null for no file, and for a damaged one: that means the feature is off, not that the app fails to start. */
function readStored(file: string): Stored | null {
  try {
    if (!existsSync(file)) return null;
    const j = JSON.parse(readFileSync(file, "utf8")) as Partial<EdsmCredentials & EdsmSwitches>;
    const commanderName = typeof j.commanderName === "string" ? j.commanderName.trim() : "";
    const apiKey = typeof j.apiKey === "string" ? j.apiKey.trim() : "";
    if (!commanderName || !apiKey) return null;
    return {
      credentials: { commanderName, apiKey },
      switches: { autoFetch: j.autoFetch === true, upload: j.upload === true, live: j.upload === true && j.live === true },
      hasSwitches: [j.autoFetch, j.upload, j.live].some((v) => typeof v === "boolean"),
    };
  } catch {
    return null;
  }
}

function stored(): Stored | null {
  if (cached === undefined) cached = readStored(resolveEdsmCredentialsPath());
  return cached;
}

export function readEdsmCredentials(): EdsmCredentials | null {
  return stored()?.credentials ?? null;
}

export function edsmSwitches(): Readonly<EdsmSwitches> {
  return stored()?.switches ?? ALL_OFF;
}

export function edsmCredentialsStatus(): EdsmCredentialsStatus {
  const c = readEdsmCredentials();
  if (!c) return { commanderName: null, hasKey: false, keyHint: null };
  return { commanderName: c.commanderName, hasKey: true, keyHint: c.apiKey.slice(-4) };
}

export type SaveEdsmCredentialsResult = { ok: true } | { ok: false; error: string };

/**
 * Store the commander's key.
 *
 * Written `0600` where the platform honours it. Windows ignores the mode, but the file is inside the
 * user's own profile, which is the same protection the LAN key has had since it was introduced.
 */
export function saveEdsmCredentials(commanderName: string, apiKey: string): SaveEdsmCredentialsResult {
  const name = commanderName.trim();
  const key = apiKey.trim();
  if (!name) return { ok: false, error: "Enter the commander name your EDSM account uses." };
  if (!key) return { ok: false, error: "Enter your EDSM API key." };
  if (!isPlausibleEdsmApiKey(key)) {
    return {
      ok: false,
      error: "That does not look like an EDSM API key — copy it from edsm.net/en/settings/api.",
    };
  }

  // A changed key keeps the switches: they are this commander's, not the key's.
  return write({ commanderName: name, apiKey: key }, edsmSwitches());
}

/** Switch one or more of the three; the rest stays. */
export function setEdsmSwitches(change: Partial<EdsmSwitches>): SaveEdsmCredentialsResult {
  const had = stored();
  if (!had) {
    return Object.values(change).includes(true)
      ? { ok: false, error: "Store your EDSM commander name and API key first." }
      : { ok: true };
  }
  const next = { ...had.switches, ...change };
  // Sending off takes "while you play" with it, or it would be on by itself the next time sending is switched on.
  next.live &&= next.upload;
  const r = write(had.credentials, next);
  // Off is off at once, also when the file cannot be written: then until the next start, and the error says so.
  if (!r.ok && !Object.values(change).includes(true)) cached = { ...had, switches: next };
  return r;
}

/**
 * The switches as the settings file had them, for all commanders in one: given to every commander on this PC who has a
 * key and no switches beside it yet, so each starts with what they had. All of them at once, since the settings file is
 * written without them from here on.
 */
export function adoptEdsmSwitches(old: EdsmSwitches): void {
  const base = dirname(resolveUserSettingsJsonPath());
  const name = basename(resolveEdsmCredentialsPath());
  let folders: string[] = [];
  try {
    folders = readdirSync(join(base, "commanders"));
  } catch {
    /* no commander has a folder yet */
  }
  for (const file of [join(base, name), ...folders.map((f) => join(base, "commanders", f, name))]) {
    const had = readStored(file);
    if (!had || had.hasSwitches) continue;
    const r = writeStored(file, had.credentials, old);
    if (!r.ok) console.warn("[edsm] could not keep the switches beside the key:", r.error);
  }
  // Somebody may have asked before the settings file was read.
  cached = undefined;
}

function write(credentials: EdsmCredentials, switches: EdsmSwitches): SaveEdsmCredentialsResult {
  const r = writeStored(resolveEdsmCredentialsPath(), credentials, switches);
  if (r.ok) cached = { credentials, switches, hasSwitches: true };
  return r;
}

function writeStored(file: string, credentials: EdsmCredentials, switches: EdsmSwitches): SaveEdsmCredentialsResult {
  try {
    writeFileAtomic(file, `${JSON.stringify({ ...credentials, ...switches }, null, 2)}\n`, {
      encoding: "utf8",
      mode: 0o600,
    });
    try {
      chmodSync(file, 0o600);
    } catch {
      /* Windows does not implement POSIX modes; the profile directory is the boundary there. */
    }
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Could not write the credentials file." };
  }
  return { ok: true };
}

/** Delete the stored key, and the switches with it: a key stored later must not start sending by itself. */
export function forgetEdsmCredentials(): void {
  cached = null;
  try {
    const file = resolveEdsmCredentialsPath();
    if (existsSync(file)) unlinkSync(file);
  } catch {
    /* nothing to remove */
  }
}

/** Test seam — the module caches the file, and a test that writes one needs it re-read. */
export function clearEdsmCredentialsCacheForTests(): void {
  cached = undefined;
}
