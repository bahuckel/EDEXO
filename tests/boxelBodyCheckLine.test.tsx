/**
 * @vitest-environment jsdom
 *
 * The body-count line under the Boxels table (src/client/boxel/BoxelBodyCheckLine.tsx): one short line, the how and
 * the bias on hover (owner 2026-12-05: "needs to go or be A LOT shorter").
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createRoot, type Root } from "react-dom/client";
import { act } from "react";
import { BoxelBodyCheckLine } from "../src/client/boxel/BoxelBodyCheckLine";
import type { BoxelBodyCheckDTO, SavedBoxelDTO } from "../src/shared/boxel";

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

const byId = new Map<string, SavedBoxelDTO>([["a", { id: "a", prefix: "Dryi Aoc NO-Q e5-", boxel: "NO-Q e5" } as SavedBoxelDTO]]);

describe("the body counts against your scans", () => {
  it("is one short line, the bias and the how on hover", () => {
    const check = { boxelId: "a", checked: 11, shown: { miss: 17.7, bias: -3.7 }, dice: { miss: 15.5, bias: -9.4 } } as BoxelBodyCheckDTO;
    act(() => root.render(<BoxelBodyCheckLine checks={[check]} byId={byId} />));
    expect(host.textContent).toBe("Bodies vs your scans: off 17.7 a system (dice 15.5), 11 in NO-Q e5");
    const title = host.querySelector("p")!.getAttribute("title")!;
    expect(title).toContain("never by itself");
    expect(title).toContain("NO-Q e5: off by 17.7 bodies a system as shown (−3.7), 15.5 by the dice alone (−9.4), on 11 systems.");
  });

  it("shows nothing with nothing checked", () => {
    const none = { boxelId: "a", checked: 0, shown: { miss: 0, bias: 0 }, dice: { miss: 0, bias: 0 } } as BoxelBodyCheckDTO;
    act(() => root.render(<BoxelBodyCheckLine checks={[none]} byId={byId} />));
    expect(host.textContent).toBe("");
  });
});
