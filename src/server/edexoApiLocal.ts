/**
 * Watching whether EDEXO-API answers, and which fronts it says are whole (edexoApiFronts.ts).
 *
 * The owner's own EDEXO-API on this PC (owner 2026-12-10: "When I ask, the API should be able to run on this PC so I
 * can test how things are being called before throwing it on the NAS (my PC only, others get the coming soon mark)"):
 * his exe only (owner tools, ownerTools.ts), every 30 s the service's health is asked at OWNER_LOCAL_EDEXO_API. While
 * it answers, EDEXO-API is on for this run (look-ups ask it first, sharing can be switched on, Options shows it
 * online); when it stops answering, back to "not answering". A release build never starts this.
 *
 * The public service (review 2026-12-11 §1.5): every build asks its health at start and
 * every 30 minutes; online only while it answers and has a front on, so the NAS can say "not now" without a release.
 */
import {
  EDEXO_API_URL,
  OWNER_LOCAL_EDEXO_API,
  ownerLocalEdexoApiUp,
  setOwnerLocalEdexoApi,
  setPublicEdexoApiUp,
} from "./edexoApiAddress.js";
import { resetFronts, setDefaultFronts, setFrontsFromHealth, type FrontsSource } from "./edexoApiFronts.js";

/** The health answer (its JSON, or true when it answered without one), or false when it did not answer. */
export type HealthProbe = (url: string, timeoutMs: number) => Promise<boolean | Record<string, unknown>>;

const defaultProbe: HealthProbe = async (url, timeoutMs) => {
  try {
    const r = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
    if (!r.ok) return false;
    const j = (await r.json().catch(() => null)) as unknown;
    return j && typeof j === "object" ? (j as Record<string, unknown>) : true;
  } catch {
    return false;
  }
};

/** How soon a service that is not answering is asked again. */
const DOWN_RECHECK_MS = 2 * 60_000;
const ASK_MS = 3_000;
/** The public service asked once more before it counts as down: one slow answer is a busy moment, not an outage. */
const AGAIN_AFTER_MS = 5_000;
const ASK_AGAIN_MS = 15_000;

interface WatchOpts {
  onChange?: (up: boolean) => void;
  probe?: HealthProbe;
  everyMs?: number;
  log?: (line: string) => void;
}

function watchHealth(
  source: FrontsSource,
  base: string,
  isUp: () => boolean,
  setUp: (up: boolean) => void,
  words: { up: string; down: string },
  everyDefaultMs: number,
  patient: boolean,
  opts: WatchOpts,
): { stop: () => void; check: () => Promise<boolean> } {
  const probe = opts.probe ?? defaultProbe;
  const log = opts.log ?? ((l: string) => console.log(l));
  // One question at a time: a check asked while one runs gets that one's answer.
  let running: Promise<boolean> | null = null;
  let stopped = false;
  const ask = async (): Promise<boolean> => {
    let got = await probe(`${base}/v1/health`, ASK_MS);
    if (got === false && patient && !stopped) {
      await new Promise<void>((done) => setTimeout(done, AGAIN_AFTER_MS));
      got = await probe(`${base}/v1/health`, ASK_AGAIN_MS);
    }
    if (stopped) return false;
    // Its fronts as it says them (an older service names none: the defaults); every front off counts as not up.
    let up = got !== false;
    if (got === true) setDefaultFronts(source);
    else if (got) up = setFrontsFromHealth(got, source);
    else resetFronts(source);
    if (up !== isUp()) {
      setUp(up);
      log(up ? words.up : words.down);
      opts.onChange?.(up);
    }
    return up;
  };
  const check = (): Promise<boolean> => (running ??= ask().finally(() => (running = null)));
  // While it is not answering, asked again within 2 minutes (owner 2026-12-12: EDEXO-API first; after an outage it
  // used to stay on Spansh and EDSM for up to 30 minutes).
  const every = opts.everyMs ?? everyDefaultMs;
  let timer: ReturnType<typeof setTimeout> | null = null;
  const next = () => {
    if (stopped) return;
    timer = setTimeout(() => void check().finally(next), isUp() ? every : Math.min(every, DOWN_RECHECK_MS));
    timer.unref?.();
  };
  // The first check now; the next one timed by its answer.
  void check().finally(next);
  return {
    stop: () => {
      stopped = true;
      if (timer) clearTimeout(timer);
      setUp(false);
      resetFronts(source);
    },
    check,
  };
}

/**
 * Watch the owner's local EDEXO-API; `onChange` when it comes up or goes away (the caller resets the reader's breaker
 * and pushes a snapshot so Options follows). Returns the stop.
 */
export function watchOwnerLocalEdexoApi(opts: WatchOpts): { stop: () => void; check: () => Promise<boolean> } {
  return watchHealth(
    "local",
    OWNER_LOCAL_EDEXO_API,
    ownerLocalEdexoApiUp,
    setOwnerLocalEdexoApi,
    {
      up: `EDEXO-API: the local service on this PC answers (${OWNER_LOCAL_EDEXO_API}); using it`,
      down: "EDEXO-API: the local service stopped answering; back to the public service",
    },
    30_000,
    false,
    opts,
  );
}

let publicUpNow = false;
/** Watch the public service (edexoBootSnapshot.ts). */
export function watchPublicEdexoApi(opts: WatchOpts): { stop: () => void; check: () => Promise<boolean> } {
  return watchHealth(
    "public",
    EDEXO_API_URL,
    () => publicUpNow,
    (up) => {
      publicUpNow = up;
      setPublicEdexoApiUp(up);
    },
    { up: "EDEXO-API: online", down: "EDEXO-API: not answering (or nothing ready); Spansh and EDSM answer meanwhile" },
    30 * 60_000,
    true,
    opts,
  );
}
