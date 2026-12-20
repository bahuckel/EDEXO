import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { HUD_SKIN_PRESETS, hudSkinFile, hudSkinText, parseHudSkin, readHudSkin, writeHudSkin } from "../src/server/hudSkin.js";

const dirs: string[] = [];
const tmp = () => {
  const d = mkdtempSync(path.join(tmpdir(), "edexo-skin-"));
  dirs.push(d);
  return d;
};
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

/** The keys as the DLL reads them: comments cut at ; or #, key = value. */
const dllKeys = (text: string) =>
  new Map(
    text
      .split(/\r?\n/)
      .map((l) => l.replace(/[;#].*$/, ""))
      .filter((l) => l.includes("="))
      .map((l) => [l.slice(0, l.indexOf("=")).trim(), l.slice(l.indexOf("=") + 1).trim()] as const),
  );

describe("game HUD skin (skin.ini)", () => {
  it("lives beside the DLL's other settings", () => {
    expect(hudSkinFile({ LOCALAPPDATA: "L" })).toBe(path.join("L", "ED Exo Compare", "hud-dll", "skin.ini"));
    expect(hudSkinFile({})).toBeNull();
  });

  it("writes a style as the plain colours the DLL takes", () => {
    const k = dllKeys(hudSkinText({ style: "crimson", shadow: 0.6, reach: 3 }));
    expect(k.get("plate")).toBe(HUD_SKIN_PRESETS.crimson.plate.join(" "));
    expect(k.get("edge")).toBe(HUD_SKIN_PRESETS.crimson.edge.join(" "));
    expect(k.get("glow")).toBe(HUD_SKIN_PRESETS.crimson.glow.join(" "));
    expect(k.get("grid")).toBe("0 0 0 0");
    expect(k.get("size")).toBe("3");
    expect(k.get("shadow")).toBe("0.60");
    expect(k.get("art")).toBe("none");
  });

  it("None draws no plates (every colour see-through) but keeps the shadow", () => {
    const k = dllKeys(hudSkinText({ style: "none", shadow: 0.4, reach: 4 }));
    for (const key of ["plate", "edge", "glow", "grid"]) expect(k.get(key)).toBe("0 0 0 0");
    expect(k.get("shadow")).toBe("0.40");
  });

  it("reads back what it wrote, and keeps an art line set by hand", () => {
    const f = path.join(tmp(), "hud-dll", "skin.ini");
    writeHudSkin(f, { style: "grid", shadow: 0.25, reach: 2 });
    expect(readHudSkin(f)).toEqual({ style: "grid", shadow: 0.25, reach: 2 });
    writeFileSync(f, readFileSync(f, "utf8").replace("art = none", "art = crimson"));
    writeHudSkin(f, { style: "smoke", shadow: 0, reach: 4 });
    const text = readFileSync(f, "utf8");
    expect(dllKeys(text).get("art")).toBe("crimson");
    expect(readHudSkin(f)).toEqual({ style: "smoke", shadow: 0, reach: 4 });
    expect(text).toContain("\r\n");
  });

  it("an old test file (skin = <folder>, no style) reads as no style", () => {
    const f = path.join(tmp(), "skin.ini");
    writeFileSync(f, "skin = crimson\r\nshadow = 0.6\r\n");
    expect(readHudSkin(f)).toEqual({ style: "none", shadow: 0.6, reach: 4 });
  });

  it("takes only a known style, shadow 0..1 and reach 1..4", () => {
    expect(parseHudSkin({ style: "crimson", shadow: 0.5, reach: 3 })).toEqual({ style: "crimson", shadow: 0.5, reach: 3 });
    expect(typeof parseHudSkin({ style: "pink", shadow: 0.5, reach: 3 })).toBe("string");
    expect(typeof parseHudSkin({ style: "smoke", shadow: 2, reach: 3 })).toBe("string");
    expect(typeof parseHudSkin({ style: "smoke", shadow: 0.2, reach: 5 })).toBe("string");
    expect(typeof parseHudSkin({ style: "smoke", shadow: 0.2, reach: 2.5 })).toBe("string");
    expect(typeof parseHudSkin(null)).toBe("string");
  });
});
