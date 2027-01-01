// @ts-check
/*
  The launcher's page script (launcher.html), built by Vite since 1.3.1 (discuss item 19): minified, cached for a year
  under its hashed name, and able to import what the app shares (the HUD section list, the HUD's colours). It was one
  3,700-line script in public/; each part is now a module, and this runs them in the order the old script did.
*/
import { start as networkStart } from "./network.js";
import { start as updateStart } from "./update.js";
import { start as whatsNewStart } from "./whatsNew.js";
import { start as optionsStart } from "./options.js";
import { start as keybindsStart } from "./keybinds.js";
import { start as commandersStart } from "./commanders.js";
import { start as openUiStart } from "./openUi.js";
import { start as exomasteryStart } from "./exomastery.js";
import { start as hudOverlaysStart } from "./hudOverlays.js";
import { start as liveStripStart } from "./liveStrip.js";
import { start as hudSettingsStart } from "./hudSettings.js";
import { start as hudCockpitLookStart } from "./hudCockpitLook.js";
import { start as hudCockpitTabStart } from "./hudCockpitTab.js";
import { start as hudSettingsFileStart } from "./hudSettingsFile.js";
import { start as hudReadNowStart } from "./hudReadNow.js";
import { start as hudProfilesStart } from "./hudProfiles.js";
import { start as hudDllInstallStart } from "./hudDllInstall.js";
import { start as gameHudColourStart } from "./gameHudColour.js";
import { start as gameSettingsStart } from "./gameSettings.js";
import { start as screenshotsStart } from "./screenshots.js";
import { start as backupStart } from "./backup.js";
import { start as dataImportStart } from "./dataImport.js";
import { start as linuxSetupStart } from "./linuxSetup.js";
import { start as trayGraphicsStart } from "./trayGraphics.js";
import { start as wizardStart } from "./wizard.js";
import { start as settingsStart } from "./settings.js";
import { connectWs, loopPoll } from "./status.js";
import { applyUiFont } from "../uiFont";
import { applyMotion } from "../motionCore";
import { installPressFx } from "../ui/pressFx";

// The interface font chosen in the app's Options (Classic or EDEXO).
applyUiFont();
// The app's motion level and effects (Options › Look › Motion): the button press here too.
applyMotion();
installPressFx();
networkStart();
updateStart();
settingsStart();
whatsNewStart();
optionsStart();
keybindsStart();
commandersStart();
openUiStart();
exomasteryStart();
hudOverlaysStart();
liveStripStart();
hudSettingsStart();
hudCockpitTabStart();
hudDllInstallStart();
gameHudColourStart();
gameSettingsStart();
screenshotsStart();
hudCockpitLookStart();
hudReadNowStart();
hudSettingsFileStart();
hudProfilesStart();
backupStart();
dataImportStart();
linuxSetupStart();
trayGraphicsStart();
wizardStart();

connectWs();
loopPoll();

// The logo hides itself when the icon cannot load (was an inline onerror, which the CSP forbids).
(function () {
  var found = /** @type {HTMLImageElement | null} */ (document.querySelector("img.logo"));
  if (!found) return;
  const logo = found;
  var hide = function () {
    logo.style.display = "none";
  };
  if (logo.complete && logo.naturalWidth === 0) hide();
  else logo.addEventListener("error", hide);
})();
