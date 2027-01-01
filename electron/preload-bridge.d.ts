/**
 * What electron/preload.cjs exposes to the app's own pages as `window.edexoElectron` (absent in a browser tab, so
 * optional). Used by the launcher's scripts (tsconfig.launcher.json); the React pages keep their own narrow casts.
 * Answers the main process gives without a fixed shape are `BridgeAnswer` (any): the pages check each field they read.
 */

/** An answer or a message with no fixed shape: the page checks each field it reads. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type BridgeAnswer = any;

/** A HUD opened, toggled or pointed elsewhere (hudWindows.cjs requestHudOverlaySlot). */
interface EdexoHudOpenResult {
  opened: boolean;
  paths?: string[];
  error?: string;
}

/** `cb` with each message on a channel; the returned function stops it. */
type EdexoListen = (cb: (value: BridgeAnswer) => void) => () => void;

/** One HUD slot of the cockpit HUD (electron/hudCockpit.cjs CockpitSlot). */
interface CockpitHudSlot {
  /**
   * EDEXO's own key (the DLL skips keys it does not know); slot 1 empty = the open overlays' sections, another slot
   * empty = nothing to show
   */
  sections: string[];
  /** which game panels it is placed through, by their surface's shape at 4K (2048x1280) */
  surface: string;
  /** the rect, in that surface's units (place = panel: may go past 0..1) */
  x: number;
  y: number;
  width: number;
  /** the cut: the HUD never reaches past it */
  height: number;
  /**
   * the DLL's turn as the file has it (read only: written from `yaw` in 3D rotate, else 0; the plain DLL turn "works
   * way worse than the 3D swing and slant", owner 2026-12-15)
   */
  turn: number;
  /**
   * swing / slant: the Electron HUD's angle, drawn by the page itself (Elite Style); rotate: 3D rotate, the DLL turns
   * the picture in the cockpit (owner 2026-12-15), the page flat
   */
  tiltMode: "turn" | "slant" | "rotate";
  /** swing, degrees, -35..35 (theme.ts --hud-tilt) */
  tilt: number;
  /** slant, degrees, -15..15 (theme.ts --hud-slant) */
  slant: number;
  /** 3D rotate: the top edge toward you (+), degrees, -80..80 */
  pitch: number;
  /** 3D rotate: the right edge away from you (+), degrees, -80..80 (the DLL's turn) */
  yaw: number;
  /** 3D rotate: clockwise in its own plane (+), degrees, -180..180 */
  roll: number;
  /**
   * toward you (+) or back (-) along the panel's normal, in shares of the surface's width, -1..1 (owner 2026-12-15:
   * "closer or further without zooming"; a real object: closer looks bigger), every mode
   */
  depth: number;
  /** 0..2 */
  brightness: number;
  /** 0..1 */
  opacity: number;
  /**
   * a dark see-through backing behind the HUD, 0 (none) .. 1 (owner 2026-12-18: bright backgrounds made the d3d11 HUD
   * hard to read; "it's how the game does it"); on by default
   */
  shadow: number;
  /** drawn behind the game's own HUD, not over it (its own panels only: `place` panel, or slots on); off by default */
  behind: boolean;
  /** Kept and not shown (its eye in the launcher); counts with HUD slots on. There only where it is so. */
  hidden?: boolean;
}
/** The cockpit HUD's settings (electron/hudCockpit.cjs CockpitSettings). */
interface CockpitHudSettings {
  /** overlay = 1 and image = live */
  enabled: boolean;
  /** false: hidden by hand (Show / Hide, or its key); nothing else brings it back. The same in every profile. */
  shown: boolean;
  /** Slot 1 only; the other slots are always panels of their own. */
  place: "panel" | "texture";
  colour: "auto" | "linear" | "screen";
  /** HUD slots on: every slot drawn; off: slot 1 only. */
  slotMode: boolean;
  /** The slot with a green dotted outline (being edited), 1-based; 0 none. */
  edit: number;
  /** The DLL's gas giant scanner (native/edexo-hud/src/giants.h); works with the cockpit HUD off. */
  giants: boolean;
  /** Faded out while the game shows a panel, a map or a menu (Status.json GuiFocus); on by default. */
  hideFocus: boolean;
  /** Every slot as bright as the game's own HUD, which the DLL takes from the game as it draws it; off by default. */
  gameLight: boolean;
  /** Each slot shows its sections in the order they are listed (since 1.4.10; before, all by the one card order). */
  ownOrder: boolean;
  slots: CockpitHudSlot[];
  /** While a scanner's profile is in use: by slot, where the scanner shows it instead (slotsInScanner); null: as it is set. Never saved. */
  inScanner?: (Partial<CockpitHudSlot> | null)[];
  file?: string | null;
  fileFound?: boolean;
}

interface EdexoBridge {
  /** The app window with EDEXO's own title bar (main.cjs: no Windows caption). */
  customTitleBar: boolean;
  /** Tab view's windows (tabWindows.cjs). */
  tabs: {
    report(tabs: string[]): void;
    registry(): Promise<Record<string, string[]>>;
    focus(kind: string): Promise<boolean>;
    showInMain(front: string): Promise<boolean>;
    detach(req: { kind: string; x?: number; y?: number }): Promise<boolean>;
    moved(req: { from: string; kind: string }): void;
    windowEmpty(): void;
    dragging(on: boolean): void;
    on(cb: (event: BridgeAnswer) => void): () => void;
  };
  toggleHudOverlay(opts: { pathname: string; width?: number; height?: number }): Promise<EdexoHudOpenResult>;
  /** `quiet`: hidden HUDs stay hidden (a HUD profile that came with the ship). */
  setHudOverlay(opts: { pathname: string; width?: number; height?: number; quiet?: boolean }): Promise<EdexoHudOpenResult>;
  closeHudOverlay(opts: { pathname: string }): Promise<{ closed: boolean; paths?: string[] }>;
  /** Where the HUD stack sits, in what order, and its states (hudWindows.cjs `layout`). */
  getHudLayout(): Promise<BridgeAnswer>;
  setHudLayout(opts: Record<string, unknown>): Promise<BridgeAnswer>;
  toggleHudVisibility(opts?: { hidden?: boolean }): Promise<BridgeAnswer>;
  /** A suit's HUD profile is in use: Show / Hide is a choice of its own meanwhile (hudWindows.cjs). */
  setHudOnFoot?(opts: { on: boolean }): Promise<BridgeAnswer>;
  setHudMoveMode(opts: { on: boolean }): Promise<{ moving: boolean }>;
  setAimOverlay(opts: { on: boolean }): Promise<{ on: boolean }>;
  getAimCaptureSource(): Promise<string | null>;
  onAimGameFront: EdexoListen;
  hudDrag(phase: string): Promise<BridgeAnswer>;
  onHudMoveMode: EdexoListen;
  hudChain(dir: "below" | "right"): Promise<BridgeAnswer>;
  hudUnchain(): Promise<BridgeAnswer>;
  onHudChainOffers: EdexoListen;
  /** Close to tray: `{ enabled, available, reason? }`. */
  getTrayPref(): Promise<BridgeAnswer>;
  /**
   * The cockpit HUD's settings (electron/hudCockpit.cjs; the launcher's Overlay > d3d11 tab). Not in the file: `look`,
   * and `screen`, the scanner (its GuiFocus) whose own profile is in use, 0 none (hudProfiles.js). `hold`: out of sight
   * while a profile changes; the answer's `wait` is how many ms it takes to fade.
   */
  getCockpitHud?(): Promise<CockpitHudSettings & { unavailable?: boolean }>;
  setCockpitHud?(patch: Record<string, unknown>): Promise<{
    ok: boolean;
    settings?: CockpitHudSettings;
    error?: string;
    unavailable?: boolean;
    wait?: number;
  }>;
  /** The cockpit HUD was shown or hidden by its key: the settings as they are now. */
  onCockpitHud?: EdexoListen;
  /** Closing the app window (plan-1.4.5.md §4f): `{ choice: "ask" | "both" | "app" }`. */
  getCloseAppPref?(): Promise<{ choice: "ask" | "both" | "app" }>;
  setCloseAppPref?(opts: { choice: "ask" | "both" | "app" }): Promise<{ choice: "ask" | "both" | "app" }>;
  /** The app window's X asks in the page (closeAsk.cjs, CloseAskHost.tsx). */
  onCloseAsk?: EdexoListen;
  closeAskShown?(r: { id: number }): void;
  answerCloseAsk?(r: { id: number; response: number; checkboxChecked: boolean }): void;
  setTrayPref(opts: { enabled: boolean }): Promise<BridgeAnswer>;
  /** Hardware acceleration (gpuSafeMode.cjs): `{ safeNow, why, safeNext, locked, auto, reason }`. */
  getGraphicsPref(): Promise<BridgeAnswer>;
  setGraphicsPref(opts: { hardware: boolean }): Promise<BridgeAnswer>;
  /** `{ shortcut, registered }`. */
  getHotkeyStatus(): Promise<BridgeAnswer>;
  /** `{ binds, status, actions, groups }` (keybinds.cjs `get`). */
  getKeybinds(): Promise<BridgeAnswer>;
  setKeybinds(next: Record<string, string | null>): Promise<BridgeAnswer>;
  pauseKeybinds(opts: { on: boolean }): Promise<BridgeAnswer>;
  uiAck(r: unknown): void;
  onUiCommand: EdexoListen;
  onHudVisibility: EdexoListen;
  openAppWindow(): Promise<{ opened: boolean; focused?: boolean; error?: string }>;
  openColonizeWindow(): Promise<{ opened: boolean; focused?: boolean; error?: string }>;
  /** EDEXO Trader's window (plan-1.4.8 item 21); from the launcher only. */
  openTraderWindow(): Promise<{ opened: boolean; focused?: boolean; error?: string }>;
  /** `restoring`: the last run's HUDs are still coming back, `paths` is not all of them yet. */
  getHudOverlayState(): Promise<{ paths: string[]; restoring?: boolean }>;
  resizeHudOverlay(opts: { height: number; idle?: boolean; scale?: number }): Promise<{ ok: boolean }>;
  saveTextFile(opts: { defaultName: string; text: string }): Promise<{ saved: boolean; path?: string; error?: string }>;
  pickFolder(opts?: { defaultPath?: string }): Promise<{ path: string | null }>;
  /** Screenshots (plan-1.4.8 item 14; electron/screenshots.cjs). Launcher only. */
  setScreenshotPrefs(p: {
    highRes?: boolean;
    convertF10?: boolean;
    gameDir?: string;
    /** Held with F10 for a plant shot (electron/keyHold.cjs HOLD_KEY); "" for none. */
    plantKey?: string;
  }): Promise<{ highRes: boolean; convertF10: boolean; gameDir: string; plantKey: string; plantShots?: boolean }>;
  onScreenshotReady(cb: (shot: { path: string; name: string; bytes: number; mtimeMs: number; ours: boolean; plant: boolean }) => void): () => void;
  /** What went wrong with the screenshot key (no helper, the folder missing, no shot within 30 s). */
  onScreenshotNote(cb: (text: string) => void): () => void;
  trashFile(path: string): Promise<{ ok: boolean; error?: string }>;
  relaunch(): Promise<BridgeAnswer>;
  installUpdate(): Promise<BridgeAnswer>;
  pushHudPrefs(prefs: unknown): void;
  onHudPrefs: EdexoListen;
  /** The EDEXO browser's toolbar (browserTabs.cjs); every answer is checked by the page. */
  browser: Record<string, (...args: BridgeAnswer[]) => BridgeAnswer>;
}

interface Window {
  edexoElectron?: EdexoBridge;
}
