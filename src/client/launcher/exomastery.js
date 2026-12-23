// @ts-check
/*
  The Exomastery dialog: refresh, downloads of the commander's own exomastery and codex, the shared folder.
  Split out of public/launcher.js (discuss item 19, 1.3.1).
*/
import { apiUrl, lastPort } from "./network.js";
import { saveJsonFile } from "./saveFile.js";

/*
  A tile in Settings and its dialog (a split button with a menu until 2026-12-23, where the main half refreshed at
  once). The line under the tile's title says what the shared folder holds.
*/
const dialog = /** @type {HTMLElement} */ (document.getElementById("exomasteryModal"));
const actions = /** @type {HTMLElement} */ (document.getElementById("exomasteryMenu"));
const exomasterySub = document.getElementById("exomasterySub");
const msg = /** @type {HTMLElement} */ (document.getElementById("exomasteryMsg"));
/** @type {string | null} */
var EXO_SUB_DEFAULT;

function refreshSharedLine() {
  fetch(apiUrl("/api/exomastery/shared"))
    .then(function (r) {
      return r.ok ? r.json() : null;
    })
    .then(function (j) {
      if (!j || !exomasterySub) return;
      var used = (j.files || []).filter(function (/** @type {any} */ f) {
        return !f.skipped;
      }).length;
      var skipped = (j.files || []).length - used;
      if (used === 0 && skipped === 0) {
        exomasterySub.textContent = EXO_SUB_DEFAULT;
        return;
      }
      var parts = ["Shared: " + used + " file" + (used === 1 ? "" : "s")];
      if (j.finds > 0) {
        parts.push(
          j.finds.toLocaleString("en-US") + " finds from " + j.commanders + " commander" + (j.commanders === 1 ? "" : "s"),
        );
      }
      if (j.ownBackupFinds > 0) parts.push("your backup: " + j.ownBackupFinds.toLocaleString("en-US"));
      if (skipped > 0) parts.push(skipped + " skipped");
      if (j.alerts > 0) parts.push(j.alerts + " gate notice" + (j.alerts === 1 ? "" : "s") + " (mail icon)");
      exomasterySub.textContent = parts.join(" · ");
      exomasterySub.title = (j.files || [])
        .map(function (/** @type {any} */ f) {
          return f.file + (f.skipped ? " — skipped: " + f.skipped : " — " + (f.commander || "?") + ", " + f.entries);
        })
        .join("\n");
    })
    .catch(function () {
      /* the default line stays */
    });
}

/** @param {"exomastery" | "codex"} kind */
function exomasteryDownload(kind) {
  msg.className = "msg-launcher";
  msg.textContent = "";
  fetch(apiUrl("/api/exomastery/export?kind=" + kind))
    .then(function (r) {
      if (!r.ok) throw new Error(r.statusText);
      var cd = r.headers.get("Content-Disposition") || "";
      var m = /filename="([^"]+)"/.exec(cd);
      var name = m ? m[1] : "EDEXO-" + kind + ".json";
      return r.text().then(function (text) {
        return { name: name, text: text };
      });
    })
    .then(function (x) {
      return saveJsonFile(x.name, x.text);
    })
    .then(function (path) {
      if (!path) return;
      msg.className = "msg-launcher ok";
      msg.textContent = "Saved " + path;
    })
    .catch(function (e) {
      msg.className = "msg-launcher err";
      msg.textContent = "Could not download: " + String(e && e.message ? e.message : e);
    });
}

function openSharedFolder() {
  fetch(apiUrl("/api/exomastery/open-shared-folder"), { method: "POST" })
    .then(function (r) {
      return r.json();
    })
    .then(function (j) {
      if (!j || !j.ok) throw new Error((j && j.error) || "Could not open the folder.");
      msg.className = "msg-launcher ok";
      msg.textContent =
        "Shared folder: " + j.folder + " — drop exomastery or codex files in, then Refresh exomastery.";
    })
    .catch(function (e) {
      msg.className = "msg-launcher err";
      msg.textContent = String(e && e.message ? e.message : e);
    });
}

export function webOriginBase() {
  var proto = window.location.protocol || "";
  if (proto === "http:" || proto === "https:") return window.location.origin;
  return "http://127.0.0.1:" + (lastPort || 7111);
}

/** What ran when the page loaded, in the order it ran (main.js calls each module's in the file's old order). */
export function start() {
  // Set on start, where the old script set it: its value reads another top-level name.
  EXO_SUB_DEFAULT = exomasterySub ? exomasterySub.textContent : "";

  const refreshButton = /** @type {HTMLButtonElement} */ (actions.querySelector('[data-exo-action="refresh"]'));
  const close = () => dialog.classList.remove("on");
  document.getElementById("btnExomastery")?.addEventListener("click", function () {
    msg.textContent = "";
    dialog.classList.add("on");
  });
  document.getElementById("exomasteryClose")?.addEventListener("click", close);
  dialog.addEventListener("click", (e) => {
    if (e.target === dialog) close();
  });
  actions.addEventListener("click", function (ev) {
    var item = /** @type {HTMLElement | null} */ (/** @type {Element} */ (ev.target).closest("button[data-exo-action]"));
    var act = item && item.dataset.exoAction;
    if (act === "export-exomastery") exomasteryDownload("exomastery");
    else if (act === "export-codex") exomasteryDownload("codex");
    else if (act === "open-shared") openSharedFolder();
    // "refresh" has its own listener below; "import-dump" and "import-visited" theirs in dataImport.js.
  });
  refreshSharedLine();

  refreshButton.addEventListener("click", function () {
    msg.className = "msg-launcher";
    msg.textContent = "";
    refreshButton.disabled = true;
    fetch(apiUrl("/api/exomastery/reload"), { method: "POST" })
      .then(function (r) {
        return r.json().then(function (j) {
          return { r: r, j: j };
        });
      })
      .then(function (x) {
        if (!x.r.ok) throw new Error((x.j && x.j.error) || x.r.statusText);
        msg.className = "msg-launcher ok";
        var j = x.j || {};
        var sd = j.speciesDataDir ? String(j.speciesDataDir) : "";
        msg.textContent =
          "Exomastery cache cleared; species tree re-read from disk — linked UI refreshes over WebSocket." +
          (sd
            ? " Species / exomastery folder: " + sd
            : "");
      })
      .catch(function (e) {
        msg.className = "msg-launcher err";
        msg.textContent = String(e && e.message ? e.message : e);
      })
      .then(function () {
        refreshButton.disabled = false;
        refreshSharedLine();
      });
  });
}
