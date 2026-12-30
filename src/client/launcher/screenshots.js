// @ts-check
/*
  Screenshots (plan-1.4.8 item 14, owner 2026-12-17: "Same as the F10 function, but a custom button, should feature
  format, quality, convert already existing photos (including bulk) from folder and so on ... Should feature a
  before/after preview of the image (or images). Should be contained in the launcher.").

  The key ("Take a screenshot", Key binds) presses the game's F10 for him (electron/screenshots.cjs); the BMP the game
  writes arrives here and is saved in his format (../screenshotEncode.ts, Chromium's codecs), dated as the shot, its
  original sent to the Recycle Bin only if he ticked that. The same for every picture of a folder he picks: one, some
  or all, with progress and Stop, and a before/after wipe of the one he clicks.
*/
import { FORMATS, cleanFormat, dated, encodePicture, markedFolders, namedFor, outputName, shotLines, sizeText } from "../screenshotEncode";
import { stampCorners, stampStrip } from "../pictureStamp";
import { DEFAULT_HOLD_KEY } from "./holdKey";

const STORE = "edexo.screenshots.v1";
/** What the second picture can say, by its tick box. @type {readonly (readonly [string, keyof import("../screenshotEncode").ShotDetailPrefs])[]} */
const DETAILS = [
  ["shotsDetailCommander", "commander"],
  ["shotsDetailPlace", "place"],
  ["shotsDetailTime", "time"],
  ["shotsDetailCoords", "coords"],
];
const DEFAULT_PATTERN = "{system} {body} {date} {time}";

/**
 * @typedef {{ format: import("../screenshotEncode").ShotFormat, quality: number, pattern: string, outDir: string,
 *   recycle: boolean, highRes: boolean, convertF10: boolean, gameDir: string, srcDir: string,
 *   details: boolean, detail: import("../screenshotEncode").ShotDetailPrefs,
 *   bySector: boolean, noStrip: boolean, onlyMarked: boolean, plantShots: boolean, plantKey: import("./holdKey").HoldKey }} ShotSettings
 * @typedef {{ name: string, bytes: number, mtimeMs: number }} ImageFile
 */

/** @param {string} id */
const el = (id) => document.getElementById(id);
/** @param {string} id */
const input = (id) => /** @type {HTMLInputElement | null} */ (document.getElementById(id));

/** @returns {ShotSettings} */
function loadSettings() {
  /** @type {Partial<ShotSettings>} */
  let s = {};
  try {
    s = JSON.parse(localStorage.getItem(STORE) || "{}") || {};
  } catch {
    s = {};
  }
  const q = Number(s.quality);
  return {
    format: cleanFormat(s.format),
    quality: Number.isFinite(q) && q >= 1 && q <= 100 ? Math.round(q) : 92,
    pattern: typeof s.pattern === "string" ? s.pattern : DEFAULT_PATTERN,
    outDir: typeof s.outDir === "string" ? s.outDir : "",
    recycle: s.recycle === true,
    highRes: s.highRes === true,
    convertF10: s.convertF10 === true,
    gameDir: typeof s.gameDir === "string" ? s.gameDir : "",
    srcDir: typeof s.srcDir === "string" ? s.srcDir : "",
    details: s.details === true,
    detail: {
      commander: s.detail?.commander !== false,
      place: s.detail?.place !== false,
      time: s.detail?.time !== false,
      coords: s.detail?.coords !== false,
    },
    bySector: s.bySector === true,
    noStrip: s.noStrip === true,
    onlyMarked: s.onlyMarked === true,
    plantShots: s.plantShots === true,
    plantKey: typeof s.plantKey?.code === "string" && typeof s.plantKey.name === "string" ? s.plantKey : DEFAULT_HOLD_KEY,
  };
}

/** @param {ShotSettings} s */
function saveSettings(s) {
  try {
    localStorage.setItem(STORE, JSON.stringify(s));
  } catch {
    /* private mode: this session only */
  }
}

/** @param {string} dir @param {string} name */
function join(dir, name) {
  return dir.replace(/[\\/]+$/, "") + (dir.includes("/") && !dir.includes("\\") ? "/" : "\\") + name;
}

/** @param {string} p */
function dirOf(p) {
  const i = Math.max(p.lastIndexOf("\\"), p.lastIndexOf("/"));
  return i > 0 ? p.slice(0, i) : p;
}

/** The picture's bytes from the server (this PC's files). @param {string} file */
async function readPicture(file) {
  const r = await fetch(`/api/screenshots/file?path=${encodeURIComponent(file)}`, { cache: "no-store" });
  if (!r.ok) throw new Error(`Could not read ${file}`);
  return r.blob();
}

/**
 * What the journal says of a game shot (name + write time), or null. `fresh`: just taken, so the game may still be about
 * to write its line: asked for up to two seconds.
 * @param {string} name @param {number} mtimeMs @param {boolean} fresh
 * @returns {Promise<import("../screenshotEncode").ShotDetails | null>}
 */
async function shotInfo(name, mtimeMs, fresh) {
  for (let left = fresh ? 5 : 1; left > 0; left--) {
    try {
      const r = await fetch(`/api/screenshots/shot-info?name=${encodeURIComponent(name)}&mtime=${mtimeMs}`);
      const j = r.ok ? await r.json() : null;
      if (j && j.shot) return j.shot;
    } catch {
      /* asked again, or none */
    }
    if (left > 1) await new Promise((done) => setTimeout(done, 500));
  }
  return null;
}

/**
 * Saves one converted picture and returns where it went.
 * @param {string} target @param {Blob} blob @param {number} mtimeMs
 * @returns {Promise<{ path: string, name: string }>}
 */
async function savePicture(target, blob, mtimeMs) {
  const r = await fetch(`/api/screenshots/save?path=${encodeURIComponent(target)}&mtime=${Math.round(mtimeMs)}`, {
    method: "POST",
    headers: { "Content-Type": "application/octet-stream" },
    body: blob,
  });
  const j = await r.json().catch(() => null);
  if (!r.ok || !j || !j.ok) throw new Error((j && j.error) || `Could not save ${target}`);
  return { path: j.path, name: j.name };
}

/**
 * One picture converted and saved, and with "a second picture" on (or for a plant shot), once more with its details, in
 * the folder of the marked ones; with "keep only the marked picture" that one alone, and the original goes. Returns what
 * was written; `marked` is null when the journal has nothing to say about it (or he did not ask), else its folder;
 * `plant` the plant or phenomenon it names.
 * @param {ShotSettings} s @param {string} file @param {number} mtimeMs
 * @param {{ fresh?: boolean, plant?: boolean }} [shot] `fresh`: just taken; `plant`: with the plant key held
 */
async function convertOne(s, file, mtimeMs, { fresh = false, plant = false } = {}) {
  const name = file.split(/[\\/]/).pop() || file;
  const src = await readPicture(file);
  const mark = s.details || plant;
  const info = mark || /\{(system|body)\}/.test(s.pattern) ? await shotInfo(name, mtimeMs, fresh) : null;
  const outName =
    (mark && info && namedFor(info, plant, s.format)) || outputName(s.pattern, { orig: name, mtimeMs, system: info?.system, body: info?.body }, s.format);
  const outDir = s.outDir || join(dirOf(file), "EDEXO");
  const lines = mark && info ? shotLines(info, s.detail, plant) : [];
  const only = s.onlyMarked && lines.length > 0;
  const bitmap = await createImageBitmap(src);
  let after = 0;
  let j = { path: "", name: outName };
  let marked = null;
  try {
    if (!only) {
      const blob = dated(await encodePicture(bitmap, s.format, s.quality / 100), mtimeMs);
      j = await savePicture(join(outDir, outName), blob, mtimeMs);
      after = blob.size;
    }
    if (lines.length) {
      // As large on a 1440 or 4K shot as on a small one.
      const scale = Math.max(0.75, bitmap.height / 900);
      const strip = await (s.noStrip ? stampCorners(scale, lines) : stampStrip(scale, "bahuckel.com/projects/edexo-compare", lines));
      const second = dated(await encodePicture(bitmap, s.format, s.quality / 100, strip), mtimeMs);
      const folders = markedFolders(s.bySector, info?.sector);
      // Named as the first one was saved ("... (2)" too), so the two are found by one name.
      const saved = await savePicture([...folders, j.name].reduce(join, outDir), second, mtimeMs);
      if (only) j = saved;
      marked = folders.join("\\");
      after += second.size;
    }
  } finally {
    bitmap.close();
  }
  let recycled = false;
  const bridge = window.edexoElectron;
  if ((s.recycle || only) && j.path !== file && bridge && typeof bridge.trashFile === "function") {
    const t = await bridge.trashFile(file);
    recycled = !!(t && t.ok);
  }
  return { path: j.path, name: j.name, marked, only, plant: plant && info ? (info.plant ?? info.nsp ?? null) : null, before: src.size, after, recycled };
}

/**
 * The key held for a plant shot, for Key binds (keybinds.js); null where the app cannot hear it.
 * @type {{ readonly on: boolean, readonly key: import("./holdKey").HoldKey, set: (key: import("./holdKey").HoldKey | null) => void } | null}
 */
export let plantKeyBind = null;

export function start() {
  const btn = el("btnScreenshots");
  const modal = el("screenshotsModal");
  if (!btn || !modal) return;
  const modalEl = modal;
  const bridge = window.edexoElectron;
  const electron = !!(bridge && typeof bridge.setScreenshotPrefs === "function");
  let s = loadSettings();

  const fmt = /** @type {HTMLSelectElement | null} */ (el("shotsFormat"));
  if (fmt) {
    for (const [k, f] of Object.entries(FORMATS)) {
      const o = document.createElement("option");
      o.value = k;
      o.textContent = f.label;
      fmt.append(o);
    }
  }

  function msg(/** @type {string} */ text) {
    const m = el("shotsMsg");
    if (m) m.textContent = text;
  }

  function pushToMain() {
    if (!electron || !bridge) return;
    const plantKey = s.plantShots ? s.plantKey.code : "";
    void bridge.setScreenshotPrefs({ highRes: s.highRes, convertF10: s.convertF10, gameDir: s.gameDir, plantKey }).then((p) => {
      const plants = el("shotsPlantRow");
      if (plants) plants.hidden = !p.plantShots;
      plantKeyBind = p.plantShots
        ? {
            get on() {
              return s.plantShots;
            },
            get key() {
              return s.plantKey;
            },
            set: (key) => change(key ? { plantKey: key, plantShots: true } : { plantShots: false }),
          }
        : null;
      const g = input("shotsGameDir");
      if (g && !s.gameDir) g.placeholder = p.gameDir;
    });
  }

  function example() {
    const e = el("shotsPatternExample");
    if (e)
      e.textContent = outputName(
        s.pattern,
        { orig: "Screenshot_0106.bmp", mtimeMs: Date.now(), system: "Shinrarta Dezhra", body: "Shinrarta Dezhra A 1" },
        s.format,
      );
  }

  function show() {
    if (fmt) fmt.value = s.format;
    const q = input("shotsQuality");
    if (q) q.value = String(s.quality);
    const qv = el("shotsQualityVal");
    if (qv) qv.textContent = String(s.quality);
    const qr = el("shotsQualityRow");
    if (qr) qr.hidden = !FORMATS[s.format].quality;
    const set = (/** @type {string} */ id, /** @type {string} */ v) => {
      const i = input(id);
      if (i && document.activeElement !== i) i.value = v;
    };
    set("shotsPattern", s.pattern);
    set("shotsOutDir", s.outDir);
    set("shotsGameDir", s.gameDir);
    set("shotsSrcDir", s.srcDir);
    const tick = (/** @type {string} */ id, /** @type {boolean} */ v) => {
      const i = input(id);
      if (i) i.checked = v;
    };
    tick("shotsRecycle", s.recycle);
    tick("shotsHighRes", s.highRes);
    tick("shotsConvertF10", s.convertF10);
    tick("shotsDetails", s.details);
    tick("shotsBySector", s.bySector);
    tick("shotsNoStrip", s.noStrip);
    tick("shotsOnlyMarked", s.onlyMarked);
    tick("shotsPlant", s.plantShots);
    const hold = el("shotsPlantKey");
    if (hold) hold.textContent = s.plantKey.name;
    const which = el("shotsDetailRow");
    if (which) which.hidden = !s.details && !s.plantShots;
    for (const [id, key] of DETAILS) tick(id, s.detail[key]);
    const take = el("shotsTake");
    if (take) take.hidden = !electron;
    const out = input("shotsOutDir");
    if (out) out.placeholder = "A folder EDEXO beside the pictures";
    example();
  }

  /** @param {Partial<ShotSettings>} patch */
  function change(patch) {
    s = { ...s, ...patch };
    saveSettings(s);
    show();
    if (["highRes", "convertF10", "gameDir", "plantShots", "plantKey"].some((k) => k in patch)) pushToMain();
    if ("format" in patch || "quality" in patch) void previewAgain();
  }

  fmt?.addEventListener("change", () => change({ format: cleanFormat(fmt.value) }));
  input("shotsQuality")?.addEventListener("input", (e) => {
    const v = Number(/** @type {HTMLInputElement} */ (e.target).value);
    const qv = el("shotsQualityVal");
    if (qv) qv.textContent = String(v);
  });
  input("shotsQuality")?.addEventListener("change", (e) => change({ quality: Number(/** @type {HTMLInputElement} */ (e.target).value) }));
  input("shotsPattern")?.addEventListener("input", (e) => change({ pattern: /** @type {HTMLInputElement} */ (e.target).value }));
  input("shotsOutDir")?.addEventListener("change", (e) => change({ outDir: /** @type {HTMLInputElement} */ (e.target).value.trim() }));
  input("shotsGameDir")?.addEventListener("change", (e) => change({ gameDir: /** @type {HTMLInputElement} */ (e.target).value.trim() }));
  input("shotsSrcDir")?.addEventListener("change", (e) => change({ srcDir: /** @type {HTMLInputElement} */ (e.target).value.trim() }));
  input("shotsRecycle")?.addEventListener("change", (e) => change({ recycle: /** @type {HTMLInputElement} */ (e.target).checked }));
  input("shotsHighRes")?.addEventListener("change", (e) => change({ highRes: /** @type {HTMLInputElement} */ (e.target).checked }));
  input("shotsConvertF10")?.addEventListener("change", (e) => change({ convertF10: /** @type {HTMLInputElement} */ (e.target).checked }));
  input("shotsDetails")?.addEventListener("change", (e) => change({ details: /** @type {HTMLInputElement} */ (e.target).checked }));
  input("shotsBySector")?.addEventListener("change", (e) => change({ bySector: /** @type {HTMLInputElement} */ (e.target).checked }));
  input("shotsNoStrip")?.addEventListener("change", (e) => change({ noStrip: /** @type {HTMLInputElement} */ (e.target).checked }));
  input("shotsOnlyMarked")?.addEventListener("change", (e) => change({ onlyMarked: /** @type {HTMLInputElement} */ (e.target).checked }));
  input("shotsPlant")?.addEventListener("change", (e) => change({ plantShots: /** @type {HTMLInputElement} */ (e.target).checked }));
  for (const [id, key] of DETAILS)
    input(id)?.addEventListener("change", (e) => change({ detail: { ...s.detail, [key]: /** @type {HTMLInputElement} */ (e.target).checked } }));

  /** @param {string} id @param {keyof ShotSettings} key */
  function picker(id, key) {
    const b = el(id);
    if (!b) return;
    if (!bridge || typeof bridge.pickFolder !== "function") {
      b.hidden = true;
      return;
    }
    const pick = bridge.pickFolder;
    b.addEventListener("click", async () => {
      const r = await pick({ defaultPath: String(s[key] || "") });
      if (r && r.path) {
        change({ [key]: r.path });
        if (key === "srcDir") void load();
      }
    });
  }
  picker("shotsGameDirPick", "gameDir");
  picker("shotsOutDirPick", "outDir");
  picker("shotsSrcPick", "srcDir");

  // Both keys are set in Key binds, Screenshots.
  for (const id of ["shotsOpenKeybinds", "shotsPlantKey"])
    el(id)?.addEventListener("click", () => {
      modalEl.classList.remove("on");
      window.dispatchEvent(new CustomEvent("edexo:keybinds", { detail: "Screenshots" }));
    });

  // ---- the folder's pictures -------------------------------------------------------------------------------------
  /** @type {ImageFile[]} */
  let files = [];
  let listedDir = "";
  /** @type {Set<string>} */
  const picked = new Set();
  /** @type {string | null} */
  let previewName = null;
  let stop = false;
  let running = false;

  function count() {
    const c = el("shotsCount");
    const bytes = files.filter((f) => picked.has(f.name)).reduce((a, f) => a + f.bytes, 0);
    if (c) c.textContent = files.length ? `${picked.size} of ${files.length} picked · ${sizeText(bytes)}` : "";
    const go = /** @type {HTMLButtonElement | null} */ (el("shotsConvert"));
    if (go) go.disabled = running || picked.size === 0;
    const all = input("shotsAll");
    if (all) {
      all.checked = files.length > 0 && picked.size === files.length;
      all.indeterminate = picked.size > 0 && picked.size < files.length;
    }
  }

  function drawList() {
    const ul = el("shotsList");
    if (!ul) return;
    ul.replaceChildren();
    for (const f of files) {
      const li = document.createElement("li");
      li.classList.toggle("on", f.name === previewName);
      const cb = document.createElement("input");
      cb.type = "checkbox";
      cb.checked = picked.has(f.name);
      cb.addEventListener("click", (e) => e.stopPropagation());
      cb.addEventListener("change", () => {
        if (cb.checked) picked.add(f.name);
        else picked.delete(f.name);
        count();
      });
      const n = document.createElement("span");
      n.textContent = f.name;
      n.title = `${f.name} · ${new Date(f.mtimeMs).toLocaleString(undefined)}`;
      const b = document.createElement("span");
      b.textContent = sizeText(f.bytes);
      li.append(cb, n, b);
      li.addEventListener("click", () => {
        previewName = f.name;
        for (const x of ul.children) x.classList.toggle("on", x === li);
        void preview(f);
      });
      ul.append(li);
    }
    count();
  }

  /** @param {boolean} [quiet] a reload of its own (a new shot, a batch's end): no message when it must wait */
  async function load(quiet = false) {
    // Never while a batch runs: it works through the folder it started in (review 2026-12-18, a Recycle Bin batch
    // must not move on to another folder's files of the same names).
    if (running) return quiet ? undefined : msg("Wait for the conversion to finish, or press Stop.");
    const dir = (input("shotsSrcDir")?.value || s.srcDir || s.gameDir || "").trim();
    if (!dir) return msg("Choose a folder of pictures first.");
    if (dir !== s.srcDir) change({ srcDir: dir });
    const r = await fetch(`/api/screenshots/list?dir=${encodeURIComponent(dir)}`).then((x) => x.json()).catch(() => null);
    if (!r || !r.ok) return msg((r && r.error) || "Could not read that folder.");
    files = r.files;
    listedDir = dir;
    picked.clear();
    previewName = null;
    const pv = el("shotsPreview");
    if (pv) pv.hidden = true;
    drawList();
    msg(files.length ? (r.more ? `The newest ${files.length} pictures shown.` : "") : "No pictures in that folder.");
  }
  el("shotsSrcLoad")?.addEventListener("click", () => void load());
  input("shotsAll")?.addEventListener("change", (e) => {
    picked.clear();
    if (/** @type {HTMLInputElement} */ (e.target).checked) for (const f of files) picked.add(f.name);
    drawList();
  });

  // ---- before / after --------------------------------------------------------------------------------------------
  /** @type {string | null} */
  let afterUrl = null;
  let previewSeq = 0;
  function wipe() {
    const at = Number(input("shotsWipeAt")?.value ?? 50);
    const after = /** @type {HTMLImageElement | null} */ (el("shotsAfter"));
    const line = el("shotsWipeLine");
    if (!after || !line) return;
    after.style.clipPath = `inset(0 0 0 ${at}%)`;
    line.style.left = `${(after.offsetWidth * at) / 100}px`;
  }
  input("shotsWipeAt")?.addEventListener("input", wipe);
  input("shotsOneToOne")?.addEventListener("change", (e) => {
    el("shotsWipe")?.classList.toggle("one-to-one", /** @type {HTMLInputElement} */ (e.target).checked);
    requestAnimationFrame(wipe);
  });

  /** @param {ImageFile} f */
  async function preview(f) {
    const seq = ++previewSeq;
    const pv = el("shotsPreview");
    const sizes = el("shotsPreviewSizes");
    const before = /** @type {HTMLImageElement | null} */ (el("shotsBefore"));
    const after = /** @type {HTMLImageElement | null} */ (el("shotsAfter"));
    if (!pv || !sizes || !before || !after) return;
    pv.hidden = false;
    sizes.textContent = `${f.name}: ${sizeText(f.bytes)} → …`;
    try {
      const file = join(listedDir, f.name);
      const src = await readPicture(file);
      if (seq !== previewSeq) return;
      before.src = URL.createObjectURL(src);
      before.onload = () => URL.revokeObjectURL(before.src);
      const bitmap = await createImageBitmap(src);
      const blob = await encodePicture(bitmap, s.format, s.quality / 100).finally(() => bitmap.close());
      if (seq !== previewSeq) return;
      if (afterUrl) URL.revokeObjectURL(afterUrl);
      afterUrl = URL.createObjectURL(blob);
      after.src = afterUrl;
      after.onload = wipe;
      const pct = f.bytes ? Math.round((blob.size / f.bytes) * 100) : 0;
      sizes.textContent = `${f.name}: ${sizeText(f.bytes)} → ${sizeText(blob.size)} (${pct} %) as ${FORMATS[s.format].label}${FORMATS[s.format].quality ? ` ${s.quality}` : ""}`;
    } catch (e) {
      if (seq === previewSeq) sizes.textContent = `${f.name}: ${e instanceof Error ? e.message : String(e)}`;
    }
  }
  async function previewAgain() {
    const f = files.find((x) => x.name === previewName);
    if (f) await preview(f);
  }

  // ---- converting a batch ----------------------------------------------------------------------------------------
  el("shotsStop")?.addEventListener("click", () => {
    stop = true;
  });
  el("shotsConvert")?.addEventListener("click", async () => {
    const list = files.filter((f) => picked.has(f.name));
    if (!list.length || running) return;
    // The folder the batch is for, held: the list may not change under it (load() waits), but the path never moves.
    const dir = listedDir;
    running = true;
    stop = false;
    const stopBtn = el("shotsStop");
    if (stopBtn) stopBtn.hidden = false;
    count();
    const prog = el("shotsProgress");
    let done = 0;
    let failed = 0;
    let before = 0;
    let after = 0;
    let lastError = "";
    for (const f of list) {
      if (stop) break;
      if (prog) prog.textContent = `${done + failed + 1} / ${list.length}: ${f.name}`;
      try {
        const r = await convertOne(s, join(dir, f.name), f.mtimeMs);
        done++;
        before += r.before;
        after += r.after;
      } catch (e) {
        failed++;
        lastError = e instanceof Error ? e.message : String(e);
      }
    }
    running = false;
    if (stopBtn) stopBtn.hidden = true;
    if (prog)
      prog.textContent =
        `${stop ? "Stopped: " : ""}${done} saved (${sizeText(before)} → ${sizeText(after)})` +
        (failed ? `, ${failed} failed (${lastError})` : "");
    await load(true).catch(() => {});
    if (prog && (done || failed)) msg(`Saved to ${s.outDir || join(dir, "EDEXO")}`);
  });

  // ---- the key's shots, as they come ------------------------------------------------------------------------------
  if (electron && bridge) {
    pushToMain();
    bridge.onScreenshotReady(async (shot) => {
      try {
        const r = await convertOne(s, shot.path, shot.mtimeMs, { fresh: true, plant: shot.plant });
        const second = r.marked
          ? r.only
            ? `, only in ${r.marked}`
            : `, and with its details in ${r.marked}`
          : s.details || shot.plant
            ? ", without a second one: the journal says nothing about this shot"
            : "";
        const plant = !shot.plant || !r.marked ? "" : r.plant ? `: ${r.plant}` : " (no plant scanned on this body yet)";
        const line = `Screenshot saved: ${r.name} (${sizeText(r.after)})${second}${plant}${r.recycled ? ", the BMP is in the Recycle Bin" : ""}`;
        msg(line);
        const sub = el("shotsSub");
        if (sub) sub.textContent = line;
        if (listedDir && dirOf(r.path) === listedDir) void load(true);
      } catch (e) {
        msg(`The screenshot was not converted: ${e instanceof Error ? e.message : String(e)}`);
      }
    });
    if (typeof bridge.onScreenshotNote === "function")
      bridge.onScreenshotNote((text) => {
        const line = `Screenshot: ${text}`;
        msg(line);
        const sub = el("shotsSub");
        if (sub) sub.textContent = line;
      });
  }
  async function showKey() {
    const key = el("shotsKey");
    const kb = await bridge?.getKeybinds?.().catch(() => null);
    const acc = kb?.binds?.screenshot;
    if (key) key.textContent = acc ? acc.replace(/Control/g, "Ctrl").replace(/\+/g, " + ") : "none yet";
  }
  if (electron) void showKey();

  btn.addEventListener("click", () => {
    show();
    if (electron) void showKey();
    modalEl.classList.add("on");
    if (!files.length && (s.srcDir || s.gameDir)) void load();
  });
  el("shotsClose")?.addEventListener("click", () => modalEl.classList.remove("on"));
  modalEl.addEventListener("click", (e) => {
    if (e.target === modalEl) modalEl.classList.remove("on");
  });
  show();
}
