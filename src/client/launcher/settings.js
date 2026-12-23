// @ts-check
/*
  The Settings dialog (owner, 2026-12-23: "the launcher options are a bit overwhelming, there is simply too many
  things"): everything set once and rarely touched again, behind one button. The tiles inside open their own dialogs,
  from their own modules; this one only opens and closes, and lets the main screen say when something in there needs a look.
*/

const button = document.getElementById("btnSettings");
const sub = document.getElementById("settingsSub");
const dialog = document.getElementById("settingsModal");
const SUB = sub ? sub.textContent : "";

/** By what it is about: its line and colour. The first one set is the first one said. @type {Map<string, { text: string, tone: string }>} */
const notes = new Map();

/**
 * A line on the main screen's Settings button instead of what is in there: a tile's own warning, seen without opening it.
 * @param {string} about
 * @param {string} text  "" takes it back
 * @param {"" | "yellow" | "red"} [tone]
 */
export function noteOnSettings(about, text, tone = "yellow") {
  if (text) notes.set(about, { text, tone });
  else notes.delete(about);
  if (!sub) return;
  const all = [...notes.values()];
  const say = all.find((n) => n.tone === "red") || all[0];
  sub.textContent = say ? say.text : SUB;
  sub.className = "subline" + (say && say.tone ? " backup-sub--" + say.tone : "");
}

/** What ran when the page loaded (main.js calls each module's in order). */
export function start() {
  if (!button || !dialog) return;
  const show = (/** @type {boolean} */ on) => void dialog.classList.toggle("on", on);
  button.addEventListener("click", () => show(true));
  document.getElementById("settingsClose")?.addEventListener("click", () => show(false));
  dialog.addEventListener("click", (e) => {
    if (e.target === dialog) show(false);
  });
}
