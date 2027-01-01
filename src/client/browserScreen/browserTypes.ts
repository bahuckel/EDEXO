/**
 * The EDEXO browser's state and its bridge to the main process (BrowserScreen.tsx, electron/browserTabs.cjs).
 * Moved out of BrowserScreen.tsx unchanged (1.4.4 §4); BrowserScreen.tsx re-exports the names it exported.
 */
import type { InaraPageRead } from "../colonize/inaraBrowser";

export interface BrowserTab {
  id: number;
  title: string;
  url: string;
  loading: boolean;
  canBack: boolean;
  canForward: boolean;
  blocked: number;
  domain: string | null;
  blocking: boolean;
  remembered: boolean;
  secure: boolean;
  startPage: boolean;
  error: { code: number; text: string; url: string; httpFallback: string | null } | null;
  /** A login was just used on this page: save it? Origin and username only, never the password. */
  passwordPrompt: { origin: string; username: string; update: boolean } | null;
  /** Usernames saved for this page's exact origin, while it shows a password field (the key button). */
  logins: string[];
  /** Logins saved for this origin that the master password still locks (1.2.19). */
  loginsLocked: number;
}
export interface BrowserState {
  tabs: BrowserTab[];
  active: number | null;
  blocker: {
    ready: boolean;
    haveLists: boolean;
    busy: "download" | "load" | "refresh" | null;
    progress: { done: number; total: number } | null;
    error: string | null;
    fetchedAt: string | null;
    bytes: number;
    lists: { name: string; url: string }[];
  };
  /** `canResume`: stopped on the way ("interrupted"), and it can go on from there. */
  downloads: { id: number; name: string; state: string; received: number; total: number; canResume: boolean }[];
  links: { name: string; url: string; builtIn: boolean }[];
  engines: { key: string; label: string }[];
  engine: string;
  customSearch: string | null;
  keepCache: boolean;
  rememberPasswords: boolean;
  passwords: {
    available: boolean;
    reason: string | null;
    saved: { origin: string; username: string }[];
    /** Saved logins, readable or locked; master password state (1.2.19). */
    savedCount: number;
    master: { set: boolean; unlocked: boolean };
    never: string[];
  };
}
export type WithState = { ok?: boolean; error?: string; state: BrowserState };
type Rect = { x: number; y: number; width: number; height: number };
export interface BrowserBridge {
  start(): Promise<BrowserState>;
  stop(): Promise<unknown>;
  state(): Promise<BrowserState>;
  downloadLists(): Promise<BrowserState>;
  downloadResume(id: number): Promise<unknown>;
  downloadCancel(id: number): Promise<unknown>;
  bounds(rect: Rect | null): Promise<unknown>;
  snapshot(): Promise<{ dataUrl: string | null }>;
  open(text?: string): Promise<{ id?: number; error?: string }>;
  close(id: number): Promise<unknown>;
  select(id: number): Promise<unknown>;
  go(id: number, text: string): Promise<unknown>;
  back(id: number): Promise<unknown>;
  forward(id: number): Promise<unknown>;
  reload(id: number): Promise<unknown>;
  halt(id: number): Promise<unknown>;
  home(id: number): Promise<unknown>;
  plainHttp(id: number): Promise<unknown>;
  siteBlocking(id: number, on: boolean): Promise<unknown>;
  siteRemember(id: number, on: boolean): Promise<unknown>;
  forgetSite(id: number): Promise<unknown>;
  clearAll(): Promise<unknown>;
  addLink(name: string, url: string): Promise<{ ok: boolean; state: BrowserState }>;
  removeLink(url: string): Promise<{ ok: boolean; state: BrowserState }>;
  setEngine(key: string, custom?: string): Promise<{ ok: boolean; state: BrowserState }>;
  setKeepCache(on: boolean): Promise<WithState>;
  setRememberPasswords(on: boolean): Promise<WithState>;
  passwordAnswer(id: number, answer: "save" | "never" | "later"): Promise<WithState>;
  passwordFill(id: number, username?: string): Promise<{ ok?: boolean; error?: string }>;
  passwordDelete(origin: string, username: string): Promise<WithState>;
  passwordDeleteAll(): Promise<WithState>;
  passwordNeverRemove(origin: string): Promise<WithState>;
  masterUnlock(password: string): Promise<WithState>;
  masterLock(): Promise<WithState>;
  masterSet(password: string, current?: string): Promise<WithState>;
  masterRemove(current: string): Promise<WithState>;
  /** EDEXO's links to Inara: a station's page, or the commodity search in a tab whose page offers "EDEXO — Read". */
  openInara?(url: string): Promise<{ id?: number; error?: string }>;
  inaraResult?(id: number, ok: boolean, text: string): Promise<unknown>;
  on(
    cb: (
      m:
        | { type: "state"; state: BrowserState }
        | { type: "event"; event: string; data?: { id: number; read: InaraPageRead } },
    ) => void,
  ): () => void;
}
