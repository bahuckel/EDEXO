/**
 * The owner's own EDEXO-API on this PC (owner 2026-12-10: "When I ask, the API should be able to run on this PC so I
 * can test how things are being called before throwing it on the NAS (my PC only, others get the coming soon mark)").
 *
 * His exe only (owner tools, ownerTools.ts): every 30 s the service's health is asked at OWNER_LOCAL_EDEXO_API. While
 * it answers, EDEXO-API is on for this run (look-ups ask it first, sharing can be switched on, Options shows it
 * online); when it stops answering, back to "coming soon". A release build never starts this, so everyone else keeps
 * the "coming soon" mark until the service is live.
 */
import { OWNER_LOCAL_EDEXO_API, ownerLocalEdexoApiUp, setOwnerLocalEdexoApi } from "./edexoApiUploader.js";

export type HealthProbe = (url: string) => Promise<boolean>;

const defaultProbe: HealthProbe = async (url) => {
  try {
    const r = await fetch(url, { signal: AbortSignal.timeout(1_500) });
    return r.ok;
  } catch {
    return false;
  }
};

/**
 * Watch the owner's local EDEXO-API; `onChange` when it comes up or goes away (the caller resets the reader's breaker
 * and pushes a snapshot so Options follows). Returns the stop.
 */
export function watchOwnerLocalEdexoApi(opts: {
  onChange?: (up: boolean) => void;
  probe?: HealthProbe;
  everyMs?: number;
  log?: (line: string) => void;
}): { stop: () => void; check: () => Promise<boolean> } {
  const probe = opts.probe ?? defaultProbe;
  const log = opts.log ?? ((l: string) => console.log(l));
  // One question at a time: a check asked while one runs gets that one's answer.
  let running: Promise<boolean> | null = null;
  const ask = async (): Promise<boolean> => {
    const up = await probe(`${OWNER_LOCAL_EDEXO_API}/v1/health`);
    if (up !== ownerLocalEdexoApiUp()) {
      setOwnerLocalEdexoApi(up);
      log(up ? `EDEXO-API: the local service on this PC answers (${OWNER_LOCAL_EDEXO_API}); using it` : "EDEXO-API: the local service stopped answering; coming soon again");
      opts.onChange?.(up);
    }
    return up;
  };
  const check = (): Promise<boolean> => (running ??= ask().finally(() => (running = null)));
  void check();
  const timer = setInterval(() => void check(), opts.everyMs ?? 30_000);
  timer.unref?.();
  return {
    stop: () => {
      clearInterval(timer);
      setOwnerLocalEdexoApi(false);
    },
    check,
  };
}
