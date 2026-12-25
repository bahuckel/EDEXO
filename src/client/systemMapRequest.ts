/**
 * Open a system in the System map from the galaxy map. The System map shows the system the app is
 * viewing, so the server is told first; its bodies are fetched when the journals lack them (EDEXO-API, else Spansh).
 */
import { jsonOrThrow, sendJson } from "./http";
import { IS_DETACHED, openScreen, TAB_APP, TAB_BRIDGE } from "./tabs/tabStore";

/** The app shows this system from now on (as its cards and System map do for a system picked anywhere). */
export async function viewSystem(system: { name: string; addr: string }): Promise<void> {
  await sendJson("/api/ui/view-system", { systemAddress: Number(system.addr), starSystem: system.name }).then(jsonOrThrow);
}

export async function openInSystemMap(system: { name: string; addr: string }): Promise<void> {
  await viewSystem(system);
  const alone = new URLSearchParams(window.location.search).get("screen") === "galaxy";
  // Colonize has no System map, and neither a window a tab was dragged into nor the map's own has the app behind it.
  if (TAB_BRIDGE && (TAB_APP !== "compare" || IS_DETACHED || alone)) return void TAB_BRIDGE.showInMain?.("systemMap");
  openScreen("systemMap");
  // In a browser the map's own page becomes the app, open on that tab.
  if (alone) window.location.assign("/");
}
