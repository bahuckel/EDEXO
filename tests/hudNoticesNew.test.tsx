// @vitest-environment jsdom
/**
 * The HUD's Notices section shows what has just arrived, for twenty seconds. The server sends it the newest few unread
 * ones, and none while the journals load.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { HudSection } from "../src/client/hud/parts";
import type { HudSnapshot } from "../src/client/hud/types";

let section: HudSection;
beforeEach(async () => {
  // A HUD just opened: it has seen nothing yet.
  vi.resetModules();
  section = (await import("../src/client/hud/sections/notices")).notices;
});

const notice = (n: number, at: string | undefined = `2026-10-02T10:${String(n).padStart(2, "0")}:00Z`) => ({ id: `n${n}`, at, kind: "notable", title: `Test ${n}`, text: "", system: "Test" });
type Notice = ReturnType<typeof notice>;
/** The frame for an unread list, newest first, as the server cuts it. */
const frame = (unread: readonly Notice[]) => ({ notices: { items: unread.slice(0, 5), unread: unread.length } }) as unknown as HudSnapshot;
const shows = (d: HudSnapshot) => section.relevant!(d);
const old = [7, 6, 5, 4, 3, 2, 1].map((n) => notice(n));

describe("the HUD's notices", () => {
  it("shows none of the old ones when the journals have loaded, and the next that arrives", () => {
    expect(shows({ journalBoot: { phase: "reading" } } as unknown as HudSnapshot)).toBe(false);
    expect(shows(frame(old))).toBe(false);
    expect(shows(frame([notice(8), ...old]))).toBe(true);
  });

  it("does not take an older one for new when a newer one is read in the app", () => {
    expect(shows(frame(old))).toBe(false);
    expect(shows(frame(old.slice(1)))).toBe(false);
    // All five on show read at once: the two behind them come in.
    expect(shows(frame(old.slice(5)))).toBe(false);
  });

  it("shows one that arrives after all were read, and two of the same second", () => {
    expect(shows(frame(old))).toBe(false);
    expect(shows(frame([]))).toBe(false);
    expect(shows(frame([notice(8)]))).toBe(true);
    vi.useFakeTimers({ now: Date.now() + 25_000 });
    try {
      expect(shows(frame([notice(8)]))).toBe(false);
      expect(shows(frame([{ ...notice(9), at: notice(8).at! }, notice(8)]))).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it("shows one made earlier than the last one seen, where nothing was held back from the list", () => {
    expect(shows(frame([notice(8)]))).toBe(false);
    expect(shows(frame([]))).toBe(false);
    expect(shows(frame([notice(5)]))).toBe(true);
  });

  it("shows none of another commander's old ones after the journals were read anew", () => {
    expect(shows(frame([]))).toBe(false);
    expect(shows({ journalBoot: { phase: "reading" } } as unknown as HudSnapshot)).toBe(false);
    // Nothing is known of them, so their times say: those before the last one seen are old.
    expect(shows(frame([notice(9)]))).toBe(true);
    vi.useFakeTimers({ now: Date.now() + 25_000 });
    try {
      expect(shows({ journalBoot: { phase: "reading" } } as unknown as HudSnapshot)).toBe(false);
      expect(shows(frame([notice(4), notice(3)]))).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it("manages with a notice that has no time", () => {
    const timeless = (n: number) => ({ ...notice(n), at: undefined }) as unknown as Notice;
    expect(shows(frame([timeless(2), timeless(1)]))).toBe(false);
    expect(shows(frame([timeless(3), timeless(2), timeless(1)]))).toBe(true);
  });
});
