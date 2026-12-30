/*
  One `Status.json` tick for the running app (split out of edexoBootstrap.ts, plan 2026-11-10 Phase 7.1): the live
  route, the radar's fix, the targeted body, the fuel, and a push only when one of them moved. The timer and the
  watch that call it are statusPoller.ts.
*/
import path from "node:path";
import { readFileSync } from "node:fs";
import type { ExoLiveDTO } from "../shared/types.js";
import { inRhino } from "../shared/shipDamage.js";
import { screenOf } from "../shared/hudVessels.js";
import type { GameStateStore } from "./gameState.js";
import type { createJournalSideFiles } from "./journalSideFiles.js";
import { parseStatusJson, statusDestination, statusFootFix, statusFuel } from "./footTravelStatus.js";
import { applyLiveFix } from "./liveFix.js";

type SideFiles = ReturnType<typeof createJournalSideFiles>;

export type StatusTickDeps = {
  store: GameStateStore;
  getJournalDir: () => string;
  /** Status.json and NavRoute.json are the game's commander's: while that is another commander, not ours (1.3.1). */
  gameIsAnotherCommander: () => boolean;
  applyNavRoute: SideFiles["applyNavRoute"];
  readLiveNavRouteWaypoints: SideFiles["readLiveNavRouteWaypoints"];
  broadcastExoLive: (live: ExoLiveDTO) => void;
  buildExoLive: () => ExoLiveDTO;
  push: () => void;
  /** What the game has in front (Status.json `GuiFocus`), on every change: 0 the view ahead, else a panel, a map, a menu. */
  onGuiFocus?: (focus: number) => void;
  /** The commander got into a Rhino (true) or out of it: the cockpit HUD is larger in there. */
  onRhino?: (inside: boolean) => void;
  readStatus?: (file: string) => string;
};

export function createStatusTick(d: StatusTickDeps): () => void {
  const { store, push } = d;
  const readStatus = d.readStatus ?? ((file: string) => readFileSync(file, "utf8"));
  let lastJumpKey: string | null = null;
  /*
    While a sample run is on, what the snapshot shows of it: the radar's frame. Every tick used to push, and the 250 ms
    window made that four full snapshot builds a second for the whole time on a body, while Status.json changes about
    once in two seconds: nine in ten of those frames went out identical and were dropped. Now only a change pushes. A
    time-driven change (the celebration's countdown, its end) shows in the radar's frame, which is built on every tick.
  */
  let lastTrackKey: string | null = null;
  const trackChangedNow = (live: ExoLiveDTO): boolean => {
    const key = store.exoOrganicTracker ? JSON.stringify(live) : null;
    if (key === lastTrackKey) return false;
    lastTrackKey = key;
    return key !== null;
  };
  /*
    The HUD's jump view (StartJump → FSDJump) ends without an event when the charge is cancelled (mass lock, a turn
    away, an interdiction) or the game stops mid-jump (review 2026-12-10). Status.json says it: neither FsdCharging
    (bit 17) nor FsdJump (bit 30) for a few seconds after StartJump = no jump under way. Past 3 minutes it is stale
    whatever the file says (a crashed game leaves the last flags behind).
  */
  let jumpIdleSince: number | null = null;
  const JUMP_IDLE_MS = 3_000;
  const JUMP_STALE_MS = 3 * 60_000;
  const jumpEndedNow = (flags: number | null, nowMs: number): boolean => {
    const j = store.hyperspaceJump;
    if (!j) {
      jumpIdleSince = null;
      return false;
    }
    const at = Date.parse(j.at);
    const stale = Number.isFinite(at) && nowMs - at > JUMP_STALE_MS;
    const busy = flags != null && (flags & ((1 << 17) | (1 << 30))) !== 0;
    if (flags == null || busy) jumpIdleSince = null;
    else jumpIdleSince ??= nowMs;
    const idle = jumpIdleSince != null && nowMs - jumpIdleSince >= JUMP_IDLE_MS && (!Number.isFinite(at) || nowMs - at >= JUMP_IDLE_MS);
    if (!stale && !idle) return false;
    store.hyperspaceJump = null;
    jumpIdleSince = null;
    return true;
  };
  const jumpChangedNow = (): boolean => {
    const jt = store.nextJumpTarget();
    const key = jt ? `${jt.source}|${jt.systemAddress}|${jt.starSystem}|${jt.arrived ? 1 : 0}` : "";
    if (key === lastJumpKey) return false;
    lastJumpKey = key;
    return true;
  };
  // Not in the file (on foot, in the main menu) counts as the view ahead.
  const guiFocusIs = (v: unknown): void => {
    const now = typeof v === "number" && Number.isFinite(v) ? v : 0;
    if (now === store.guiFocus) return;
    const screen = screenOf(store.guiFocus) ?? screenOf(now);
    store.guiFocus = now;
    d.onGuiFocus?.(now);
    if (screen) push(); // into a scanner or out of it: its HUD profile follows (hudVessels.ts)
  };
  let rhino = false;
  const rhinoIs = (now: boolean): void => {
    if (now === rhino) return;
    rhino = now;
    d.onRhino?.(now);
  };
  return () => {
    if (d.gameIsAnotherCommander()) {
      rhinoIs(false);
      return guiFocusIs(0);
    }
    // The journal's word, kept by the store; looked at here because this tick runs anyway.
    rhinoIs(inRhino(store.shipDamage));
    const navChanged = d.applyNavRoute(d.readLiveNavRouteWaypoints());
    const jumpChanged = jumpChangedNow();
    const statusPath = path.join(d.getJournalDir(), "Status.json");
    let raw: string;
    try {
      raw = readStatus(statusPath);
    } catch (e) {
      /*
        A locked or momentarily missing file is not news either — same reasoning as a torn read
        below. Elite holds the file briefly while rewriting it, and at a 100 ms poll plus a
        watch on every write we land in that window often. Reporting "no position" each time
        blanked the radar and re-armed the sample cue.
      */
      if ((e as NodeJS.ErrnoException)?.code !== "ENOENT") return;
      guiFocusIs(0);
      const jumpGone = store.hyperspaceJump != null;
      store.hyperspaceJump = null;
      const hadFix = store.exoOrganicLastFix != null;
      store.exoOrganicLastFix = null;
      const hadDest = store.statusDestination != null;
      store.statusDestination = null;
      const fuelGone = store.applyLiveShipFuel(null, null);
      // The file gone (the game closed): the radar loses its fix once, which is news; every tick after it is not.
      if (hadFix) d.broadcastExoLive(d.buildExoLive());
      if ((hadFix && store.exoOrganicTracker) || fuelGone || navChanged || hadDest || jumpChanged || jumpGone) push();
      return;
    }
    /*
      A read that could not be parsed is skipped outright, not reported as "off the surface".

      Those are two different facts and they used to share one `null`. Elite rewrites this file
      in place, so reading it mid-write yields a truncated line — constantly, now that the read
      happens on every write as well as every 100 ms. Each one cleared `exoOrganicLastFix`,
      which blanked the radar for a frame and, worse, sent `nearestSampleMeetsMin` through
      `true -> null -> true`: an edge, so the HUD played the "far enough now" cue again. The
      owner heard it on every radar update instead of once per boundary crossing.
    */
    const status = parseStatusJson(raw);
    if (!status) return;
    guiFocusIs((status as Record<string, unknown>).GuiFocus);
    const flagsRaw = (status as Record<string, unknown>).Flags;
    const jumpEnded = jumpEndedNow(typeof flagsRaw === "number" && Number.isFinite(flagsRaw) ? flagsRaw : null, Date.now());
    const read = statusFootFix(status);
    const fix = read.kind === "fix" ? read.fix : null;
    // The nose's pitch from the flight path, and the radar's fix (null: off the surface).
    applyLiveFix(store, fix);
    // The targeted body: the HUD's candidate list, and a one-shot jump to its Body tab. Pushed
    // only when it actually changes — see `applyStatusDestination`.
    const destChanged = store.applyStatusDestination(statusDestination(status));
    const fuel = statusFuel(status);
    const fuelChanged = store.applyLiveShipFuel(
      fuel != null ? fuel.fuelMain : null,
      fuel != null ? fuel.fuelReserve : null,
      fuel?.cargo ?? null,
    );
    /*
      The radar goes out on every tick, at the commander's chosen poll rate, whether or not
      anything else changed. It is the one thing on the HUD that has to move smoothly, and the
      coalesced `push()` below cannot carry it: that window exists because a full snapshot is
      expensive to build, and the radar's two fields are not.

      Identical frames are dropped inside the broadcaster, so standing still costs nothing.
    */
    /*
      Also with no body underfoot (2026-12-10): the radar of the planet flown over ("near") came only with the HUD's
      state frames, which no longer carry the radar (wsChannels.ts). Both builders return nothing without a surface
      position, so in space this is a null frame, sent once.
    */
    const live = d.buildExoLive();
    d.broadcastExoLive(live);

    const trackChanged = trackChangedNow(live);
    if (trackChanged || fuelChanged || navChanged || destChanged || jumpChanged || jumpEnded) push();
  };
}
