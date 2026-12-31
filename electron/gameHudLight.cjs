// @ts-check
"use strict";

/*
  How bright the commander has the game's own HUD (the interface brightness in the ship's right-hand panel), as the game
  saved it last, in Options/Player/<preset>.4.5.misc: not at once when it is changed. So it only stands in where the DLL
  cannot take the brightness from the game itself (hudCockpit.cjs `gameLight`). This one value is read, nothing written.
*/

const fs = require("node:fs");
const path = require("node:path");

/** The game's Options/Player folder; EDEXO_ELITE_OPTIONS_DIR as for the server (eliteDisplayMode.ts). */
function playerFolder() {
  const own = process.env.EDEXO_ELITE_OPTIONS_DIR;
  const local = process.env.LOCALAPPDATA;
  const options = own || (local ? path.join(local, "Frontier Developments", "Elite Dangerous", "Options") : "");
  return options ? path.join(options, "Player") : null;
}

/** The preset in use, from its newest file. @param {string} dir @returns {string | null} */
function newestMisc(dir) {
  const name = fs.readFileSync(path.join(dir, "StartPreset.start"), "utf8").split(/\r?\n/)[0]?.trim();
  if (!name) return null;
  let best = null;
  let top = [-1, -1];
  for (const f of fs.readdirSync(dir)) {
    const m = f.startsWith(`${name}.`) ? /^(\d+)\.(\d+)\.misc$/.exec(f.slice(name.length + 1)) : null;
    if (!m) continue;
    const v = [Number(m[1]), Number(m[2])];
    if (v[0] > top[0] || (v[0] === top[0] && v[1] > top[1])) [best, top] = [f, v];
  }
  return best;
}

/**
 * A reader of the brightness, 0 to 1; null when it cannot be told. The file is read again only when it changed.
 * @param {string | null} [dir]
 * @returns {() => number | null}
 */
function createGameHudLight(dir = playerFolder()) {
  let stamp = "";
  /** @type {number | null} */
  let light = null;
  return () => {
    if (!dir) return null;
    try {
      const file = newestMisc(dir);
      if (!file) return null;
      const st = fs.statSync(path.join(dir, file));
      const now = `${file}:${st.mtimeMs}:${st.size}`;
      if (now === stamp) return light;
      const m = /<DashboardGUIBrightness\s+Value="([\d.]+)"/.exec(fs.readFileSync(path.join(dir, file), "utf8"));
      const v = m ? Number(m[1]) : NaN;
      // Caught half written it has no value: the last one stays, and it is read again.
      if (!Number.isFinite(v)) return light;
      stamp = now;
      light = Math.min(1, Math.max(0, v));
      return light;
    } catch {
      return light;
    }
  };
}

module.exports = { createGameHudLight };
