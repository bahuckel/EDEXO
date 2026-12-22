/** @vitest-environment jsdom */
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";

const copy = vi.hoisted(() => vi.fn<(t: string) => Promise<void>>());
vi.mock("../src/client/copyText", () => ({ copyText: copy }));
import { useCopied } from "../src/client/useCopied";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/** "Copied" is shown only for a copy that worked: after a refused one the commander would paste the text before it. */
it("says copied after a copy that worked, not after a refused one", async () => {
  function Button() {
    const [done, copyIt] = useCopied(1400);
    return <button onClick={() => copyIt("Sol")}>{done ? "Copied" : "Copy"}</button>;
  }
  const host = document.createElement("div");
  const root = createRoot(host);
  await act(async () => root.render(<Button />));
  const click = () => act(async () => host.querySelector("button")!.click());
  copy.mockRejectedValueOnce(new Error("refused"));
  await click();
  expect(host.textContent).toBe("Copy");
  copy.mockResolvedValueOnce();
  await click();
  expect(host.textContent).toBe("Copied");
  await act(async () => root.unmount());
});
