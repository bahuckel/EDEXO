/* global document, window, MutationObserver */
// @ts-check
"use strict";

/*
  The zoom of one cockpit page (hudCockpit.cjs). The slots' pages share a session, where Chromium keeps one zoom per
  site, so each page sets its own on its own frame: that one holds for this page alone, until it loads again. And where
  its radar's sweep is, passed on whenever the page says so (src/client/hud/cockpitSweep.ts). Nothing is put on the page
  for its scripts.
*/
const { ipcRenderer, webFrame } = require("electron");

const START = "--edexo-cockpit-zoom=";
const first = Number(process.argv.find((a) => a.startsWith(START))?.slice(START.length));
if (first > 0) webFrame.setZoomFactor(first);
ipcRenderer.on("cockpit-zoom", (_e, /** @type {number} */ zoom) => webFrame.setZoomFactor(zoom));

window.addEventListener("DOMContentLoaded", () => {
  const html = document.documentElement;
  const tell = () => ipcRenderer.send("cockpit-sweep", html.getAttribute("data-sweep"));
  new MutationObserver(tell).observe(html, { attributes: true, attributeFilter: ["data-sweep"] });
  tell(); // a page loaded anew: nothing yet
});
