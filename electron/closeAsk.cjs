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

  The question is the app's own (owner 2026-12-05: "The pop-up window is Windows / OS default ... needs to be reworked to
  look like an EDEXO window"): the app window's page draws it as an EDEXO dialog (src/client/CloseAskHost.tsx) through
  `askInPage`; only when the page does not take it up within a moment (still loading, hung) does the system's message
  box ask instead, so the X always gets an answer.
*/

/** @typedef {"ask" | "both" | "app"} CloseAppChoice */

const CHOICES = /** @type {const} */ (["ask", "both", "app"]);

/** @param {unknown} v @returns {CloseAppChoice} */
function closeAppChoiceOf(v) {
  return typeof v === "string" && /** @type {readonly string[]} */ (CHOICES).includes(v) ? /** @type {CloseAppChoice} */ (v) : "ask";
}

/** @typedef {{ response: number; checkboxChecked: boolean }} CloseAnswer */

/** What the question says; the page and the system's message box show the same. */
const QUESTION = {
  title: "Close EDEXO",
  message: "Close the EDEXO Launcher as well?",
  detail:
    "The launcher keeps the server, the HUD overlays and the phone view running. Close both to quit EDEXO; keep it running for the overlays while you play. You can change this later in the launcher, under Close to tray.",
  buttons: ["Close both", "Keep the launcher running", "Cancel"],
  defaultId: 0,
  cancelId: 2,
  checkboxLabel: "Don't ask again",
};

/**
 * Asks a window's page the question (the EDEXO dialog): sends `edexo:close-ask` with an id, waits up to `ackMs` for the
 * page's `edexo:close-ask-shown`, then for its `edexo:close-ask-answer`. Null when the page did not take it up (the
 * caller asks with the system's box); Cancel when the window goes away while asking.
 * @param {{ ipcMain: Pick<import("electron").IpcMain, "on" | "removeListener">, ackMs?: number }} deps
 * @returns {(win: import("electron").BrowserWindow) => Promise<CloseAnswer | null>}
 */
function createPageAsk({ ipcMain, ackMs = 1500 }) {
  let next = 1;
  return (win) =>
    new Promise((resolve) => {
      const id = next++;
      const wc = win.webContents;
      let shown = false;
      let done = false;
      /** @param {CloseAnswer | null} a */
      const finish = (a) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        ipcMain.removeListener("edexo:close-ask-shown", onShown);
        ipcMain.removeListener("edexo:close-ask-answer", onAnswer);
        win.removeListener?.("closed", onGone);
        resolve(a);
      };
      /** @param {{ sender: unknown }} e @param {unknown} v */
      const onShown = (e, v) => {
        if (e.sender === wc && /** @type {{ id?: unknown }} */ (v)?.id === id) shown = true;
      };
      /** @param {{ sender: unknown }} e @param {unknown} v */
      const onAnswer = (e, v) => {
        const a = /** @type {{ id?: unknown; response?: unknown; checkboxChecked?: unknown }} */ (v);
        if (e.sender !== wc || a?.id !== id) return;
        const r = typeof a.response === "number" && [0, 1, 2].includes(a.response) ? a.response : QUESTION.cancelId;
        finish({ response: r, checkboxChecked: a.checkboxChecked === true });
      };
      const onGone = () => finish({ response: QUESTION.cancelId, checkboxChecked: false });
      const timer = setTimeout(() => {
        if (!shown) finish(null);
      }, ackMs);
      ipcMain.on("edexo:close-ask-shown", onShown);
      ipcMain.on("edexo:close-ask-answer", onAnswer);
      win.once?.("closed", onGone);
      try {
        if (win.isDestroyed() || wc.isDestroyed()) return finish(null);
        wc.send("edexo:close-ask", { id, ...QUESTION });
      } catch {
        finish(null);
      }
    });
}

/**
 * @param {{
 *   askInPage?: (win: import("electron").BrowserWindow) => Promise<CloseAnswer | null>,
 *   dialog: Pick<import("electron").Dialog, "showMessageBox">,
 *   readChoice: () => CloseAppChoice,
 *   saveChoice: (c: CloseAppChoice) => void,
 *   isQuitting: () => boolean,
 *   quitAll: () => void,
 * }} deps
 */
function createCloseAsk({ askInPage, dialog, readChoice, saveChoice, isQuitting, quitAll }) {
  /** The page's EDEXO dialog, else the system's box. @param {import("electron").BrowserWindow} win @returns {Promise<CloseAnswer>} */
  const ask = async (win) => {
    const inPage = askInPage ? await askInPage(win).catch(() => null) : null;
    if (inPage) return inPage;
    return dialog.showMessageBox(win, { type: "question", noLink: true, checkboxChecked: false, ...QUESTION });
  };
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
      void ask(/** @type {import("electron").BrowserWindow} */ (win))
        .then(({ response, checkboxChecked }) => {
          asking = false;
          if (response !== 0 && response !== 1) return;
          if (checkboxChecked) saveChoice(response === 0 ? "both" : "app");
          // "Close both": the quit closes the window (isQuitting); if it is called off (the backup hold's "Keep the app
          // open") the window stays and the next X asks again (review 2026-12-04).
          if (response === 0) return quitAll();
          decided = true;
          if (!win.isDestroyed()) win.close();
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

module.exports = { createCloseAsk, createPageAsk, closeAppChoiceOf, QUESTION };
