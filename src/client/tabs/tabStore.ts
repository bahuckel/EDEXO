/**
 * Tab view (owner, 2026-10-06): "a custom title bar with tabs for Galaxy map, Boxels and the rest of the
 * menu items, instead of them being a pop-up on top of the main app". An option, on by default, in the
 * desktop app and in the browser; off, every screen opens as it always did.
 *
 * The big screens become tabs beside a pinned Main tab; one tab per screen (opening one that is open
 * goes to it). The header still owns each screen and its data — it renders it into its tab's pane
 * (TabSlot, a portal), so a tab is the same component as the pop-up, laid out to fill the pane.
 *
 * A small external store (useSyncExternalStore), remembered in localStorage: the switch, the open tabs
 * and the one in front come back after a restart.
 *
 * In the desktop app a tab can be dragged out into a window of its own and back (stage 3,
 * electron/tabWindows.cjs). Each window keeps its own tabs (`?tabwin=<key>`: a detached window, no Main
 * tab); the main process tells every window which tabs the others hold, so opening a screen that lives
 * in another window brings that window forward instead.
 */
import { useSyncExternalStore } from "react";
import { motionLevel } from "../motion";
import { flushSync } from "react-dom";
import { isThisPc } from "../thisPc";

export type TabKind =
  | "galaxy"
  | "systemMap"
  | "scanRoute"
  | "boxels"
  | "myExo"
  | "encyclopedia"
  | "achievements"
  | "stats"
  | "bookmarks"
  | "poi"
  | "carriers"
  | "backlog"
  | "session"
  | "engineering"
  | "eddn"
  | "photoPlants"
  | "browser";

/**
 * The EDEXO browser (plan 9): only in the desktop app, whose main process runs it (electron/browserTabs.cjs). Not
 * in the app opened in a system browser, on a phone over LAN or in the Linux browser build: they have a browser.
 */
export const BROWSER_AVAILABLE =
  typeof window !== "undefined" &&
  typeof (window as unknown as { edexoElectron?: { browser?: unknown } }).edexoElectron?.browser === "object";

/** The screens that become tabs, in the order the "+" menu lists them. */
export const TAB_SCREENS: readonly { kind: TabKind; label: string }[] = [
  { kind: "galaxy", label: "Galaxy map" },
  // Owner, 2026-10-09: the system map opens in a tab of its own.
  { kind: "systemMap", label: "System map" },
  // Owner, 2026-10-30 (plan 1.3.3 R-4): the route's systems from above, the shortest way over the bodies worth it.
  { kind: "scanRoute", label: "Scan route" },
  { kind: "boxels", label: "Boxels" },
  { kind: "myExo", label: "My discoveries" },
  { kind: "encyclopedia", label: "Encyclopedia" },
  { kind: "achievements", label: "Achievements" },
  { kind: "stats", label: "Statistics" },
  { kind: "bookmarks", label: "Bookmarks" },
  { kind: "poi", label: "Points of interest" },
  { kind: "carriers", label: "Carriers & Stations" },
  { kind: "backlog", label: "Unfinished business" },
  { kind: "session", label: "Session log" },
  // Owner, 2026-12-12 (1.4.7): engineering, synthesis, materials and on-foot gear in one tab.
  { kind: "engineering", label: "Engineering" },
  { kind: "eddn", label: "EDDN watch" },
  // The owner's build only (screenFitsHere): the plants that still need a photo.
  { kind: "photoPlants", label: "Plants to photograph" },
  ...(BROWSER_AVAILABLE ? [{ kind: "browser" as const, label: "Browser" }] : []),
];

const KINDS = new Set<string>(TAB_SCREENS.map((s) => s.kind));
const isKind = (v: unknown): v is TabKind => typeof v === "string" && KINDS.has(v);

export type TabFront = TabKind | "main";

export interface TabState {
  /** Tab view switched on (the option; default on). */
  on: boolean;
  /** Open screen tabs, left to right (Main is always first and not in this list). */
  tabs: readonly TabKind[];
  active: TabFront;
}

const LS_ON = "edexo.tabView";

const params = typeof location !== "undefined" ? new URLSearchParams(location.search) : new URLSearchParams();
/**
 * Which app this page is (1.3.0, owner 2026-10-22): Compare and Colonize are two apps on one shell, Trader the third
 * (plan-1.4.8 item 21). Each keeps its own open tabs; only Compare's join the desktop app's window registry (drag a tab
 * out, focus it elsewhere).
 */
const SCREEN_APP = params.get("screen");
export const TAB_APP: "compare" | "colonize" | "trader" =
  SCREEN_APP === "colonize" ? "colonize" : SCREEN_APP === "trader" ? "trader" : "compare";
/** The home tab's label: the app's own main screen. */
export const HOME_TAB_LABEL = TAB_APP === "colonize" ? "Colonize" : TAB_APP === "trader" ? "Trader" : "Compare";
/** A window a tab was dragged out into (`?tabwin=`): no home tab, and it closes with its last tab. */
export const IS_DETACHED = params.has("tabwin");
/** This window's key in the desktop app's registry: "main" (Compare), "colonize", or the detached window's. */
export const WINDOW_KEY = params.get("tabwin") ?? (TAB_APP === "compare" ? "main" : TAB_APP);
const LS_TABS_BASE = TAB_APP === "compare" ? "edexo.tabs" : `edexo.${TAB_APP}.tabs`;
const LS_TABS = IS_DETACHED ? `${LS_TABS_BASE}.${WINDOW_KEY}` : LS_TABS_BASE;
/*
  The streamer view (`?view=stream`) shows the home screen only, with no tab strip (owner, 2026-10-27: it took the
  streamer's open tabs from the settings mirror, and every tab on top could be clicked).
*/
const STREAMER = params.get("view") === "stream";

interface TabBridge {
  report(tabs: readonly string[]): void;
  registry(): Promise<Record<string, string[]>>;
  focus(kind: string): Promise<boolean>;
  showInMain?(front: string): Promise<boolean>;
  detach(req: { kind: string; x: number; y: number }): Promise<boolean>;
  moved(req: { kind: string; from: string }): void;
  windowEmpty(): void;
  dragging(on: boolean): void;
  on(
    cb: (
      m:
        | { type: "registry"; registry: Record<string, string[]> }
        | { type: "remove" | "activate" | "show"; kind: string }
        | { type: "dragging"; on: boolean },
    ) => void,
  ): () => void;
}
/** The desktop app's window bridge (electron/preload.cjs `tabs`); null in a browser. Compare's and Colonize's windows. */
export const TAB_BRIDGE: TabBridge | null =
  typeof window !== "undefined"
    ? ((window as unknown as { edexoElectron?: { tabs?: TabBridge } }).edexoElectron?.tabs ?? null)
    : null;

/**
 * Screens this window can show: Colonize has no system map (it follows Compare's chosen body) nor scan route; the
 * EDDN watch only on the PC (owner 2026-12-01: "Do not show on phone").
 */
export function screenFitsHere(kind: TabKind): boolean {
  if (kind === "photoPlants") return ownerTools && isThisPc();
  if (kind === "eddn" && !isThisPc()) return false;
  return TAB_APP === "compare" || (kind !== "systemMap" && kind !== "scanRoute");
}
/** The owner's own build (the snapshot's `ownerTools`); a public build never says so. */
let ownerTools = false;
/** Called by the header with every snapshot: opens his screens to the menus, or closes one left open by his build. */
export function setOwnerTools(on: boolean): void {
  ownerTools = on;
  if (!on && state.tabs.includes("photoPlants")) tabStore.close("photoPlants");
}
/** Which tabs every other window holds (from the main process). */
let elsewhere: Record<string, string[]> = {};

function read(): TabState {
  if (STREAMER) return { on: false, tabs: [], active: "main" };
  let on = true;
  let tabs: TabKind[] = [];
  let active: TabFront = "main";
  try {
    const v = localStorage.getItem(LS_ON);
    if (v === "0") on = false;
    const raw = JSON.parse(localStorage.getItem(LS_TABS) ?? "null") as {
      tabs?: unknown;
      active?: unknown;
    } | null;
    if (raw && Array.isArray(raw.tabs)) tabs = [...new Set(raw.tabs.filter(isKind))];
    // A window just made for a dragged-out tab.
    const first = params.get("open");
    if (IS_DETACHED && !tabs.length && isKind(first)) {
      tabs = [first];
      active = first;
    }
    if (raw && (raw.active === "main" || (isKind(raw.active) && tabs.includes(raw.active))))
      active = raw.active;
  } catch {
    /* private window, blocked storage: the defaults */
  }
  if (IS_DETACHED && active === "main") active = tabs[0] ?? "main";
  return { on, tabs, active };
}

let state: TabState = read();
const panes = new Map<TabKind, HTMLElement>();
const listeners = new Set<() => void>();

/*
  A tab switch as a short crossfade (plan 3.5, View Transitions; owner, 2026-10-15: "Go"): the screen going and the one
  coming are captured and blended over 140 ms (tabs.css), the switch itself flushed inside the transition so the new
  screen is what it captures. Not when the commander asked for less motion, nor where the browser has no
  startViewTransition (tests, an older WebView): there the switch is instant, as before.
*/
function switchesFront(next: TabState): boolean {
  if (next.active === state.active || typeof document === "undefined") return false;
  const d = document as Document & { startViewTransition?: (cb: () => void) => unknown };
  if (typeof d.startViewTransition !== "function") return false;
  // Options › Look › Motion (motion.ts): a fade at Reduced too, nothing at Off.
  return motionLevel() !== "off";
}

function emit(next: TabState): void {
  // The state moves at once (callers read it straight after a switch); only the screens' re-render is in the fade.
  const fade = switchesFront(next);
  commit(next);
  if (fade) {
    const d = document as Document & { startViewTransition: (cb: () => void) => unknown };
    d.startViewTransition(() => flushSync(notify));
  } else notify();
}

function notify(): void {
  for (const l of listeners) l();
}

function commit(next: TabState): void {
  const tabsChanged = next.tabs !== state.tabs;
  state = next;
  try {
    localStorage.setItem(LS_ON, next.on ? "1" : "0");
    localStorage.setItem(LS_TABS, JSON.stringify({ tabs: next.tabs, active: next.active }));
  } catch {
    /* kept for this session */
  }
  if (tabsChanged) TAB_BRIDGE?.report(next.tabs);
  // A detached window with nothing left in it closes.
  if (IS_DETACHED && !next.tabs.length) TAB_BRIDGE?.windowEmpty();
}

/** The window holding `kind` when it is not this one. */
export const heldElsewhere = (kind: TabKind): boolean =>
  Object.entries(elsewhere).some(([k, tabs]) => k !== WINDOW_KEY && tabs.includes(kind));

function subscribe(l: () => void): () => void {
  listeners.add(l);
  return () => listeners.delete(l);
}

export const tabStore = {
  get: (): TabState => state,
  subscribe,
  setOn(on: boolean): void {
    if (on !== state.on) emit({ ...state, on, active: on ? state.active : "main" });
  },
  /**
   * Opens the screen's tab (or goes to it when it is open) and brings it to the front. One tab per screen
   * across windows: when another window holds it, that window comes forward instead.
   */
  open(kind: TabKind): void {
    if (!state.tabs.includes(kind) && TAB_BRIDGE && heldElsewhere(kind)) {
      void TAB_BRIDGE.focus(kind).then((found) => {
        if (!found) tabStore.adopt(kind);
      });
      return;
    }
    tabStore.adopt(kind);
  },
  /** Takes a tab into this window (opened here, or dropped here from another window). */
  adopt(kind: TabKind): void {
    emit({ ...state, tabs: state.tabs.includes(kind) ? state.tabs : [...state.tabs, kind], active: kind });
  },
  /** Closes the tab; the one to its left (or Main) comes to the front if it was in front. */
  close(kind: TabKind): void {
    const i = state.tabs.indexOf(kind);
    if (i < 0) return;
    const tabs = state.tabs.filter((k) => k !== kind);
    const active = state.active === kind ? (tabs[i - 1] ?? tabs[i] ?? "main") : state.active;
    emit({ ...state, tabs, active });
  },
  /** Drags a tab out of this window into a new one at the drop point (desktop app). */
  detach(kind: TabKind, x: number, y: number): void {
    void TAB_BRIDGE?.detach({ kind, x, y });
  },
  /** A tab dropped here from another window: take it, and tell the window it came from. */
  receive(kind: TabKind, from: string): void {
    // A screen this window cannot show stays where it was (the window it came from is not told it moved).
    if (from === WINDOW_KEY || !screenFitsHere(kind)) return;
    tabStore.adopt(kind);
    TAB_BRIDGE?.moved({ kind, from });
  },
  activate(front: TabFront): void {
    if ((front === "main" && !IS_DETACHED) || (front !== "main" && state.tabs.includes(front)))
      emit({ ...state, active: front });
  },
  /** Moves a tab to a new place in the strip (drag within the strip). */
  move(kind: TabKind, toIndex: number): void {
    const tabs = state.tabs.filter((k) => k !== kind);
    if (tabs.length === state.tabs.length) return;
    tabs.splice(Math.max(0, Math.min(tabs.length, toIndex)), 0, kind);
    emit({ ...state, tabs });
  },
  /** The DOM node a tab's screen is rendered into (TabHost registers them; TabSlot portals there). */
  pane: (kind: TabKind): HTMLElement | null => panes.get(kind) ?? null,
  setPane(kind: TabKind, el: HTMLElement | null): void {
    if ((panes.get(kind) ?? null) === el) return;
    if (el) panes.set(kind, el);
    else panes.delete(kind);
    // A new snapshot object, so useSyncExternalStore re-renders the TabSlot waiting for this pane.
    state = { ...state };
    for (const l of listeners) l();
  },
  /** Tests only. */
  resetForTests(next?: Partial<TabState>): void {
    panes.clear();
    state = { on: true, tabs: [], active: "main", ...next };
    for (const l of listeners) l();
  },
};

/** Tab view off: a screen asked for from outside its own menu (TabHost's useScreenOpen opens its pop-up). */
export const OPEN_SCREEN_EVENT = "edexo:open-screen";
/** Opens a screen as this window shows them: its tab, or with Tab view off its pop-up. */
export function openScreen(kind: TabKind): void {
  if (state.on) tabStore.open(kind);
  else window.dispatchEvent(new CustomEvent(OPEN_SCREEN_EVENT, { detail: kind }));
}

// The main process tells this window what the others hold, and hands over or takes away its tabs.
if (TAB_BRIDGE) {
  TAB_BRIDGE.on((m) => {
    if (m.type === "registry") elsewhere = m.registry;
    else if (m.type === "remove" && isKind(m.kind)) tabStore.close(m.kind);
    else if (m.type === "activate" && isKind(m.kind)) tabStore.activate(m.kind);
    // Another window picked a system to show here: Main, or a screen opened for it.
    else if (m.type === "show") {
      if (m.kind === "main") tabStore.activate("main");
      else if (isKind(m.kind)) openScreen(m.kind);
    }
    // A tab dragged in any window: the strip stops being the window's drag handle until it ends.
    else if (m.type === "dragging") document.documentElement.classList.toggle("tab-dragging", m.on);
  });
  void TAB_BRIDGE.registry().then((r) => (elsewhere = r ?? {}));
  TAB_BRIDGE.report(state.tabs);
}

/** The tab store's state, re-rendering on every change. */
export function useTabState(): TabState {
  return useSyncExternalStore(tabStore.subscribe, tabStore.get, tabStore.get);
}

/**
 * One value from the tab store, re-rendering only when it changes (owner, 2026-10-09: the first tab
 * switch after a start was slow). The header holds every screen, so with the whole state it and all
 * of them rendered again on each switch; a screen only needs to know whether it is open and where.
 * `select` must return a primitive or a stable reference.
 */
export function useTabSelector<T>(select: (s: TabState) => T): T {
  const get = () => select(tabStore.get());
  return useSyncExternalStore(tabStore.subscribe, get, get);
}

/**
 * A screen showed a system in the app (My discoveries, Bookmarks, Boxels, the galaxy map; owner 2026-11-05: "it should
 * stay after a system is clicked, and it should take you to the COMPARE tab"). With Tab view the screen stays open and
 * the app's Main tab comes to the front; in Colonize, Compare's system map opens on it (Colonize has neither); a
 * detached window brings the app window forward. With Tab view off the pop-up closes (`closePopup`), as it always did.
 */
export function showPickedSystem(closePopup?: () => void): void {
  if (!state.on) closePopup?.();
  if (TAB_APP !== "compare") void TAB_BRIDGE?.showInMain?.("systemMap");
  else if (IS_DETACHED) void TAB_BRIDGE?.showInMain?.("main");
  else if (state.on) tabStore.activate("main");
}
