// @ts-check
/*
  The d3d11 tab's "EDEXO's DLL in the game" box (plan-1.4.8 item 17, owner 2026-12-17: "should be available with the
  new build, but copied/replaced by the user (with instructions on how to do it and how to backup the old one) but only
  if it cant be automated"). One row per game folder (server/hudDllInstall.ts finds them): what it has, and Install /
  Update / Uninstall. Where EDEXO cannot do it (another d3d11 mod than EDHM or ED-UP, a folder it may not write), the
  steps by hand. Once in, a newer DLL replaces it by itself while the game is closed (server/hudDllAutoUpdate.ts); the
  row says so.
*/

/** @typedef {{ state: "waiting" | "updated" | "restored" | "failed" | "kept-newer" | "kept-extra", at: string | null, note: string }} Auto */
/** @typedef {{ dir: string, state: "installed" | "outdated" | "not-loaded" | "not-installed" | "blocked", way: "edhm" | "alone" | "edup" | null, note: string, auto?: Auto | null }} Folder */
/** @typedef {{ ok: true, textureFix: boolean, antialiasing: { on: boolean, strength: string, other: string | null }, bundled: { file: string, bytes: number, sha256: string } | null, folders: Folder[] }} Status */

const STATE_TEXT = {
  installed: "Installed, up to date",
  outdated: "Installed, another build",
  "not-loaded": "There, but the game does not load it",
  "not-installed": "Not installed",
  blocked: "Install it by hand",
};

/** @param {Auto} a @param {Folder["state"]} folder */
function autoText(a, folder) {
  const at = a.at ? new Date(a.at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : "";
  if (a.state === "restored")
    return { text: `Installed, put back${at ? ` at ${at}` : ""}`, tip: "EDHM went in over it, so EDEXO put itself back beside EDHM. What it changed is in EDEXO-backup in the game folder." };
  if (a.state === "waiting" && folder !== "outdated")
    return { text: "Goes back in when the game closes", tip: "EDHM went in over it. EDEXO puts itself back beside EDHM as soon as the game is closed, before its next start." };
  if (a.state === "updated") {
    return { text: `Installed, updated by itself${at ? ` at ${at}` : ""}`, tip: "The one before is in EDEXO-backup in the game folder." };
  }
  if (a.state === "waiting")
    return { text: "The new one goes in when the game closes", tip: "The game holds its DLL while it runs. EDEXO swaps it as soon as the game is closed, before its next start." };
  if (a.state === "failed") return { text: "Could not update by itself", tip: a.note };
  if (a.state === "kept-newer") return { text: "Installed, a newer build than this EDEXO's", tip: "It stays. Update puts this EDEXO's in its place." };
  return { text: "Installed, a developer's build", tip: "It has an extra part this EDEXO's DLL does not, so it stays. Update puts this EDEXO's in its place." };
}

/** @param {Folder} f whether its row asks nothing of him: in and up to date, updating itself, or a build he keeps */
const fine = (f) => f.state === "installed" || (f.state !== "blocked" && !!f.auto && f.auto.state !== "failed");

/** The closed box's line, for every game folder together. @param {Folder[]} folders */
function summary(folders) {
  if (!folders.length) return "no game folder found";
  const other = folders.find((f) => f.state !== "not-installed" && !fine(f));
  const f = other ?? folders.find((x) => x.auto?.state === "waiting") ?? folders.find(fine) ?? folders[0];
  if (!f) return "";
  const text = f.auto ? autoText(f.auto, f.state).text : STATE_TEXT[f.state];
  return text.charAt(0).toLowerCase() + text.slice(1);
}

/** Whether the box was opened for him; asked again only when that changes, so one he closed stays closed. @type {boolean | null} */
let asked = null;

/** Open while there is something to do: nothing installed, a folder that needs a hand. @param {boolean} need */
function openFor(need) {
  const box = /** @type {HTMLDetailsElement | null} */ (el("hudDllBox"));
  if (!box || need === asked) return;
  asked = need;
  box.open = need;
}

/** @param {string} id */
const el = (id) => document.getElementById(id);

/**
 * @param {string} path
 * @param {object} body
 */
async function post(path, body) {
  const r = await fetch(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  return /** @type {{ ok: boolean, message?: string, backup?: string | null }} */ (await r.json().catch(() => ({ ok: false })));
}

/** @param {string} text @param {boolean} bad */
function say(text, bad) {
  const m = el("hudDllMsg");
  if (!m) return;
  m.textContent = text;
  m.hidden = !text;
  m.classList.toggle("hud-warn", bad);
  const box = /** @type {HTMLDetailsElement | null} */ (el("hudDllBox"));
  if (bad && text && box) box.open = true; // the line is inside
}

/**
 * @param {string} label
 * @param {string} title
 * @param {() => void} onClick
 */
function button(label, title, onClick) {
  const b = document.createElement("button");
  b.type = "button";
  b.className = "btn-mini";
  b.textContent = label;
  b.title = title;
  b.addEventListener("click", onClick);
  return b;
}

/** @param {Folder} f */
function row(f) {
  const li = document.createElement("li");
  li.className = "hud-dll-row";
  const name = document.createElement("span");
  name.className = "hud-dll-dir";
  name.textContent = f.dir;
  name.title = f.dir;
  const state = document.createElement("span");
  state.className = `hud-dll-state hud-dll-state--${f.state}`;
  const auto = f.auto ? autoText(f.auto, f.state) : null;
  state.textContent = auto ? auto.text : STATE_TEXT[f.state];
  state.title = auto ? `${auto.tip} ${f.note}` : f.note;
  const acts = document.createElement("span");
  acts.className = "hud-dll-acts";
  li.append(name, state, acts);
  const act = async (/** @type {string} */ what) => {
    say(what === "install" ? "Installing…" : "Removing…", false);
    const r = await post(`/api/hud-dll/${what}`, { dir: f.dir });
    say((r.message ?? (r.ok ? "Done" : "Failed")) + (r.backup ? ` · backup: ${r.backup}` : ""), !r.ok);
    void refresh();
  };
  if (f.state === "not-installed")
    acts.append(button("Install", `${f.note}. Close the game first; what it replaces is backed up into EDEXO-backup in the game folder.`, () => act("install")));
  if (f.state === "outdated")
    acts.append(button("Update", "Put this EDEXO's DLL in place of the one there (close the game first; that one is backed up).", () => act("install")));
  if (f.state === "not-loaded")
    acts.append(button("Put it back", "Have the game load EDEXO's DLL again (close the game first; what this changes is backed up).", () => act("install")));
  if (f.state === "installed" || f.state === "outdated" || f.state === "not-loaded")
    acts.append(button("Uninstall", "Take out only what is EDEXO's (its DLL, and its lines in EDHM's d3dx.ini or its name in ED-UP's settings). An EDHM set aside for it goes back in. Close the game first.", () => act("uninstall")));
  acts.append(button("Open folder", "Open the game folder.", () => void post("/api/hud-dll/open", { dir: f.dir })));
  return li;
}

/** The line in Settings, Game, for the switches there. @param {string} text */
function sayGame(text) {
  const m = el("gameDllMsg");
  if (!m) return;
  m.textContent = text;
  m.hidden = !text;
}

/** Settings, Game: its switches need the DLL; said while it is not in the game, with the way there. @param {Status | null} st */
function gameState(st) {
  const line = el("gameDllState");
  const go = el("gameDllInstall");
  if (!line || !go) return;
  const missing = !!st && !st.folders.some(fine);
  line.hidden = !missing;
  line.textContent = !missing ? "" : st.bundled ? "These need EDEXO's DLL in the game, and it is not there yet." : "These need EDEXO's DLL, which only its Windows builds have.";
  go.hidden = !missing || !st.bundled;
}

/** While an update waits for the game, the box looks again now and then. */
let again = 0;

export async function refresh() {
  clearTimeout(again);
  const list = el("hudDllRows");
  const status = el("hudDllStatus");
  if (!list || !status) return;
  /** @type {Status | null} */
  let st = null;
  try {
    const r = await fetch("/api/hud-dll");
    st = r.ok ? await r.json() : null;
  } catch {
    st = null;
  }
  gameState(st);
  list.replaceChildren();
  const sum = el("hudDllSum");
  if (sum) sum.textContent = st?.bundled ? summary(st.folders) : "";
  openFor(!!st?.bundled && !(st.folders.some(fine) && st.folders.every((f) => fine(f) || f.state === "not-installed")));
  if (!st) {
    status.textContent = "The game folder check is done by the EDEXO app on this PC.";
    return;
  }
  if (!st.bundled) status.textContent = "This build of EDEXO carries no edexo_hud.dll (Windows builds only).";
  else if (!st.folders.length)
    status.textContent = "No game folder found (Steam, Epic, Frontier or EDHM-UI's): install it by hand, below.";
  else
    status.textContent =
      "Close Elite Dangerous before Install or Uninstall. Once in, a newer one from an EDEXO update goes in by itself while the game is closed.";
  for (const f of st.folders) list.append(row(f));
  const edhm = el("hudDllEdhm");
  if (edhm) edhm.hidden = !st.folders.some((f) => f.way === "edhm");
  const failed = st.folders.find((f) => f.auto?.state === "failed");
  if (failed?.auto && el("hudDllMsg")?.hidden) say(`The DLL could not be updated by itself: ${failed.auto.note}`, true);
  if (st.folders.some((f) => f.auto?.state === "waiting")) again = window.setTimeout(() => void refresh(), 5_000);
  const fix = /** @type {HTMLInputElement | null} */ (el("hudDllTexFix"));
  if (fix) fix.checked = st.textureFix;
  const aa = /** @type {HTMLInputElement | null} */ (el("hudDllAa"));
  if (aa) aa.checked = st.antialiasing.on;
  const strength = /** @type {HTMLSelectElement | null} */ (el("hudDllAaStrength"));
  if (strength) {
    strength.value = st.antialiasing.strength;
    strength.disabled = !st.antialiasing.on;
  }
  const other = el("hudDllAaNote");
  if (other) {
    other.hidden = !st.antialiasing.other;
    other.textContent = st.antialiasing.other
      ? `${st.antialiasing.other} is in the game folder and has its own antialiasing: EDEXO's stays off while it is.`
      : "";
  }
  const manual = /** @type {HTMLDetailsElement | null} */ (el("hudDllManual"));
  if (manual && st.folders.some((f) => f.state === "blocked")) manual.open = true;
}

export function start() {
  if (!el("hudDllBox")) return;
  el("hudDllRefresh")?.addEventListener("click", () => void refresh());
  for (const [id, path, name] of /** @type {const} */ ([
    ["hudDllTexFix", "/api/hud-dll/texture-fix", "The system map fix"],
    ["hudDllAa", "/api/hud-dll/antialiasing", "The antialiasing"],
  ])) {
    const box = /** @type {HTMLInputElement | null} */ (el(id));
    box?.addEventListener("change", async () => {
      const r = await post(path, { on: box.checked });
      sayGame(r.ok ? "" : r.message ?? `${name} could not be changed.`);
      void refresh();
    });
  }
  const strength = /** @type {HTMLSelectElement | null} */ (el("hudDllAaStrength"));
  strength?.addEventListener("change", async () => {
    const r = await post("/api/hud-dll/antialiasing", { strength: strength.value });
    sayGame(r.ok ? "" : r.message ?? "The antialiasing's strength could not be changed.");
    void refresh();
  });
  el("hudDllShowDll")?.addEventListener("click", () => void post("/api/hud-dll/open", { dir: "dll" }));
  void refresh();
}
