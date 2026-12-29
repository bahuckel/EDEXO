// @vitest-environment jsdom
/**
 * Options › Online data: every service with a Receive and a Send box. What becomes of the commander's name is in view
 * before anything is ticked, each box writes its own setting, and one of the two look-up sides always stays on.
 */
import { act, createElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { OnlineServices } from "../src/client/options/OnlineServices";
import type { AppSnapshot } from "../src/shared/types";
import { answerWith, screen, type Screen } from "./helpers/screen";

let s: Screen | null = null;
afterEach(() => {
  s?.close();
  s = null;
  vi.unstubAllGlobals();
});

const off = { enabled: false, sent: 0, failed: 0 };
const snapOf = (over: Record<string, unknown> = {}) =>
  ({
    edexoApiUpload: { ...off, down: false, switchOn: false, pending: 0 },
    eddnUpload: off,
    canonnUpload: off,
    edsmAutoFetch: { enabled: false, commanderName: null, hasKey: false, keyHint: null },
    edsmUpload: { enabled: false, live: false, progress: null, ledger: { eventsAccepted: 0, lastRunAt: null, lastError: null } },
    lookups: { primary: "edexo-api", local: false, mode: "api-then-others" },
    ...over,
  }) as unknown as AppSnapshot;

/** The table with these settings; what it posts comes back in `posts`. */
async function table(over: Record<string, unknown> = {}) {
  const asked = answerWith((url) => (url === "/api/settings/notify" ? { ok: true, prefs: { eddnWatch: { on: false } } } : { ok: true }));
  s ??= screen();
  await s.show(createElement(OnlineServices, { snap: snapOf(over) }));
  const box = (id: string) => s!.host.querySelector<HTMLInputElement>(`[data-testid="${id}"]`);
  const row = (id: string) => s!.host.querySelector(`[data-testid="service-${id}"]`)!.textContent!;
  const posts = () => asked.filter((a) => a.init?.method === "POST").map((a) => [a.url, JSON.parse(String(a.init!.body))]);
  return { box, row, posts };
}

describe("Online data", () => {
  it("sends nothing until a box is ticked, and says what happens to the name before that", async () => {
    const { box, row } = await table();
    for (const id of ["edexo-api", "edsm", "eddn", "canonn"]) expect([id, box(`send-${id}`)!.checked]).toEqual([id, false]);
    expect(box("send-spansh")).toBeNull();
    expect(row("edexo-api")).toContain("Your CMDR name is not sent");
    expect(row("eddn")).toContain("Your CMDR name is sent and scrambled there");
    expect(row("canonn")).toContain("Your CMDR name is shared");
    expect(row("edsm")).toContain("your EDSM profile");
    expect(s!.text()).not.toContain("This session");
  });

  it("writes each Send box to its own setting", async () => {
    const { box, posts } = await table();
    for (const id of ["edexo-api", "eddn", "canonn"]) await s!.click(box(`send-${id}`));
    expect(posts()).toEqual([
      ["/api/settings/edexo-api-upload", { enabled: true }],
      ["/api/settings/eddn-upload", { enabled: true }],
      ["/api/settings/canonn-upload", { enabled: true }],
    ]);
  });

  it("counts what this session sent, only while sending is on", async () => {
    const { row } = await table({
      eddnUpload: { enabled: true, sent: 12, failed: 1 },
      edexoApiUpload: { enabled: true, down: false, sent: 40, failed: 0, pending: 7 },
      canonnUpload: { enabled: false, sent: 5, failed: 0 },
    });
    expect(row("eddn")).toContain("This session: 12 sent, 1 not accepted.");
    expect(row("edexo-api")).toContain("40 sent, 7 waiting to be sent");
    expect(row("canonn")).not.toContain("This session");
  });

  it("keeps one of EDEXO-API and Spansh asked", async () => {
    const both = await table();
    expect(["edexo-api", "spansh", "edsm"].map((id) => both.box(`receive-${id}`)!.checked)).toEqual([true, true, true]);
    await s!.click(both.box("receive-spansh"));
    expect(both.posts()).toEqual([["/api/settings/lookup-mode", { mode: "api-only" }]]);

    const alone = await table({ lookups: { primary: "edexo-api", local: false, mode: "api-only" } });
    expect(["spansh", "edsm"].map((id) => alone.box(`receive-${id}`)!.checked)).toEqual([false, true]);
    expect(alone.box("receive-edexo-api")!.disabled).toBe(true);
    await s!.click(alone.box("receive-spansh"));
    expect(alone.posts()).toEqual([["/api/settings/lookup-mode", { mode: "api-then-others" }]]);
  });

  it("gives EDSM a Receive box of its own, tied to neither Spansh nor Send", async () => {
    const on = await table();
    await s!.click(on.box("receive-edsm"));
    expect(on.posts()).toEqual([["/api/settings/edsm-lookups", { enabled: false }]]);

    s!.close();
    s = null;
    const off = await table({
      lookups: { primary: "edexo-api", local: false, mode: "api-then-others", edsm: false },
      edsmAutoFetch: { enabled: true, commanderName: "Someone", hasKey: true, keyHint: "abcd" },
      edsmUpload: { enabled: true, live: true, progress: null, ledger: { eventsAccepted: 0, lastRunAt: null, lastError: null } },
    });
    expect(["receive-spansh", "receive-edsm", "send-edsm"].map((id) => off.box(id)!.checked)).toEqual([true, false, true]);
    // EDEXO-API looks a system up on a jump without EDSM; with neither to ask that rests. What belongs to Send does not.
    await s!.click(s!.host.querySelector<HTMLElement>('[data-testid="service-edsm"] [aria-expanded]'));
    const under = () => [...s!.host.querySelectorAll<HTMLInputElement>('.opt-edsm input[type="checkbox"]')].map((b) => [b.checked, b.disabled]);
    expect(under()).toEqual([[true, false], [true, false]]);
    await s!.click(off.box("receive-edsm"));
    expect(off.posts()).toEqual([["/api/settings/edsm-lookups", { enabled: true }]]);
    await table({
      lookups: { primary: "spansh", local: false, mode: "others-only", edsm: false },
      edsmAutoFetch: { enabled: true, commanderName: "Someone", hasKey: true, keyHint: "abcd" },
      edsmUpload: { enabled: true, live: true, progress: null, ledger: { eventsAccepted: 0, lastRunAt: null, lastError: null } },
    });
    expect(under()).toEqual([[false, true], [true, false]]);
  });

  it("greys EDEXO-API out while it is not answering, and keeps the choice made", async () => {
    const { box, row, posts } = await table({ edexoApiUpload: { enabled: false, switchOn: true, down: true, sent: 0, failed: 0, pending: 0 } });
    expect([box("send-edexo-api")!.disabled, box("send-edexo-api")!.checked, box("receive-edexo-api")!.disabled]).toEqual([true, true, true]);
    expect(row("edexo-api")).toContain("Not answering");
    await s!.click(box("send-edexo-api"));
    expect(posts()).toEqual([]);
  });

  it("asks for the EDSM key instead of sending without one; with one, Send also sends while playing", async () => {
    const without = await table();
    await s!.click(without.box("send-edsm"));
    expect(without.posts()).toEqual([]);
    expect(s!.host.querySelector('[data-testid="service-edsm"] [aria-expanded]')!.getAttribute("aria-expanded")).toBe("true");
    expect(s!.host.querySelector('[data-testid="service-edsm"] input[type="password"]')).not.toBeNull();

    s!.close();
    s = null;
    const withKey = await table({ edsmAutoFetch: { enabled: false, commanderName: "Someone", hasKey: true, keyHint: "abcd" } });
    await s!.click(withKey.box("send-edsm"));
    expect(withKey.posts()).toEqual([
      ["/api/settings/edsm-upload", { enabled: true }],
      ["/api/settings/edsm-live-upload", { enabled: true }],
    ]);
  });

  it("takes a new EDSM key over the old one, without forgetting that first", async () => {
    const { posts } = await table({ edsmAutoFetch: { enabled: true, commanderName: "Someone", hasKey: true, keyHint: "abcd" } });
    const edsm = s!.host.querySelector('[data-testid="service-edsm"]')!;
    const button = (label: string) => [...edsm.querySelectorAll("button")].find((b) => b.textContent === label);
    if (!button("Change key")) await s!.click(edsm.querySelector<HTMLElement>("[aria-expanded]"));
    await s!.click(button("Change key"));
    expect(edsm.querySelector<HTMLInputElement>("#edsm-cmdr")!.value).toBe("Someone");
    expect(edsm.querySelector<HTMLInputElement>("#edsm-key")!.value).toBe("");
    await s!.click(button("Keep the old one"));
    expect(edsm.querySelector("#edsm-key")).toBeNull();
    await s!.click(button("Change key"));
    const key = edsm.querySelector<HTMLInputElement>("#edsm-key")!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(key, "a-made-up-key");
      key.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await s!.click(button("Save key"));
    expect(posts()).toEqual([["/api/settings/edsm-credentials", { commanderName: "Someone", apiKey: "a-made-up-key" }]]);
    expect(edsm.querySelector("#edsm-key")).toBeNull();
  });

  describe("Inara", () => {
    const inara = (over: Record<string, unknown> = {}) => ({
      inaraUpload: { available: true, enabled: false, hasKey: false, keyHint: null, commanderName: null, sent: 0, failed: 0, pending: 0, error: null, ...over },
    });
    const row = () => s!.host.querySelector('[data-testid="service-inara"]');

    it("has no row in a build Inara does not know yet", async () => {
      await table();
      expect(row()).toBeNull();
      await table(inara({ available: false }));
      expect(row()).toBeNull();
    });

    it("asks for the key instead of sending without one, takes it, and never keeps it", async () => {
      const { box, posts } = await table(inara());
      expect(box("receive-inara")).toBeNull();
      await s!.click(box("send-inara"));
      expect(posts()).toEqual([]);
      const key = row()!.querySelector<HTMLInputElement>('#inara-key[type="password"]')!;
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(key, "a-made-up-key");
        key.dispatchEvent(new Event("input", { bubbles: true }));
      });
      await s!.click([...row()!.querySelectorAll("button")].find((b) => b.textContent === "Save key"));
      expect(posts()).toEqual([["/api/settings/inara-key", { apiKey: "a-made-up-key" }]]);
      expect(row()!.querySelector<HTMLInputElement>("#inara-key")!.value).toBe("");
    });

    it("sends with one; what Inara says no to stands in the row", async () => {
      const { box, posts } = await table(inara({ hasKey: true, keyHint: "abcd", commanderName: "Someone" }));
      expect(row()!.textContent).not.toContain("Sending needs your Inara key");
      await s!.click(box("send-inara"));
      expect(posts()).toEqual([["/api/settings/inara-upload", { enabled: true }]]);
      await table(inara({ enabled: true, hasKey: true, sent: 12, pending: 2, error: "Inara did not accept this: Invalid API key." }));
      expect(row()!.textContent).toContain("Inara did not accept this: Invalid API key.");
      expect(row()!.textContent).toContain("This session: 12 sent, 2 waiting to be sent.");
    });
  });

  it("turns the EDDN watch on with EDDN's Receive box", async () => {
    const { box, posts } = await table();
    expect(box("receive-eddn")!.checked).toBe(false);
    await s!.click(box("receive-eddn"));
    expect(posts()).toEqual([["/api/settings/notify", { eddnWatch: { on: true } }]]);
    expect(box("receive-eddn")!.checked).toBe(true);
  });
});
