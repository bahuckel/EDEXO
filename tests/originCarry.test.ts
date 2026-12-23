/**
 * The windows' saved settings carried to the server's new port (electron/originCarry.cjs). The browser is a stand-in
 * that keeps a localStorage per address and runs the module's own scripts against the page's.
 */
import { createRequire } from "node:module";
import { runInNewContext } from "node:vm";
import { expect, it } from "vitest";

const { carryOriginStorage } = createRequire(import.meta.url)("../electron/originCarry.cjs") as {
  carryOriginStorage: (o: Record<string, unknown>) => Promise<number>;
};
const OLD = "http://127.0.0.1:7111";
const NEW = "http://127.0.0.1:17111";

/** localStorage: its keys are its own properties, as in a browser. */
class Store {
  constructor(kept: Record<string, string> = {}) {
    Object.assign(this, kept);
  }
  getItem(k: string) {
    return (this as unknown as Record<string, string>)[k] ?? null;
  }
  setItem(k: string, v: string) {
    (this as unknown as Record<string, string>)[k] = v;
  }
}
type Handler = (req: { url: string }) => Promise<Response> | Response;
interface Session {
  kept: Record<string, Store>;
  handler: Handler | null;
  protocol: { handle(scheme: string, fn: Handler): void; unhandle(scheme: string): void };
  fetch(): Promise<Response>;
}
const session = (kept: Record<string, Record<string, string>>): Session => {
  const s: Session = {
    kept: Object.fromEntries(Object.entries(kept).map(([k, v]) => [k, new Store(v)])),
    handler: null,
    protocol: { handle: (_scheme, fn) => void (s.handler = fn), unhandle: () => void (s.handler = null) },
    fetch: async () => new Response("the real page"),
  };
  return s;
};

const windows: FakeWindow[] = [];
class FakeWindow {
  origin = "";
  gone = false;
  session: Session;
  constructor(o: { show: boolean; webPreferences: { session: Session } }) {
    expect(o.show).toBe(false);
    this.session = o.webPreferences.session;
    windows.push(this);
  }
  async loadURL(url: string) {
    // Neither address has a server that may answer: the module's own empty page must.
    expect(await (await this.session.handler!({ url })).text()).not.toContain("the real page");
    this.origin = new URL(url).origin;
  }
  webContents = {
    executeJavaScript: async (code: string): Promise<unknown> => {
      const localStorage = (this.session.kept[this.origin] ??= new Store());
      return runInNewContext(code, { window: { localStorage }, localStorage });
    },
  };
  isDestroyed = () => this.gone;
  destroy = () => void (this.gone = true);
}
const carry = (sessions: unknown[], log?: (m: string) => void) =>
  carryOriginStorage({ electron: { BrowserWindow: FakeWindow }, sessions, fromOrigin: OLD, toOrigin: NEW, log });

it("writes what the new address does not have yet, in every session, and changes nothing else", async () => {
  const tricky = `{"a":"it's \\"quoted\\"","b":"</script>\u2028ü"}`;
  const main = session({ [OLD]: { hudType: "elite", filters: tricky }, [NEW]: { hudType: "title" } });
  const hud = session({ [OLD]: { opacity: "0.4" } });
  expect(await carry([main, hud])).toBe(2);
  expect({ ...main.kept[NEW] }).toEqual({ hudType: "title", filters: tricky });
  expect({ ...main.kept[OLD] }).toEqual({ hudType: "elite", filters: tricky });
  expect({ ...hud.kept[NEW] }).toEqual({ opacity: "0.4" });
  // Its handler off again, or the app's pages would stay empty; and no window left behind.
  expect([main.handler, hud.handler]).toEqual([null, null]);
  expect(windows.every((w) => w.gone)).toBe(true);
});

it("a session that fails is said and left, the others go on", async () => {
  const broken = { ...session({}), protocol: { handle: () => { throw new Error("taken"); }, unhandle: () => {} } };
  const good = session({ [OLD]: { a: "1" } });
  const said: string[] = [];
  expect(await carry([broken, session({}), good], (m) => said.push(m))).toBe(1);
  expect(said).toEqual([expect.stringContaining("taken")]);
});

it("other addresses are passed on while it runs", async () => {
  const s = session({ [OLD]: { a: "1" } });
  let other: Promise<Response> | Response | null = null;
  const handle = s.protocol.handle;
  s.protocol.handle = (scheme, fn) => {
    handle(scheme, fn);
    other = fn({ url: "http://127.0.0.1:9999/x" });
  };
  await carry([s]);
  expect(await (await other!).text()).toBe("the real page");
});
