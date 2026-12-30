// @ts-check
"use strict";

/*
  "Is X held while F10 goes down?", for the plant shots (screenshots.cjs): a global key bind cannot be two ordinary
  keys, and F10 must reach the game. `edexo-sendkey.exe watch` (native/src/sendkey.rs) asks Windows for these two keys
  and no other, only while the game is in front, and writes a line for each such press. Started when the game first
  comes to the front; it ends with this process by itself.
*/
const { spawn } = require("child_process");

const RESTARTS = 5;
const RESTART_MS = 2000;

/** A key as the helper takes it: `s2D`, a scan code (its place on the keyboard), or `v67`, a virtual key. */
const HOLD_KEY = /^[sv][0-9A-F]{2}$/;

/**
 * @param {{
 *   exe: () => string | null,
 *   onHeld: () => void,
 *   run?: (exe: string, args: string[]) => import("child_process").ChildProcess,
 *   platform?: NodeJS.Platform,
 * }} deps
 */
function createKeyHold(deps) {
  const run = deps.run ?? ((exe, args) => spawn(exe, args, { windowsHide: true, stdio: ["ignore", "pipe", "ignore"] }));
  let key = "";
  let gameSeen = false;
  let restarts = 0;
  /** @type {import("child_process").ChildProcess | null} */
  let child = null;
  /** @type {ReturnType<typeof setTimeout> | null} */
  let again = null;

  function stop() {
    if (again) clearTimeout(again);
    again = null;
    const c = child;
    child = null;
    try {
      c?.kill();
    } catch {
      /* already gone */
    }
  }

  function start() {
    if (child || again || !key || !gameSeen) return;
    const exe = deps.exe();
    if (!exe) return;
    /** @type {import("child_process").ChildProcess} */
    let c;
    try {
      c = run(exe, ["watch", String(process.pid), key]);
    } catch {
      return;
    }
    child = c;
    c.stdout?.on("data", (/** @type {Buffer} */ d) => {
      if (child !== c) return;
      restarts = 0;
      for (const line of String(d).split("\n")) if (line.trim() === "held") deps.onHeld();
    });
    const gone = () => {
      if (child !== c) return;
      child = null;
      if (restarts >= RESTARTS) return;
      restarts += 1;
      again = setTimeout(() => {
        again = null;
        start();
      }, RESTART_MS * restarts);
      again.unref?.();
    };
    c.on("error", gone);
    c.on("exit", gone);
  }

  return {
    /** Whether plant shots can work here at all. */
    possible: () => (deps.platform ?? process.platform) === "win32" && deps.exe() != null,
    /** @param {string} next  the key to hold, "" for none */
    set(next) {
      if (next === key) return;
      stop();
      key = next;
      restarts = 0;
      start();
    },
    gameInFront() {
      gameSeen = true;
      start();
    },
    stop,
  };
}

module.exports = { createKeyHold, HOLD_KEY };
