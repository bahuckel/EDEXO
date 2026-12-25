/**
 * The Engineering tab's component tests (Fable review 2026-12-15: no component of the tab was rendered, which is how
 * G1 passed): the game data, a commander's state, a fitted module and a ship, an engineer unlocked, a root to render
 * into, and a fetch that answers the tab's requests.
 */
import { readFileSync } from "node:fs";
import { act, createElement, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { vi } from "vitest";
import { newEngineering, type EngModule, type EngShip } from "@shared/engineeringState";
import type { EngData, EngReply } from "../../src/client/engineering/engData";
import { UiFeedbackProvider } from "../../src/client/ui/feedback";

/** A fresh copy of data/engineering/engineering.json (a test may give engineers a position). */
export const engData = (): EngData => JSON.parse(readFileSync("data/engineering/engineering.json", "utf8")) as EngData;

/** A commander's state with these materials (raw and manufactured / encoded alike). */
export function engReply(mats: Record<string, number> = {}, position: EngReply["position"] = null): EngReply {
  return { rev: 1, position, state: newEngineering(), materials: { raw: mats, mats, at: null } };
}

/** The engineer unlocked at `rank`. */
export function unlock(data: EngData, reply: EngReply, name: string, rank: number): void {
  const id = data.engineers[name]!.id;
  reply.state.engineers[String(id)] = { id, name, progress: "Unlocked", rank, rankProgress: 0 };
}

export const FSD = "int_hyperdrive_size5_class5";

/** A fitted module, engineered with `eng` over Farseer's Increased Range G3 (null: not engineered). */
export function engModule(eng: Partial<NonNullable<EngModule["engineering"]>> | null, slot = "FrameShiftDrive", item = FSD): EngModule {
  return {
    slot,
    item,
    on: true,
    priority: 0,
    health: 1,
    value: null,
    engineering: eng
      ? { engineer: "Felicity Farseer", engineerId: 300100, blueprintId: null, blueprint: "FSD_LongRange", level: 3, quality: 1, effect: null, effectName: null, modifiers: [], ...eng }
      : null,
  };
}

export function engShip(id: number, modules: EngModule[]): EngShip {
  return { id, type: "mandalay", typeName: null, name: "Ze Zoom", ident: "", loadoutAt: null, modules, system: null, station: null, marketId: null, inTransit: false, hot: false, value: null };
}

/** A root in the document; `unmount` when done. */
export function mount(): { host: HTMLDivElement; render: (el: ReactElement) => void; unmount: () => void } {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root: Root = createRoot(host);
  return {
    host,
    render: (el) => act(() => root.render(createElement(UiFeedbackProvider, null, el))),
    unmount: () => {
      act(() => root.unmount());
      host.remove();
    },
  };
}

/** Lets the promises a render started settle (fetches answered by a stub). */
export async function settle(): Promise<void> {
  await act(async () => {
    for (let i = 0; i < 5; i++) await Promise.resolve();
  });
}

/** A stubbed fetch: `answer(url, init)` gives the JSON body and status for each request; every call is kept. */
export function stubFetch(answer: (url: string, init?: RequestInit) => { status?: number; body: unknown }) {
  const calls: { url: string; init?: RequestInit }[] = [];
  const fn = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    calls.push({ url, init });
    const a = answer(url, init);
    const status = a.status ?? 200;
    return new Response(JSON.stringify(a.body), { status, headers: { "Content-Type": "application/json" } });
  });
  vi.stubGlobal("fetch", fn);
  return calls;
}

/** Clicks a button and lets what it started settle. */
export async function click(el: Element | null | undefined): Promise<void> {
  if (!el) throw new Error("nothing to click");
  await act(async () => {
    (el as HTMLElement).click();
  });
}
