/**
 * @vitest-environment jsdom
 *
 * The Session log left open over a new login (src/client/SessionLogModal.tsx): "This session" is the new session, in the
 * list as in the cards above it; the other periods go on as they were.
 */
import { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SessionLogModal } from "../src/client/SessionLogModal";
import type { JournalLogNewerDTO, JournalLogRowDTO } from "../src/shared/journalLog";
import { answerWith, screen, type Screen } from "./helpers/screen";

const row = (id: string, text: string): JournalLogRowDTO =>
  ({ id, at: `2026-12-12T10:0${id}:00Z`, event: "FSDJump", label: "Jump", cat: "travel", icon: "jump", text }) as JournalLogRowDTO;

let s: Screen;
let session: { rows: JournalLogRowDTO[]; jumps: number };
let newer: JournalLogNewerDTO;
beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
  session = { rows: [row("1", "Testo Old")], jumps: 41 };
  newer = { rows: [], reset: false, head: "h1" };
  answerWith((url) => {
    if (url.startsWith("/api/journal-log/stats"))
      return { from: null, to: null, systems: session.jumps, jumps: session.jumps, landings: 0, firstFootfalls: 0, analysed: 0, analysedValue: 0, sold: 0 };
    if (url.startsWith("/api/journal-log/newer")) {
      const now = newer;
      newer = { rows: [], reset: false, head: "h2" };
      return now;
    }
    return { rows: session.rows, cursor: null, head: "h1", from: null, to: null, files: 1 };
  });
  s = screen();
});
afterEach(() => {
  s.close();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const wait = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
const cards = () => s.host.querySelector(".facts--session")!.textContent ?? "";
/** The game is started again: a login, and a jump of the new session. */
const login = () => {
  session = { rows: [row("3", "Testo New")], jumps: 1 };
  newer = { rows: [row("3", "Testo New"), row("2", "Login")], reset: false, head: "h2", login: true };
};

describe("the Session log over a new login", () => {
  it("starts This session again, list and cards together", async () => {
    await s.show(<SessionLogModal log={null} onClose={() => {}} />);
    await wait(100);
    expect(s.text()).toContain("Testo Old");
    expect(cards()).toContain("41");
    login();
    await wait(2500);
    await wait(100);
    expect(s.text()).toContain("Testo New");
    expect(s.text()).not.toContain("Testo Old");
    expect(cards()).not.toContain("41");
  });

  it("goes on adding to the list in a longer period", async () => {
    await s.show(<SessionLogModal log={null} onClose={() => {}} />);
    await s.click(s.button("7 days"));
    await wait(100);
    login();
    await wait(2500);
    expect(s.text()).toContain("Testo New");
    expect(s.text()).toContain("Testo Old");
  });
});
