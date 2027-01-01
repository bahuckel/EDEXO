"use strict";

const { existsSync, mkdirSync, readFileSync, writeFileSync } = require("node:fs");
const path = require("node:path");

/**
 * The Linux AppImage's AppStream file (packaging/linux/*.metainfo.xml.in) with this build's version and date, written
 * under /build/ for `linux.extraFiles`. electron-builder copies the app folder to the AppDir's root, so the file
 * lands at usr/share/metainfo/ where the AppImage catalog and software centres read it (screenshot, description).
 */
function linuxMetainfo() {
  const id = "com.bahuckel.edexo";
  const version = JSON.parse(readFileSync(path.join(__dirname, "package.json"), "utf8")).version;
  const date = new Date().toISOString().slice(0, 10);
  const xml = readFileSync(path.join(__dirname, "packaging", "linux", `${id}.metainfo.xml.in`), "utf8")
    .replaceAll("@VERSION@", version)
    .replaceAll("@DATE@", date);
  const out = path.join(__dirname, "build", "linux", `${id}.metainfo.xml`);
  mkdirSync(path.dirname(out), { recursive: true });
  writeFileSync(out, xml);
  return { from: out, to: `usr/share/metainfo/${id}.metainfo.xml` };
}

/** Dev-only PFX from scripts/create-self-signed-codesign-cert.ps1 — gitignored under /build/. */
const defaultSelfPfxPath = path.resolve(__dirname, "build", "self-signed-codesign.pfx");

const explicitPfx = process.env.BAHUCKEL_CODESIGN_PFX || process.env.CSC_LINK || "";
const pfx = explicitPfx
  ? path.resolve(explicitPfx)
  : existsSync(defaultSelfPfxPath)
    ? defaultSelfPfxPath
    : "";

const pfxPassword =
  process.env.BAHUCKEL_CODESIGN_PASSWORD ||
  process.env.CSC_KEY_PASSWORD ||
  process.env.EDEXO_SELFSIGN_PASSWORD ||
  "";

/** Opt-in so `npm run dist:win` stays fast; use `npm run dist:win:signed` or set EDEXO_WIN_CODESIGN=1. */
const winCodesign = process.env.EDEXO_WIN_CODESIGN === "1";

const usePfx = Boolean(winCodesign && pfx && existsSync(pfx) && pfxPassword.length > 0);
const isSelfSignedDevPfx = usePfx && path.resolve(pfx) === defaultSelfPfxPath;

if (winCodesign && !usePfx) {
  console.warn(
    "[electron-builder] EDEXO_WIN_CODESIGN=1 but Authenticode is not configured: need a .pfx " +
      "(build/self-signed-codesign.pfx or BAHUCKEL_CODESIGN_PFX / CSC_LINK) and " +
      "EDEXO_SELFSIGN_PASSWORD / CSC_KEY_PASSWORD / BAHUCKEL_CODESIGN_PASSWORD.",
  );
}

const copyright = process.env.EDEXO_COPYRIGHT || "Copyright © Bahuckel — EDEXO";

const win = {
  target: [{ target: "portable", arch: ["x64"] }],
  icon: "build/icon.ico",
  // The HUD's foreground watcher (native/src/fgwatch.rs, 1.3.1; scripts/build-native.mjs builds it): Windows only.
  /*
    The cockpit HUD's DLL (native/edexo-hud, plan-1.4.8 item 17): the launcher's d3d11 tab installs it into the game
    folder (src/server/hudDllInstall.ts looks for it here, beside app.cjs). scripts/build-native.mjs builds it.
  */
  extraResources: [
    { from: "build/native/edexo-fgwatch.exe", to: "edexo/edexo-fgwatch.exe" },
    // Presses the game's screenshot key for EDEXO's "Take a screenshot" bind (plan-1.4.8 item 14).
    { from: "build/native/edexo-sendkey.exe", to: "edexo/edexo-sendkey.exe" },
    { from: "build/native/edexo-hud/edexo_hud.dll", to: "edexo/edexo_hud.dll" },
  ],
};

if (usePfx) {
  /** electron-builder 26+: signing fields belong under `win.signtoolOptions`, not on `win` directly. */
  const signtoolOptions = {
    certificateFile: pfx,
    certificatePassword: pfxPassword,
    signingHashAlgorithms: ["sha256"],
    publisherName: process.env.BAHUCKEL_PUBLISHER_NAME || "Bahuckel",
    /** Runs after rcedit edits, right before signtool (afterPack is too early). See scripts/electron-pre-sign-delay.cjs */
    sign: path.resolve(__dirname, "scripts", "electron-pre-sign-delay.cjs"),
  };
  /** Public TSAs often reject or flake on self-signed chains — skip for the default dev PFX only. */
  const skipTs =
    isSelfSignedDevPfx ||
    process.env.EDEXO_SELFSIGN_NO_TIMESTAMP === "1" ||
    process.env.EDEXO_SELFSIGN_WITH_TIMESTAMP === "0";
  if (!skipTs) {
    signtoolOptions.timeStampServer = process.env.BAHUCKEL_TIMESTAMP_URL || "http://timestamp.digicert.com";
  }
  win.signtoolOptions = signtoolOptions;
}

/** @type {import('electron-builder').Configuration} */
module.exports = {
  appId: "com.edexo.compare",
  productName: "EDExoCompare",
  copyright,
  /*
    The AppImage's runtime (owner 2026-12-13 "Yes, test it"; AppImage catalog PR 11415 warned about the old one):
    toolset 1.0.3 = the AppImage project's static type2-runtime, so new distros without libfuse2 start it. Tested in
    WSL: builds, mounts, hands over to Electron like the old runtime, docs/release/check-appimage.sh passes. Beta in
    electron-builder 26; Windows builds ignore it.
  */
  toolsets: { appimage: "1.0.3" },
  /*
    Electron fuses (review 2026-11-07 §7): the built exe ignores ELECTRON_RUN_AS_NODE, NODE_OPTIONS and --inspect, so
    it cannot be started as a bare Node or with a debugger attached by whatever runs it. Nothing here uses them: the
    server is a utility process, the diagnostic build profiles through the in-process inspector, NODE_COMPILE_CACHE is
    its own variable. Cookie encryption, asar-only loading and asar integrity are left as they are (the first would sign
    the browser's saved sessions out).
  */
  electronFuses: {
    runAsNode: false,
    enableNodeOptionsEnvironmentVariable: false,
    enableNodeCliInspectArguments: false,
  },
  directories: {
    output: "dist/electron-out",
    buildResources: "build",
  },
  /*
    `electron/diag.cjs` (the stall logger + boot CPU profile) goes into the diagnostic build only —
    `npm run dist:win:diag` sets EDEXO_DIAG=1. A public release must never carry it (owner,
    2026-09-25); `tests/electronBuilderConfig.test.ts` holds the default build to that.
  */
  files: [
    "electron/main.cjs",
    // Split out of main.cjs (1.3.1).
    "electron/appWindows.cjs",
    "electron/launcherIpc.cjs",
    "electron/quitFlow.cjs",
    "electron/closeAsk.cjs",
    "electron/preload.cjs",
    "electron/windowState.cjs",
    "electron/hudWindows.cjs",
    "electron/hudGeometry.cjs",
    "electron/hudWindowOptions.cjs",
    "electron/hudCockpit.cjs",
    "electron/hudSlotPlaces.cjs",
    "electron/hudPageSize.cjs",
    "electron/gameHudLight.cjs",
    // Loaded into the cockpit's pages by hudCockpit.cjs, not required: list it by hand.
    "electron/cockpitPreload.cjs",
    "electron/aimWindow.cjs",
    "electron/hudHost.cjs",
    "electron/tray.cjs",
    "electron/childWindows.cjs",
    "electron/foregroundWatch.cjs",
    // Forked as a utility process by foregroundWatch.cjs (2026-10-19), not required: list it by hand.
    "electron/foregroundHost.cjs",
    "electron/windowGuards.cjs",
    "electron/keybinds.cjs",
    "electron/keyHold.cjs",
    "electron/screenshots.cjs",
    "electron/tabWindows.cjs",
    // The EDEXO browser (plan 9).
    "electron/browserTabs.cjs",
    "electron/browserTabPasswords.cjs",
    "electron/browserPageScripts.cjs",
    "electron/browserUrls.cjs",
    "electron/browserPrefs.cjs",
    "electron/browserPasswords.cjs",
    "electron/browserBlocker.cjs",
    "electron/updater.cjs",
    // The server's own process (2026-10-09): main.cjs starts app.cjs through it.
    "electron/serverChild.cjs",
    "electron/staticShell.cjs",
    // Settings carried to the new address after a port move (src/server/listenPort.ts).
    "electron/originCarry.cjs",
    "electron/gpuWarmup.cjs",
    "electron/atomicWrite.cjs",
    // Safe graphics mode (L1, Linux ticket 2026-10-23).
    "electron/gpuSafeMode.cjs",
    ...(process.env.EDEXO_DIAG === "1" ? ["electron/diag.cjs"] : []),
    "package.json",
  ],
  extraResources: [
    { from: "build/app.cjs", to: "edexo/app.cjs" },
    // The candidate search's worker thread (finderWorkerClient.ts looks for it beside app.cjs).
    { from: "build/finder-worker.cjs", to: "edexo/finder-worker.cjs" },
    // The thread that reads the game's HUD through the DLL (hudRead.ts looks for it there too).
    { from: "build/hud-read-worker.cjs", to: "edexo/hud-read-worker.cjs" },
    // The journals read again beside the running app after an update (journalRebuild.ts looks for it there too).
    { from: "build/journal-rebuild.cjs", to: "edexo/journal-rebuild.cjs" },
    // The EDEXO browser's blocking engine (plan 9.1): outside the asar, a worker thread loads it.
    { from: "build/browser-adblock.cjs", to: "edexo/browser-adblock.cjs" },
    { from: "dist/eb-staging/web", to: "web" },
    { from: "dist/eb-staging/data", to: "data" },
    { from: "public/edexo-icon.png", to: "edexo/icon.png" },
    /*
      The window icon, as an .ico rather than only the 1024px source.

      Windows asks a window for 16, 24, 32 and 48 pixel icons for the taskbar button, the alt-tab
      list and the title bar. `nativeImage` from a single 1024px PNG has to scale to each of those,
      and the result at 24px is a smudge that reads as a different -- older -- logo. The .ico built
      by `scripts/make-ico.mjs` carries drawn frames at every one of those sizes, from the same
      artwork, so Windows picks instead of resampling.
    */
    { from: "build/icon.ico", to: "edexo/icon.ico" },
    // The self-update swap (electron/updater.cjs): PowerShell cannot read a script inside the asar.
    { from: "electron/update-apply.ps1", to: "edexo/update-apply.ps1" },
    // sql.js's WebAssembly for the feeder database (in-app dump import); feederDb.ts `wasmPath`.
    { from: "node_modules/sql.js/dist/sql-wasm.wasm", to: "sql-wasm/sql-wasm.wasm" },
  ],
  /*
    Beside the exe (review 2026-11-10 E4): the licence, the notices, the data licence and the bundled libraries' own
    licences (build/THIRD-PARTY-LICENSES.txt, written by scripts/bundle.mjs). The build carried none of them.
  */
  extraFiles: [
    { from: "LICENSE", to: "LICENSE.txt" },
    { from: "NOTICE.md", to: "NOTICE.md" },
    { from: "data/LICENSE-DATA.txt", to: "LICENSE-DATA.txt" },
    { from: "build/THIRD-PARTY-LICENSES.txt", to: "THIRD-PARTY-LICENSES.txt" },
  ],
  win,
  /*
    Chromium's own menu and dialog texts in English only (owner, 2026-10-06): the app is English, and
    the other 54 locale packs were 47 MB of the install. Number and date formatting is ICU
    (icudtl.dat), not these packs.
  */
  electronLanguages: ["en-US"],
  /*
    Linux (owner, 2026-09-28; linux-plan-28092026 Phase B): an AppImage, built in WSL by
    scripts/dist-linux-appimage.mjs. `executableName` lower-case, as Linux expects; main.cjs runs it
    under XWayland so the HUD stack can be placed and kept on top.
  */
  linux: {
    target: [{ target: "AppImage", arch: ["x64"] }],
    category: "Game",
    icon: "public/edexo-icon.png",
    executableName: "edexo-compare",
    artifactName: "EDExoCompare-${version}-x86_64.${ext}",
    synopsis: "Exobiology companion for Elite Dangerous: journal-linked predictions and HUD overlays",
    desktop: { entry: { StartupWMClass: "EDExoCompare" } },
    extraFiles: [linuxMetainfo()],
  },
  portable: {
    artifactName: "${productName}.exe",
    unpackDirName: "EDExoPortable",
    // Shown while it unpacks (discuss item 16); made by scripts/make-splash.mjs before every Windows build.
    splashImage: "build/portable-splash.bmp",
  },
  npmRebuild: false,
};
