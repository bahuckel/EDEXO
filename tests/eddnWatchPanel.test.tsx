// @vitest-environment jsdom
/**
 * EDDN watch, step 4 (docs/plan-01122026-eddn-watch.md; owner, 2026-12-01): the Options section (switch, status line,
 * ready-made rules, codex rules, range, hourly limit, last finds), the finds list kept across restarts, and the
 * reconnect delays that grow while the relay is down.
 */
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { EddnWatchSection, eddnStatusLine, eddnSummary, type EddnWatchPatch } from "../src/client/options/EddnWatchSection";
import { DEFAULT_EDDN_WATCH_PREFS, type EddnFind, type EddnWatchPrefsDTO } from "../src/shared/eddnWatchRules";
import type { EddnWatchStatusDTO } from "../src/shared/notices";
import { createEddnWatchNotices, EDDN_FINDS_MAX } from "../src/server/eddn/eddnWatchNotices";
import { ZmtpSubscriber } from "../src/server/eddn/zmtpSubscriber";

let root: Root | null = null;
let host: HTMLDivElement;
beforeEach(() => {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  document.body.innerHTML = "";
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root?.unmount());
  vi.unstubAllGlobals();
});

const find = (i: number): EddnFind => ({
  ruleKey: "preset:helium",
  label: "Helium gas giants",
  why: "Helium gas giant",
  subject: `1:${i}`,
  systemId64: "1",
  system: "Test System",
  body: `Test System ${i}`,
  distanceLy: 1234.4,
  at: "2026-12-01T10:00:00Z",
  software: "EDMC",
});
const status = (over: Partial<EddnWatchStatusDTO> = {}): EddnWatchStatusDTO => ({
  on: true,
  state: "connected",
  since: "2026-12-01T09:00:00Z",
  frames: 1000,
  perMinute: 1077,
  kept: { scan: 861, signals: 118, organic: 4, codex: 15, nsp: 0 },
  bodies: 761,
  lastFrameAt: "2026-12-01T10:00:00Z",
  lastError: null,
  ...over,
});

describe("the status line and the folded summary", () => {
  it("says off plainly, and on, the connection's state, rate and what was kept", () => {
    expect(eddnStatusLine(undefined)).toBe("Off: nothing is opened.");
    expect(eddnStatusLine(status({ on: false, state: "off" }))).toBe("Off: nothing is opened.");
    expect(eddnStatusLine(status())).toBe("EDDN connected · 1,077 messages a minute · 998 kept (861 scans, 118 signals, 4 organic, 15 codex, 0 NSP signals)");
    expect(eddnStatusLine(status({ state: "reconnecting", lastError: "ECONNRESET" }))).toBe(
      "EDDN reconnecting… · 998 kept (861 scans, 118 signals, 4 organic, 15 codex, 0 NSP signals) · last error: ECONNRESET",
    );
    expect(eddnSummary(DEFAULT_EDDN_WATCH_PREFS)).toBe("off");
    expect(eddnSummary({ ...DEFAULT_EDDN_WATCH_PREFS, on: true })).toBe("on · 2 rules · anywhere");
    expect(eddnSummary({ ...DEFAULT_EDDN_WATCH_PREFS, on: true, maxLy: 2500, bioMin: 3, codexRules: [{ id: "a", name: "", text: "Amphora", on: true }] })).toBe(
      "on · 4 rules · within 2,500 ly",
    );
  });
});

describe("the section", () => {
  const mount = (prefs: EddnWatchPrefsDTO, finds: EddnFind[] = []) => {
    const saved: EddnWatchPatch[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => ({ ok: true, json: async () => (url.includes("/api/eddn/finds") ? { ok: true, finds } : { ok: true }) })),
    );
    act(() => {
      root!.render(<EddnWatchSection prefs={prefs} status={status()} myRulesOn={2} busy={false} onSave={(p) => saved.push(p)} />);
    });
    return saved;
  };
  const box = (label: string) =>
    [...host.querySelectorAll<HTMLLabelElement>("label")].find((l) => l.textContent?.includes(label))!.querySelector<HTMLInputElement>("input")!;

  it("shows the switch and the ticks as set, and saves each change as a patch", () => {
    const saved = mount({ ...DEFAULT_EDDN_WATCH_PREFS });
    expect(box("Watch EDDN").checked).toBe(false);
    expect(box("Helium gas giants").checked).toBe(true);
    expect(box("Wolf-Rayet stars").checked).toBe(false);
    expect(host.textContent).toContain("My notable-body rules (2 on)");
    act(() => box("Watch EDDN").click());
    act(() => box("Wolf-Rayet stars").click());
    act(() => box("Biological signals").click());
    expect(saved).toEqual([{ on: true }, { presets: { wolfRayet: true } }, { bioMin: 3 }]);
  });

  it("adds a codex rule, and switches the range to a distance", () => {
    const saved = mount({ ...DEFAULT_EDDN_WATCH_PREFS, on: true, codexRules: [{ id: "a", name: "", text: "Amphora", on: true }] });
    const input = host.querySelector<HTMLInputElement>('input[aria-label="New codex rule"]')!;
    act(() => {
      const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
      set.call(input, "Green Gas Giant");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    act(() => [...host.querySelectorAll("button")].find((b) => b.textContent === "Add")!.click());
    expect(saved[0]).toEqual({
      codexRules: [
        { id: "a", name: "", text: "Amphora", on: true },
        { id: "", name: "", on: true, text: "Green Gas Giant" },
      ],
    });
    const range = host.querySelector<HTMLSelectElement>("#eddn-range")!;
    act(() => {
      range.value = "within";
      range.dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect(saved[1]).toEqual({ maxLy: 1000 });
  });

  it("new discoveries only: saves the tick and, once on, says to keep the rules narrow", () => {
    const saved = mount({ ...DEFAULT_EDDN_WATCH_PREFS, on: true });
    expect(box("New discoveries only").checked).toBe(false);
    expect(host.textContent).not.toContain("keep the rules narrow");
    act(() => box("New discoveries only").click());
    expect(saved).toEqual([{ newOnly: true }]);
    mount({ ...DEFAULT_EDDN_WATCH_PREFS, on: true, newOnly: true });
    expect(box("New discoveries only").checked).toBe(true);
    expect(host.querySelector('[role="note"]')!.textContent).toContain("keep the rules narrow");
    expect(eddnSummary({ ...DEFAULT_EDDN_WATCH_PREFS, on: true, newOnly: true })).toBe("on · 2 rules · anywhere · new discoveries only");
  });

  it("lists the last finds, the newest twenty first, with all of them a click away", async () => {
    mount({ ...DEFAULT_EDDN_WATCH_PREFS, on: true }, Array.from({ length: 25 }, (_, i) => find(i)));
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(host.querySelectorAll(".options-eddn__finds li")).toHaveLength(20);
    expect(host.textContent).toContain("Last finds (25)");
    expect(host.querySelector(".options-eddn__finds li")!.textContent).toContain("Helium gas giants — Helium gas giant, Test System 0");
    expect(host.querySelector(".options-eddn__finds li")!.textContent).toContain("1,234 ly");
    act(() => [...host.querySelectorAll("button")].find((b) => b.textContent === "Show all 25")!.click());
    expect(host.querySelectorAll(".options-eddn__finds li")).toHaveLength(25);
  });
});

describe("the finds list on disk", () => {
  it("keeps what reached the bell, newest first, at most 500, and reads it back after a restart", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "edexo-eddn-finds-"));
    try {
      const filePath = path.join(dir, "edexo-eddn-finds.json");
      const announced = new Set<string>();
      const sink = {
        prefs: () => ({ eddnWatch: { ...DEFAULT_EDDN_WATCH_PREFS, on: true, perHour: 1000 }, customRules: [] }),
        announceEddn: (f: EddnFind) => {
          const id = `${f.ruleKey}:${f.subject}`;
          if (announced.has(id)) return false;
          announced.add(id);
          return true;
        },
        announceEddnHeldBack: () => false,
      };
      const glue = createEddnWatchNotices({ notices: sink, here: () => null, push: () => undefined, filePath });
      const body = (i: number) => ({
        key: `1:${i}`,
        systemId64: "1",
        bodyId: i,
        system: "Test System",
        body: `Test System ${i}`,
        pos: null,
        scan: { planetClass: "Helium gas giant" },
        discovered: null,
        mapped: null,
        footfall: null,
        bio: null,
        geo: null,
        genuses: [],
        species: [],
        firstAt: "2026-12-01T10:00:00Z",
        lastAt: "2026-12-01T10:00:00Z",
        software: "EDMC",
        heardAt: 0,
      });
      for (let i = 0; i < EDDN_FINDS_MAX + 5; i++) glue.onBody(body(i));
      glue.onBody(body(3)); // told already: not kept twice
      expect(glue.finds()).toHaveLength(EDDN_FINDS_MAX);
      expect(glue.finds()[0]!.subject).toBe(`1:${EDDN_FINDS_MAX + 4}`);
      expect(JSON.parse(readFileSync(filePath, "utf8")).finds).toHaveLength(EDDN_FINDS_MAX);
      const again = createEddnWatchNotices({ notices: sink, here: () => null, push: () => undefined, filePath });
      expect(again.finds()[0]!.subject).toBe(`1:${EDDN_FINDS_MAX + 4}`);
      // Finds that turned out false (owner 2026-12-04: an F star "new in region") leave the list, the file and the bell.
      const withdrawn: EddnFind[] = [];
      const third = createEddnWatchNotices({
        notices: { ...sink, withdrawEddn: (fs: readonly EddnFind[]) => (withdrawn.push(...fs), true) },
        here: () => null,
        push: () => undefined,
        filePath,
      });
      expect(third.withdraw((f) => f.subject === "1:10" || f.subject === "1:11")).toBe(2);
      expect(withdrawn.map((f) => f.subject).sort()).toEqual(["1:10", "1:11"]);
      expect(third.finds().some((f) => f.subject === "1:10")).toBe(false);
      expect(JSON.parse(readFileSync(filePath, "utf8")).finds).toHaveLength(EDDN_FINDS_MAX - 2);
      expect(third.withdraw(() => false)).toBe(0);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("the hourly limit", () => {
  it("does not spend a rule's hour on more news of a body that already reached the bell (review R14)", () => {
    const announced = new Set<string>();
    const held: number[] = [];
    const id = (f: EddnFind) => `${f.ruleKey}:${f.subject}`;
    const sink = {
      prefs: () => ({ eddnWatch: { ...DEFAULT_EDDN_WATCH_PREFS, on: true, perHour: 2 }, customRules: [] }),
      announceEddn: (f: EddnFind) => (announced.has(id(f)) ? false : (announced.add(id(f)), true)),
      knowsEddn: (f: EddnFind) => announced.has(id(f)),
      announceEddnHeldBack: (h: { count: number }) => (held.push(h.count), true),
    };
    const glue = createEddnWatchNotices({ notices: sink, here: () => null, push: () => undefined, now: () => Date.parse("2026-12-01T10:30:00Z") });
    const body = (i: number) => ({
      key: `1:${i}`, systemId64: "1", bodyId: i, system: "Test System", body: `Test System ${i}`, pos: null,
      scan: { planetClass: "Helium gas giant" }, discovered: null, mapped: null, footfall: null, bio: null, geo: null,
      genuses: [], species: [], firstAt: "2026-12-01T10:00:00Z", lastAt: "2026-12-01T10:00:00Z", software: "EDMC", heardAt: 0,
    });
    for (let k = 0; k < 6; k++) glue.onBody(body(1)); // its scan, then signals, then samples: one find
    glue.onBody(body(2));
    expect(glue.finds().map((f) => f.subject)).toEqual(["1:2", "1:1"]);
    expect(held).toEqual([]);
  });
});

describe("reconnecting", () => {
  it("waits longer after each failed try, up to its limit; a fixed delay when no limit is set", () => {
    const grow = new ZmtpSubscriber({ host: "h", port: 1, reconnectDelayMs: 5000, reconnectMaxDelayMs: 300_000, onMessage: () => undefined });
    expect(Array.from({ length: 9 }, () => grow.nextDelayMs())).toEqual([5000, 10_000, 20_000, 40_000, 80_000, 160_000, 300_000, 300_000, 300_000]);
    const fixed = new ZmtpSubscriber({ host: "h", port: 1, reconnectDelayMs: 5000, onMessage: () => undefined });
    expect([fixed.nextDelayMs(), fixed.nextDelayMs(), fixed.nextDelayMs()]).toEqual([5000, 5000, 5000]);
  });
});
