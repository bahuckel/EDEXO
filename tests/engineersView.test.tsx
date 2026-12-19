// @vitest-environment jsdom
/**
 * The Engineers view (Nimblor via the owner, 2026-12-19; no links, local):
 * By module (each ship engineer, the module types and top grade, a filter by kind) and Unlocks (found / invitation /
 * unlock / referral, in the order the game reveals them). engineerAccess.ts covers every engineer in the data.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { EngineersView, MODULE_KINDS, engineerModules } from "../src/client/engineering/EngineersView";
import { ENGINEER_ACCESS, revealOrder } from "../src/client/engineering/engineerAccess";
import { click, engData, engReply, mount, unlock } from "./helpers/engFixture";

const data = engData();

describe("engineer facts (engineerAccess)", () => {
  it("covers every engineer in the data, names only engineers it knows, and has no links", () => {
    const names = Object.keys(data.engineers);
    expect(names.filter((n) => !ENGINEER_ACCESS[n])).toEqual([]);
    expect(Object.keys(ENGINEER_ACCESS).filter((n) => !data.engineers[n])).toEqual([]);
    for (const a of Object.values(ENGINEER_ACCESS)) for (const f of a.from) expect(data.engineers[f], f).toBeTruthy();
    expect(JSON.stringify(ENGINEER_ACCESS)).not.toMatch(/https?:|www\./i);
  });

  it("gives every ship engineer an invitation, and an unlock in items or words", () => {
    for (const [n, e] of Object.entries(data.engineers)) {
      const a = ENGINEER_ACCESS[n]!;
      const items = Object.keys(data.engineerUnlocks[n]?.ingredients ?? {}).length;
      if (!e.onFoot) expect(a.invite, n).toBeTruthy();
      expect(items > 0 || !!a.unlock, n).toBe(true);
    }
  });

  it("orders an engineer after the one who names them", () => {
    const order = revealOrder(Object.keys(data.engineers));
    for (const [n, a] of Object.entries(ENGINEER_ACCESS)) for (const f of a.from) expect(order.indexOf(f), `${f} before ${n}`).toBeLessThan(order.indexOf(n));
  });
});

describe("By module", () => {
  it("lists ship engineers only, each type at its best grade, top grades first; every engineered type has a kind", () => {
    const m = engineerModules(data);
    expect([...m.keys()].every((n) => !data.engineers[n]!.onFoot)).toBe(true);
    const felicity = m.get("Felicity Farseer")!;
    expect(felicity.find((x) => x.mtype === "cfsd")?.grade).toBe(5);
    expect(felicity.map((x) => x.grade)).toEqual([...felicity.map((x) => x.grade)].sort((a, b) => b - a));
    const kinds = new Set(MODULE_KINDS.flatMap((k) => k.types));
    const withEngineers = Object.entries(data.moduleTypes).filter(([, t]) => Object.keys(t.engineers ?? {}).length);
    expect(withEngineers.map(([k]) => k).filter((k) => !kinds.has(k))).toEqual([]);
  });
});

describe("the Engineers view", () => {
  let mnt: ReturnType<typeof mount>;
  beforeEach(() => {
    localStorage.clear();
    mnt = mount();
  });
  afterEach(() => mnt.unmount());

  it("filters by kind of module, then shows how each is unlocked with the standing", async () => {
    const reply = engReply({});
    unlock(data, reply, "Felicity Farseer", 5);
    mnt.render(<EngineersView data={data} reply={reply} />);
    expect(mnt.host.querySelectorAll(".eng-engcard").length).toBe(engineerModules(data).size);
    await click([...mnt.host.querySelectorAll("button")].find((b) => b.textContent === "Lasers")!);
    const cards = [...mnt.host.querySelectorAll(".eng-engcard")];
    expect(cards.length).toBeGreaterThan(0);
    expect(cards.every((c) => /Laser/.test(c.textContent ?? ""))).toBe(true);
    expect(mnt.host.textContent).not.toContain("Frame Shift Drives");

    await click([...mnt.host.querySelectorAll("button")].find((b) => b.textContent === "Unlocks")!);
    const first = mnt.host.querySelector(".eng-engcard")!;
    expect(first.textContent).toContain("Felicity Farseer");
    expect(first.textContent).toContain("Unlocked · rank 5");
    expect(first.textContent).toContain("Known from the start.");
    expect(first.textContent).toContain("Explorer rank Scout");
    expect(mnt.host.textContent).toContain("From Felicity Farseer.");
    expect(mnt.host.textContent).toContain("Pay 500,000 cr.");
    // Only the ones not unlocked.
    await click(mnt.host.querySelector<HTMLInputElement>(".eng-check input")!);
    expect([...mnt.host.querySelectorAll(".eng-engcard__name")].map((n) => n.textContent)).not.toContain("Felicity Farseer");
    await click([...mnt.host.querySelectorAll("button")].find((b) => b.textContent === "On foot")!);
    expect(mnt.host.textContent).toContain("5 Push, for Kit Fowler.");
    expect(mnt.host.querySelector("a[href]")).toBeNull();
  });
});
