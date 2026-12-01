/**
 * @vitest-environment jsdom
 *
 * Options → Star predictions "None" in the galaxy map (owner 2026-12-01: "none disables the option in the galmap / gray
 * out with note how to enable it"): the Neutron drawer's predicted neutron stars switch greyed with the note, and on
 * again with any other mode; the map card's predicted star only in "All stars".
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createRoot, type Root } from "react-dom/client";
import { act } from "react";
import { NeutronDrawer } from "../src/client/NeutronDrawer";
import { PredictedStar, forgetPredictedStars } from "../src/client/galaxy3d/PredictedStar";

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  forgetPredictedStars();
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});
const settle = async () => {
  await act(async () => {
    for (let i = 0; i < 8; i++) await Promise.resolve();
  });
};
const stubFetch = (answers: Record<string, unknown>) =>
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      const key = Object.keys(answers).find((k) => String(url).startsWith(k));
      return { ok: true, json: async () => (key ? answers[key] : {}) };
    }),
  );
const status = (starPredictions: string) => ({
  present: true,
  neutrons: 1,
  dump: null,
  downloading: null,
  error: null,
  release: null,
  ship: null,
  facts: { present: true, boxels: 1, downloading: null, error: null },
  starPredictions,
});

describe("the predicted neutron stars switch", () => {
  const box = () =>
    [...host.querySelectorAll("label")].find((l) => /Predicted neutron stars/.test(l.textContent ?? ""))?.querySelector("input") ?? null;

  it("is greyed with a note saying where to turn predictions on, under None", async () => {
    stubFetch({ "/api/neutron/status": status("off"), "/api/neutron/live": null });
    act(() => root.render(<NeutronDrawer onRoute={() => undefined} onFocus={() => undefined} />));
    await settle();
    expect(box()?.disabled).toBe(true);
    expect(box()?.checked).toBe(false);
    expect(host.textContent).toContain("Star predictions are off: turn them on in Options → Star predictions");
  });

  it("works as before under Neutron stars only", async () => {
    stubFetch({ "/api/neutron/status": status("neutron"), "/api/neutron/live": null });
    act(() => root.render(<NeutronDrawer onRoute={() => undefined} onFocus={() => undefined} />));
    await settle();
    expect(box()?.disabled).toBe(false);
    expect(host.textContent).not.toContain("Star predictions are off");
  });
});

describe("the map card's predicted star", () => {
  it("shows the prediction and its why under All stars, and nothing otherwise", async () => {
    stubFetch({
      "/api/procgen/star?name=Pred": { ok: true, mode: "all", predicted: { cls: "F", right: 0.87 }, shown: "F?", why: "Likely from the system's address." },
      "/api/procgen/star?name=Other": { ok: true, mode: "neutron" },
    });
    act(() => root.render(<PredictedStar name="Pred AB-C d1-5" />));
    await act(async () => {
      await new Promise((r) => setTimeout(r, 5));
    });
    await settle();
    expect(host.textContent).toBe("Main star ≈ F? · predicted");
    expect(host.querySelector(".g3d-predicted-star")!.getAttribute("title")).toBe("Likely from the system's address.");
    act(() => root.render(<PredictedStar name="Other AB-C d1-5" />));
    await act(async () => {
      await new Promise((r) => setTimeout(r, 5));
    });
    await settle();
    expect(host.textContent).toBe("");
  });
});
