/**
 * The numbers on the game's HUD, read through EDEXO's DLL (the launcher's experimental option; the thread that does it
 * is hudReadWorker.ts): started while the option is on, asked for what is needed now, and its readings given to what
 * uses them. The pitch and roll stand for the nose (liveFix.ts), the coordinates, height and heading place the radar
 * between two writes of Status.json (hudPlace.ts), the target's distance moves the ship on the Scan route
 * (shipInSystem.ts), and the screen marker's page gets each pitch as it comes.
 */
import type { HudNumbersDTO, HudPitchFrameDTO, HudReadDTO } from "../shared/dto/hudRead.js";
import type { HudReading } from "../shared/hudPictureReader.js";
import { HUD_READ_PIPE } from "../shared/hudReadWire.js";
import { steadyDistance, steadyPitch } from "../shared/steadyReadings.js";
import type { GameStateStore } from "./gameState.js";
import { setHudPlace } from "./hudPlace.js";
import { screenHudPitch, setHudPitch } from "./liveFix.js";
import type { HudReadAsk, HudReadSays } from "./hudReadWorker.js";
import { hudReadDistance, screenHudDistance, setHudDistance } from "./shipInSystem.js";
import { startWorker, workerFile } from "./workerFile.js";

/** What is needed is looked at this often. */
const LOOK_MS = 500;
/** How often a picture is asked for: with a screen marker following the nose, and else. */
const MARKER_MS = 100;
const USUAL_MS = 250;
/** The launcher looked at the numbers this recently: then everything is read, needed or not. */
const WATCHED_MS = 3000;
/** A number not read again for this long is not shown as it is now. */
const SHOWN_MS = 1500;
/** A picture older than this says nothing of now: one that was left over in the DLL from before. */
const OLD_MS = 1000;

const NONE: HudNumbersDTO = {
  pitchDeg: null,
  rollDeg: null,
  headingDeg: null,
  latitude: null,
  longitude: null,
  altitudeM: null,
  gravityG: null,
  distanceLs: null,
};

export interface HudReadDeps {
  store: GameStateStore;
  /** Another commander is in the game: what its HUD shows is not ours. */
  gameIsAnotherCommander: () => boolean;
  /** Screen markers' pages that listen for the pitch, and how one reaches them. */
  markers: () => number;
  toMarkers: (f: HudPitchFrameDTO | null) => void;
  /** The radar's place or heading moved. */
  radarMoved: () => void;
  /** Tests: the thread. */
  start?: (say: (m: HudReadSays) => void, gone: () => void) => HudReadThread | null;
}
export interface HudReadThread {
  ask(a: HudReadAsk): void;
  stop(): void;
}
export interface HudRead {
  /** Looks at what is needed now; also called by itself every half second. */
  look(nowMs?: number): void;
  /** For the launcher; while it asks, everything is read. */
  now(nowMs?: number): HudReadDTO;
  stop(): void;
}

function startThread(say: (m: HudReadSays) => void, gone: () => void): HudReadThread | null {
  const file = workerFile("hud-read-worker.cjs", "hudReadWorker.ts");
  if (!file) return null;
  try {
    const w = startWorker(file, { pipe: process.env.EDEXO_HUD_READ_PIPE || HUD_READ_PIPE });
    w.unref();
    w.on("message", say);
    w.on("error", (e) => console.warn("[hud-read] the reading thread broke:", e));
    w.on("exit", gone);
    return { ask: (a) => w.postMessage(a), stop: () => void w.terminate() };
  } catch {
    return null;
  }
}

export function createHudRead(d: HudReadDeps): HudRead {
  const { store } = d;
  let thread: HudReadThread | null = null;
  /** It broke, or there is none here: not tried again until the option is switched off and on. */
  let failed = false;
  let state: "waiting" | "busy" | "on" = "waiting";
  let asked = "";
  let watchedMs = 0;
  let pitch = steadyPitch<HudPitchFrameDTO>();
  let distance: { distLs: number; atMs: number } | null = null;
  /** What was read last of each number, and when. */
  let seen: Partial<Record<keyof HudNumbersDTO, { value: number; atMs: number }>> = {};
  let reads: { atMs: number; ms: number }[] = [];

  const note = (v: Partial<HudNumbersDTO>, nowMs: number) => {
    for (const [k, value] of Object.entries(v) as [keyof HudNumbersDTO, number | null][]) if (value != null) seen[k] = { value, atMs: nowMs };
  };
  const forget = () => {
    pitch = steadyPitch();
    distance = null;
    seen = {};
    reads = [];
    asked = "";
    state = "waiting";
  };

  const hudRead = (r: HudReading, screenH: number, ageMs: number) => {
    const nowMs = Date.now();
    const atMs = nowMs - ageMs;
    note(
      {
        pitchDeg: r.pitch?.pitchDeg ?? null,
        rollDeg: r.pitch?.rollDeg ?? null,
        headingDeg: r.heading?.headingDeg ?? null,
        latitude: r.latitude,
        longitude: r.longitude,
        altitudeM: r.altitudeM,
        gravityG: r.gravityG,
      },
      nowMs,
    );
    const frame: HudPitchFrameDTO | null = r.pitch && {
      pitchDeg: r.pitch.pitchDeg,
      rollDeg: r.pitch.rollDeg,
      headingDeg: r.heading?.headingDeg ?? null,
      pxPerDeg: r.pitch.pxPerDeg,
      screenH,
      centre: r.pitch.centre,
    };
    const counts = pitch.take(frame, nowMs);
    if (counts) setHudPitch(store, counts, nowMs, "dll");
    d.toMarkers(frame);
    if (setHudPlace(store, { latDeg: r.latitude, lonDeg: r.longitude, altitudeM: r.altitudeM, headingDeg: r.heading?.headingDeg ?? null }, atMs)) d.radarMoved();
  };

  const heard = (m: HudReadSays) => {
    if (!thread) return;
    if (m.kind === "state") {
      state = m.state;
      if (m.state !== "on") asked = "";
      look();
      return;
    }
    const nowMs = Date.now();
    reads.push({ atMs: nowMs, ms: m.ms });
    if (reads.length > 60) reads = reads.slice(-30);
    if (m.ageMs > OLD_MS || d.gameIsAnotherCommander()) return;
    if (m.kind === "hud") return hudRead(m.reading, m.screenH, m.ageMs);
    if (m.distLs == null) return;
    note({ distanceLs: m.distLs }, nowMs);
    const counts = steadyDistance(distance, { distLs: m.distLs }, nowMs);
    distance = { distLs: m.distLs, atMs: nowMs };
    if (counts) setHudDistance(store, m.distLs, nowMs, "dll");
  };

  function look(nowMs = Date.now()): void {
    if (store.hudPrefs?.dllReader !== true) {
      failed = false;
      if (!thread) return;
      const was = thread;
      thread = null;
      forget();
      was.stop();
      return;
    }
    if (!thread) {
      if (failed) return;
      const mine = (d.start ?? startThread)(heard, () => {
        // Ended by itself: it broke.
        if (thread !== mine) return;
        thread = null;
        failed = true;
        forget();
      });
      if (!mine) {
        failed = true;
        return;
      }
      forget();
      thread = mine;
    }
    const watched = nowMs - watchedMs <= WATCHED_MS;
    const ours = !d.gameIsAnotherCommander();
    // In the ship or the SRV near a planet: on foot Status.json has no height, and the suit's HUD none of this.
    const near = ours && store.exoOrganicLastFix?.altitudeM != null;
    const a: HudReadAsk = {
      hudMs: near && d.markers() > 0 ? MARKER_MS : near || watched ? USUAL_MS : 0,
      // Nothing targeted, no distance on the HUD: its search goes through most of the picture.
      targetMs: ours && ((watched && store.statusDestination) || hudReadDistance(store, nowMs)) ? USUAL_MS : 0,
    };
    const key = `${a.hudMs} ${a.targetMs}`;
    if (key === asked) return;
    asked = key;
    thread.ask(a);
  }

  const timer = setInterval(() => look(), LOOK_MS);
  timer.unref();

  return {
    look,
    now(nowMs = Date.now()) {
      watchedMs = nowMs;
      look(nowMs);
      const dll = { ...NONE };
      for (const [k, s] of Object.entries(seen) as [keyof HudNumbersDTO, { value: number; atMs: number }][])
        if (nowMs - s.atMs <= SHOWN_MS) dll[k] = s.value;
      const fix = store.exoOrganicLastFix;
      const capture = screenHudPitch(store, nowMs);
      const late = reads.filter((r) => nowMs - r.atMs <= 1000);
      const ms = late.map((r) => r.ms).sort((a, b) => a - b);
      return {
        state: store.hudPrefs?.dllReader !== true ? "off" : failed ? "failed" : state,
        dll,
        screen: {
          ...NONE,
          pitchDeg: capture?.pitchDeg ?? null,
          rollDeg: capture?.rollDeg ?? null,
          headingDeg: capture?.headingDeg ?? null,
          distanceLs: screenHudDistance(store, nowMs),
        },
        game: {
          ...NONE,
          headingDeg: fix?.headingDeg ?? null,
          latitude: fix?.latDeg ?? null,
          longitude: fix?.lonDeg ?? null,
          altitudeM: fix?.altitudeM ?? null,
          gravityG: fix?.gravityG ?? null,
        },
        perSecond: late.length,
        readMs: ms.length ? ms[ms.length >> 1]! : null,
      };
    },
    stop() {
      clearInterval(timer);
      const was = thread;
      thread = null;
      was?.stop();
    },
  };
}
