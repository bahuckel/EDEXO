/** @vitest-environment jsdom */
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it } from "vitest";
import { DraftText } from "../src/client/options/CustomRulesEditor";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/** A rule's text field: an optional one can be emptied, one that must hold something keeps what it had. */
it("saves an emptied text only where it is optional", async () => {
  for (const optional of [true, false]) {
    const saved: string[] = [];
    const host = document.body.appendChild(document.createElement("div"));
    const root = createRoot(host);
    await act(async () => root.render(<DraftText value="Amphora" optional={optional} ariaLabel="Rule name" onCommit={(v) => saved.push(v)} />));
    const input = host.querySelector("input")!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })));
    expect(saved).toEqual(optional ? [""] : []);
    await act(async () => root.unmount());
  }
});
