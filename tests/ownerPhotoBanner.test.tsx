/**
 * @vitest-environment jsdom
 *
 * The owner's photo targets on the main screen (src/client/OwnerPhotoBanner.tsx; owner 2026-12-05: "a in-system
 * notification on the main screen"): nothing outside his exe, the system's targets with "Shot ✓" in his.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createRoot, type Root } from "react-dom/client";
import { act } from "react";
import { OwnerPhotoBanner } from "../src/client/OwnerPhotoBanner";
import type { PhotoTargetsReport } from "../src/shared/ownerPhotoTargets";

let host: HTMLDivElement;
let root: Root;
const realFetch = globalThis.fetch;
beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  localStorage.clear();
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  globalThis.fetch = realFetch;
});
const flush = async () => {
  for (let i = 0; i < 6; i++) await act(async () => await Promise.resolve());
};

describe("the photo banner", () => {
  it("renders nothing when the owner tools are off (404)", async () => {
    globalThis.fetch = (async () => new Response("", { status: 404 })) as typeof fetch;
    act(() => root.render(<OwnerPhotoBanner systemAddress={1} scans={0} />));
    await flush();
    expect(host.textContent).toBe("");
  });

  it("lists this system's targets; Shot ✓ takes one off and remembers it", async () => {
    const rep: PhotoTargetsReport = {
      ok: true,
      boxel: "Test AB-C e5",
      system: "Test AB-C e5-2",
      boxelHelium: 26,
      lowHelium: true,
      gasGiants: 3,
      nudgeTest: false,
      classII: 0,
      rows: [
        { system: "Test AB-C e5-2", body: "Test AB-C e5-2 1", cls: "Sudarsky class I gas giant", tempK: 90, heliumPct: 26.1, distLs: 4000, priority: 1, why: "class I: no shot yet", here: true, shots: 0 },
        { system: "Test AB-C e5-2", body: "Test AB-C e5-2 3", cls: "Sudarsky class III gas giant", tempK: 595, heliumPct: 26.1, distLs: 900, priority: 2, why: "blue → grey edge", here: true, shots: 0 },
        { system: "Test AB-C e5-1", body: "Test AB-C e5-1 2", cls: "Sudarsky class III gas giant", tempK: 595, heliumPct: 25.9, distLs: 1500, priority: 2, why: "blue → grey edge", here: false, shots: 3 },
      ],
    };
    globalThis.fetch = (async () => new Response(JSON.stringify(rep), { status: 200 })) as typeof fetch;
    act(() => root.render(<OwnerPhotoBanner systemAddress={2} scans={1} />));
    await flush();
    const text = host.textContent!;
    expect(text).toContain("📷 Photos here · low-helium boxel");
    expect(text).toContain("★ 1 Class I 90 K · 4,000 ls");
    expect(text).toContain("3 Class III 595 K · 900 ls");
    expect(text).not.toContain("e5-1 2");
    act(() => (host.querySelector("button") as HTMLButtonElement).click());
    expect(host.textContent).not.toContain("Class I 90 K");
    expect(JSON.parse(localStorage.getItem("edexo.ownerPhotosShot")!)).toEqual(["Test AB-C e5-2 1"]);
  });

  it("names the nudge test and turns it off from the banner", async () => {
    const rep: PhotoTargetsReport = {
      ok: true,
      boxel: "Test AB-C e5",
      system: "Test AB-C e5-2",
      boxelHelium: 27,
      lowHelium: false,
      gasGiants: 2,
      nudgeTest: true,
      classII: 4,
      rows: [
        { system: "Test AB-C e5-2", body: "Test AB-C e5-2 4", cls: "Sudarsky class II gas giant", tempK: 205, heliumPct: 27, distLs: 1200, priority: 3, why: "nudge test", here: true, shots: 0 },
      ],
    };
    const posts: unknown[] = [];
    globalThis.fetch = (async (_u: RequestInfo | URL, init?: RequestInit) => {
      if (init?.method === "POST") {
        posts.push(JSON.parse(String(init.body)));
        return new Response(JSON.stringify({ ok: true, on: false }), { status: 200 });
      }
      return new Response(JSON.stringify(rep), { status: 200 });
    }) as typeof fetch;
    act(() => root.render(<OwnerPhotoBanner systemAddress={2} scans={1} />));
    await flush();
    expect(host.textContent).toContain("nudge test (4 class II scanned in this boxel)");
    expect(host.textContent).toContain("🎲 4 Class II 205 K");
    const off = [...host.querySelectorAll("button")].find((b) => b.textContent === "Nudge test off")!;
    act(() => off.click());
    await flush();
    expect(posts).toEqual([{ on: false }]);
  });
});
