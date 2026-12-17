// @ts-check
/*
  The d3d11 tab's "EDEXO's DLL in the game" box (plan-1.4.8 item 17, owner 2026-12-17: "should be available with the
  new build, but copied/replaced by the user (with instructions on how to do it and how to backup the old one) but only
  if it cant be automated"). One row per game folder (server/hudDllInstall.ts finds them): what it has, and Install /
  Update / Uninstall. Where EDEXO cannot do it (another d3d11 mod, a folder it may not write), the steps by hand.
*/

/** @typedef {{ dir: string, state: "installed" | "outdated" | "not-installed" | "blocked", way: "edhm" | "alone" | null, note: string }} Folder */
/** @typedef {{ ok: true, textureFix: boolean, bundled: { file: string, bytes: number, sha256: string } | null, folders: Folder[] }} Status */

const STATE_TEXT = {
  installed: "Installed, up to date",
  outdated: "Installed, another build",
  "not-installed": "Not installed",
  blocked: "Install it by hand",
};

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
  state.textContent = STATE_TEXT[f.state];
  state.title = f.note;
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
  if (f.state === "installed" || f.state === "outdated")
    acts.append(button("Uninstall", "Take out only what is EDEXO's (its DLL, and its three lines in EDHM's d3dx.ini). Close the game first.", () => act("uninstall")));
  acts.append(button("Open folder", "Open the game folder.", () => void post("/api/hud-dll/open", { dir: f.dir })));
  return li;
}

async function refresh() {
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
  list.replaceChildren();
  if (!st) {
    status.textContent = "The game folder check is done by the EDEXO app on this PC.";
    return;
  }
  if (!st.bundled) status.textContent = "This build of EDEXO carries no edexo_hud.dll (Windows builds only).";
  else if (!st.folders.length)
    status.textContent = "No game folder found (Steam, Epic, Frontier or EDHM-UI's): install it by hand, below.";
  else status.textContent = "EDEXO's DLL in the game, per game folder. Close Elite Dangerous before Install, Update or Uninstall.";
  for (const f of st.folders) list.append(row(f));
  const fix = /** @type {HTMLInputElement | null} */ (el("hudDllTexFix"));
  if (fix) fix.checked = st.textureFix;
  const manual = /** @type {HTMLDetailsElement | null} */ (el("hudDllManual"));
  if (manual && st.folders.some((f) => f.state === "blocked")) manual.open = true;
}

export function start() {
  if (!el("hudDllBox")) return;
  el("hudDllRefresh")?.addEventListener("click", () => void refresh());
  const fix = /** @type {HTMLInputElement | null} */ (el("hudDllTexFix"));
  fix?.addEventListener("change", async () => {
    const r = await post("/api/hud-dll/texture-fix", { on: fix.checked });
    say(r.ok ? "" : r.message ?? "The system map fix could not be changed.", !r.ok);
    void refresh();
  });
  el("hudDllShowDll")?.addEventListener("click", () => void post("/api/hud-dll/open", { dir: "dll" }));
  void refresh();
}
