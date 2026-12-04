// @ts-check
"use strict";

/*
  Closing the EDEXO Compare window asks whether to close the launcher too (owner 2026-12-04, plan-1.4.5.md §4f: "closed
  compare but not the launcher, maybe we need to add an option when closing Compare to ask if you want to close the
  EDEXO Launcher as well"). He closed the app window for a build; the launcher stayed in the tray with its processes
  and the build would have failed on locked files.

  The choice is kept per PC in window-state.json as `closeAppWindow`: "ask" (the default), "both" or "app". "Close both"
  quits through app.quit(), so the backup hold and a staged update stay in force (quitFlow.cjs); "Keep the launcher
  running" closes the window as before. Never asked while the app is quitting anyway (tray Quit, the launcher's X,
  a restart or an update): the window just closes.
*/

/** @typedef {"ask" | "both" | "app"} CloseAppChoice */

const CHOICES = /** @type {const} */ (["ask", "both", "app"]);

/** @param {unknown} v @returns {CloseAppChoice} */
function closeAppChoiceOf(v) {
  return typeof v === "string" && /** @type {readonly string[]} */ (CHOICES).includes(v) ? /** @type {CloseAppChoice} */ (v) : "ask";
}

/**
 * @param {{
 *   dialog: Pick<import("electron").Dialog, "showMessageBox">,
 *   readChoice: () => CloseAppChoice,
 *   saveChoice: (c: CloseAppChoice) => void,
 *   isQuitting: () => boolean,
 *   quitAll: () => void,
 * }} deps
 */
function createCloseAsk({ dialog, readChoice, saveChoice, isQuitting, quitAll }) {
  /** Windows the app closes itself (the launcher's own close): they close without asking. */
  const released = new WeakSet();
  /**
   * Ask on this window's close.
   * @param {Pick<import("electron").BrowserWindow, "on" | "close" | "isDestroyed">} win
   */
  function attach(win) {
    let decided = false;
    let asking = false;
    win.on("close", (/** @type {{ preventDefault: () => void }} */ e) => {
      if (decided || released.has(win) || isQuitting()) return;
      const choice = readChoice();
      if (choice === "app") return;
      if (choice === "both") {
        decided = true;
        setImmediate(quitAll);
        return;
      }
      e.preventDefault();
      if (asking) return;
      asking = true;
      void dialog
        .showMessageBox(/** @type {import("electron").BrowserWindow} */ (win), {
          type: "question",
          title: "Close EDEXO",
          message: "Close the EDEXO Launcher as well?",
          detail:
            "The launcher keeps the server, the HUD overlays and the phone view running. Close both to quit EDEXO; keep it running for the overlays while you play. You can change this later in the launcher, under Close to tray.",
          buttons: ["Close both", "Keep the launcher running", "Cancel"],
          defaultId: 0,
          cancelId: 2,
          noLink: true,
          checkboxLabel: "Don't ask again",
          checkboxChecked: false,
        })
        .then(({ response, checkboxChecked }) => {
          asking = false;
          if (response !== 0 && response !== 1) return;
          if (checkboxChecked) saveChoice(response === 0 ? "both" : "app");
          decided = true;
          if (response === 0) quitAll();
          else if (!win.isDestroyed()) win.close();
        })
        .catch(() => {
          asking = false;
        });
    });
  }
  /**
   * The app closes this window itself (the launcher closing, before the quit is under way): no question. Without it the
   * launcher's X asked "Close the EDEXO Launcher as well?" while the launcher was already going.
   * @param {object} win
   */
  function release(win) {
    released.add(win);
  }
  return { attach, release };
}

module.exports = { createCloseAsk, closeAppChoiceOf };
