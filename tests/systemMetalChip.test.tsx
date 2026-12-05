/**
 * @vitest-environment jsdom
 *
 * The boxel's metallicity on the System card (src/client/SystemMetalChip.tsx; owner 2026-12-05: "display current boxel
 * metallicity in the system card ... and make it clickable, so it displays data about it").
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createRoot, type Root } from "react-dom/client";
import { act } from "react";
import { MetalFileOffer, SystemMetalChip, SystemMetalNoDataChip } from "../src/client/SystemMetalChip";
import { systemMetalOf } from "../src/shared/metallicity";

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

describe("the System card's metallicity chip", () => {
  it("names the level and opens the boxel's band against the mass code's average", () => {
    const m = systemMetalOf("d", { factor: 1.015, witnesses: 2, from: "scan" })!;
    expect(m.metal.level).toBe("rich");
    expect(m.band).toEqual({ from: 1.011, to: 1.0205 });
    act(() => root.render(<SystemMetalChip m={m} />));
    const chip = host.querySelector("button")!;
    expect(chip.textContent).toBe("Very metal-rich");
    expect(chip.className).toContain("sys-chip--metal-rich");
    act(() => chip.click());
    // Drawn outside the card (its clip-path cut off a panel inside it: owner 2026-12-05 "clicking it does absolutely nothing").
    const panel = document.querySelector(".sys-metal-pop")!;
    expect(panel).not.toBeNull();
    expect(host.contains(panel)).toBe(false);
    const pop = document.body.textContent!;
    expect(pop).toContain("Boxel metallicity: very metal-rich");
    expect(pop).toContain("Factor 1.0150 · band 1.011–1.0205 · 2 of your scans");
    expect(pop).toContain("Bodies, when a system has planets");
    expect(pop).toContain("Mass code d average");
    expect(pop).toContain("Planets lean rocky");
  });

  it("says where a file's value came from, and a poor boxel's planet types", () => {
    const m = systemMetalOf("c", { factor: 0.966, witnesses: 1, from: "eddn" })!;
    act(() => root.render(<SystemMetalChip m={m} />));
    act(() => host.querySelector("button")!.click());
    const pop = document.body.textContent!;
    expect(pop).toContain("· 1 star, EDDN year");
    expect(pop).toContain("Planets lean high metal content");
  });

  it("a helium boxel (a, f, g, h) says helium, where it was read, and no planet-type line", () => {
    const m = systemMetalOf("g", { factor: 27.1, witnesses: 4, from: "edastro" })!;
    act(() => root.render(<SystemMetalChip m={m} />));
    expect(host.querySelector("button")!.textContent).toBe("Metal-rich");
    act(() => host.querySelector("button")!.click());
    const pop = document.body.textContent!;
    expect(pop).toContain("Helium 27.10 % · band 27–28 % · 4 systems, EDAstro");
    expect(pop).not.toContain("Planets lean");
    expect(pop).toContain("Mass code g average");
  });

  it("adds how many of the band's systems are his own", () => {
    const m = { ...systemMetalOf("d", { factor: 1.005, witnesses: 1, from: "eddn" })!, mine: 7 };
    act(() => root.render(<SystemMetalChip m={m} />));
    act(() => host.querySelector("button")!.click());
    expect(document.body.textContent).toMatch(/fully scanned systems in this band, 7 of them yours\./);
  });

  it("a boxel nothing has read: No data, and what to scan to see it", () => {
    act(() => root.render(<SystemMetalNoDataChip d={{ code: "g", kind: "helium" }} />));
    const chip = host.querySelector("button")!;
    expect(chip.textContent).toBe("No data");
    act(() => chip.click());
    expect(document.body.textContent).toContain("scan a gas giant in one of its systems");
    act(() => root.render(<SystemMetalNoDataChip d={{ code: "d", kind: "factor" }} />));
  });

  it("has nothing for a band not measured", () => {
    expect(systemMetalOf("f", { factor: 1, witnesses: 1, from: "eddn" })).toBeNull();
    expect(systemMetalOf("e", { factor: 1, witnesses: 1, from: "eddn" })!.code).toBe("e");
    expect(systemMetalOf("d", { factor: 0.9, witnesses: 1, from: "eddn" })).toBeNull();
  });
});

describe("the full metallicity file offer (owner 2026-12-05: \"Big factor file > Separate download\")", () => {
  const realFetch = globalThis.fetch;
  afterEach(() => {
    globalThis.fetch = realFetch;
  });
  const status = (s: object) => {
    const calls: string[] = [];
    globalThis.fetch = (async (url: string, init?: RequestInit) => {
      calls.push(`${init?.method ?? "GET"} ${url}`);
      return new Response(JSON.stringify(s), { status: 200 });
    }) as typeof fetch;
    return calls;
  };
  const flush = async () => {
    for (let i = 0; i < 5; i++) await act(async () => await Promise.resolve());
  };

  it("offers the download with its size once the release has it, and starts it on a click", async () => {
    const calls = status({ present: false, boxels: null, downloading: null, error: null, release: { boxels: 38470259, bytes: 77701557 } });
    act(() => root.render(<MetalFileOffer />));
    await flush();
    const b = host.querySelector("button")!;
    expect(b.textContent).toBe("Download the full metallicity file (38.5 million boxels, 78 MB)");
    act(() => b.click());
    await flush();
    expect(calls).toContain("POST /api/boxel/metal-file/download");
  });

  it("shows nothing when the file is here or the release does not offer it", async () => {
    status({ present: true, boxels: 38470259, downloading: null, error: null, release: null });
    act(() => root.render(<MetalFileOffer />));
    await flush();
    expect(host.textContent).toBe("");
    status({ present: false, boxels: null, downloading: null, error: null, release: null });
    act(() => root.render(<MetalFileOffer key="2" />));
    await flush();
    expect(host.textContent).toBe("");
  });
});
