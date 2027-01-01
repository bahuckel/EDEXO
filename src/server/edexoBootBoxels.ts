/*
  The start's boxel and neutron-route wiring (edexoBootstrap.ts startEdexo, 1.4.4 refactor; moved unchanged, same
  order): the saved boxels, the clipboard writer, the boxel run, the neutron route being flown and what replans it.
*/
import path from "node:path";
import { spawn } from "node:child_process";
import { plottedSystems } from "./navRouteLog.js";
import { resolveCommanderDataDir } from "./paths.js";
import { createBoxelRun } from "./boxelRun.js";
import { unnamedNumbersIn } from "./boxelPositions.js";
import { createSavedBoxels } from "./savedBoxels.js";
import { createNeutronLive, neutronLiveLogger } from "./neutronLive.js";
import { catchUpWithJournals, createNeutronReplanner } from "./neutronReplan.js";
import { createNeutronFuelWatch, storeFuel } from "./neutronFuelWatch.js";
import { createJumpGuard } from "./neutronJumpGuard.js";
import { chargedReachLy, driveLaw, neutronShip } from "./neutronShip.js";
import { carrierHereOf, createCarrierRouteFollow } from "./carrierRouteFollow.js";
import type { BootContext } from "./edexoBootContext.js";

export function createBoxelAndNeutron(ctx: BootContext): void {
  const { store } = ctx;
  const savedBoxels = createSavedBoxels({
    filePath: path.join(resolveCommanderDataDir(), "edexo-boxels.json"),
    visitedAt: (addr) => store.systemVisitedAt.get(addr) ?? null,
    unnamed: unnamedNumbersIn,
    // A boxel run takes the clipboard over from a neutron route being flown (plan 8.5).
    onRun: (id) => {
      if (id && neutronLive.active()) {
        neutronLive.stop("a boxel run started (one owner of the clipboard)");
        neutronStopped();
      }
      // Over, by the key, in the Boxels screen or with its last jump: the HUD's "Copied … · boxel run" goes with it.
      if (!id && store.boxelCopied?.source !== "neutron") store.boxelCopied = null;
      store.boxelsRevision++;
      queueMicrotask(() => ctx.push());
    },
  });
  ctx.savedBoxels = savedBoxels;
  /*
    Boxel scanning (owner, 2026-10-06, after EDJP's routing mode; server/boxelRun.ts): the next system to
    fly goes to the clipboard after each jump, and key binds start / finish a run and step through the
    boxel. The desktop app writes the clipboard (it subscribes); without it, on Windows, `clip` does.
  */
  const boxelNextListeners = new Set<(name: string) => void>();
  ctx.boxelNextListeners = boxelNextListeners;
  const deliverToClipboard = (name: string, source: "boxel" | "neutron" = "boxel"): void => {
    // The HUD's next-jump card says what is on the clipboard: a key press in the game shows nothing else.
    store.boxelCopied = {
      name,
      at: new Date().toISOString(),
      run: source === "boxel" && savedBoxels.runId() != null,
      source,
    };
    store.boxelsRevision++;
    queueMicrotask(() => ctx.push());
    if (boxelNextListeners.size) {
      for (const cb of boxelNextListeners) cb(name);
      return;
    }
    if (process.platform !== "win32") return;
    try {
      const clip = spawn("clip", [], { windowsHide: true, stdio: ["pipe", "ignore", "ignore"] });
      clip.on("error", () => {});
      clip.stdin.end(name);
    } catch {
      /* no clipboard: nothing to do */
    }
  };
  ctx.boxelRun = createBoxelRun({
    saved: savedBoxels,
    visited: () => store.visitedSystems.entries(),
    sightings: () => [...plottedSystems(), ...store.targetedSystems.values()],
    currentSystem: () => store.currentSystem,
    deliver: deliverToClipboard,
    here: () => (store.commanderPos ? [store.commanderPos.x, store.commanderPos.y, store.commanderPos.z] : null),
  });
  /*
    A neutron route being flown (plan 8.5, server/neutronLive.ts): its next stop goes to the clipboard after each
    jump onto a stop, the same way; starting one ends the boxel run.
  */
  const neutronLive = createNeutronLive({
    filePath: path.join(resolveCommanderDataDir(), "edexo-neutron-live.json"),
    deliver: (name) => deliverToClipboard(name, "neutron"),
    onStart: () => void (savedBoxels.runId() && savedBoxels.setRun(null)),
    onDone: () => neutronStopped(),
    carrierHere: () => carrierHereOf(store),
    log: neutronLiveLogger(path.join(resolveCommanderDataDir(), "edexo-neutron-live.log")),
  });
  ctx.neutronLive = neutronLive;
  const shipHere = () => ({ name: store.currentSystem ?? null, pos: store.commanderPos ?? null });
  ctx.shipHere = shipHere;
  /** Stopped: the HUD's "Copied … · neutron route" line goes with it (owner, 2026-10-13: it stayed). */
  const neutronStopped = (): void => {
    if (store.boxelCopied?.source === "neutron") store.boxelCopied = null;
    store.boxelsRevision++;
    ctx.push();
  };
  ctx.neutronStopped = neutronStopped;
  /* Off the route: planned again from where the ship is (server/neutronReplan.ts). */
  const neutronReplanner = createNeutronReplanner({ store, neutronLive, push: () => ctx.push(), shipHere });
  ctx.neutronReplanner = neutronReplanner;
  catchUpWithJournals({ neutronLive, replanner: neutronReplanner, shipHere });
  /* More or less fuel than the plan had: planned again from here too (plan 1.3.4 S-9, server/neutronFuelWatch.ts). */
  const fuelReplan = (why: string, fuelT: number) => void neutronReplanner.replan({ why, fuelT });
  // A Spansh carrier route follows his carrier's arrivals instead of the ship's jumps (plan 1.3.6).
  ctx.carrierFollow = createCarrierRouteFollow({ store, neutronLive, push: () => ctx.push() });
  ctx.neutronFuelWatch = createNeutronFuelWatch(
    { neutronLive, shipHere, fuel: () => storeFuel(store), chargedReachLy: (t) => chargedReachLy(store, neutronLive.remaining()?.boost, t) },
    fuelReplan,
  );
  /* No jump out of reach (owner, 2026-11-30): the route held to the ship's range and the game's plot (neutronJumpGuard.ts). */
  ctx.neutronJumpGuard = createJumpGuard({
    neutronLive,
    replanner: neutronReplanner,
    shipHere,
    currentAddress: () => store.currentSystemAddress ?? null,
    shipRangeLy: () => neutronShip(store).rangeLy,
    exactRange: () => driveLaw(store) != null,
    navRoute: () => store.liveNavRoute,
  });
}
