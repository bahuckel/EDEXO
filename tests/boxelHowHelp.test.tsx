/**
 * @vitest-environment jsdom
 *
 * The Boxels screen's [?] says how the predictions work, the procgen ones included (owner 2026-12-05: "re-work the
 * [?] in boxels to include the new things including procgen related stuff"), above the mass code tables.
 */
import { createRoot, type Root } from "react-dom/client";
import { act } from "react";
import { afterEach, describe, expect, it } from "vitest";
import { BoxelMassCodeHelp } from "../src/client/BoxelAdvice.js";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let host: HTMLElement | null = null;
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = null;
});

describe("the Boxels [?]", () => {
  it("lists how it predicts, one line each with the how on hover, then the mass code tables", () => {
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
    act(() => root!.render(<BoxelMassCodeHelp />));
    const how = host.querySelector(".boxel-help__how")!;
    const items = [...how.querySelectorAll(":scope > div")];
    expect(items.length).toBeGreaterThanOrEqual(10);
    for (const i of items) {
      expect(i.querySelector("dt")?.textContent).toBeTruthy();
      expect(i.querySelector("dd")?.textContent).toBeTruthy();
      expect((i.getAttribute("title") ?? "").length).toBeGreaterThan(60);
    }
    const all = items.map((i) => `${i.textContent} ${i.getAttribute("title")}`).join("\n");
    for (const word of ["address", "low corner", "nebula", "Bubble", "Wolf-Rayet", "Herbig", "Replaced", "scoopable", "against your scans"])
      expect(all).toContain(word);
    // The tables follow the list.
    const table = host.querySelector(".boxel-rates");
    expect(table).not.toBeNull();
    expect(how.compareDocumentPosition(table!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
});
